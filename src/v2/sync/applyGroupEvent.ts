/**
 * Applies a decrypted SliceWyse group event to the local database (groups, members,
 * expenses, settlements), reusing the existing pure reducers.
 *
 * Safe to call more than once with the same event: applied event ids are remembered.
 * Rules that protect the group's records:
 * - an event must name the group it arrived in (no writing into other groups);
 * - only current members can add, edit or delete expenses and settlements; any member may
 *   correct a shared bill, as in Splitwise;
 * - an existing expense or settlement is never re-created over its id;
 * - a later GROUP_CREATED cannot rewrite the group;
 * - any member can rename the group, and the most recent rename wins;
 * - members change only their own name, and their most recent change wins;
 * - when two members edit the same expense at once, every phone keeps the same edit;
 *   a delete always wins over edits.
 * Marmot has already checked that the sender is in the encrypted group before this runs.
 */
import { db } from '../../infrastructure/db/SliceWyseDatabase';
import { DexieGroupRepository } from '../../infrastructure/repositories/DexieGroupRepository';
import { DexieExpenseRepository } from '../../infrastructure/repositories/DexieExpenseRepository';
import { DexieSettlementRepository } from '../../infrastructure/repositories/DexieSettlementRepository';
import { EventReducer } from '../../domain/services/EventReducer';
import { Group } from '../../domain/entities/Group';
import { Expense } from '../../domain/entities/Expense';
import type { GroupEvent } from './GroupEvents';

const groups = new DexieGroupRepository();
const expenses = new DexieExpenseRepository();
const settlements = new DexieSettlementRepository();

/**
 * - applied: the database changed
 * - duplicate: already applied (or nothing new), safe to drop
 * - waiting: arrived before something it depends on (the group, the expense, the author's
 *   membership); keep it and try again after other events apply
 * - rejected: never valid here (wrong group); drop it
 */
export type ApplyResult = 'applied' | 'duplicate' | 'waiting' | 'rejected';

/** Time of the newest rename applied per group, so a late older rename can't win. */
const renameTimes = new Map<string, number>();

/** After a restart: work it out from the renames this phone has already applied. */
async function lastRenameAt(groupId: string): Promise<number> {
  let latest = 0;
  await db.events
    .where('groupId')
    .equals(groupId)
    .each((row) => {
      try {
        const e = JSON.parse(row.rawEvent) as { type?: string; payload?: { updatedAt?: number } };
        if (e.type === 'GROUP_UPDATED' && typeof e.payload?.updatedAt === 'number') latest = Math.max(latest, e.payload.updatedAt);
      } catch {
        /* not one of ours */
      }
    });
  return latest;
}

/** Which of two edits to the same expense wins: higher revision, then later time, then larger id. */
type EditKey = [revision: number, createdAt: number, id: string];
function laterEdit(a: EditKey, b: EditKey): boolean {
  if (a[0] !== b[0]) return a[0] > b[0];
  if (a[1] !== b[1]) return a[1] > b[1];
  return a[2] > b[2];
}

/** The edit this phone currently shows for an expense, from the edits it has applied. */
async function currentEditKey(expenseId: string, groupId: string, version: number): Promise<EditKey> {
  // Known from a snapshot only: the revision, without its time or id.
  let best: EditKey = [version, 0, ''];
  let seen = false;
  await db.events
    .where('groupId')
    .equals(groupId)
    .each((row) => {
      try {
        const e = JSON.parse(row.rawEvent) as { type?: string; payload?: { id?: string; revision?: number } };
        if (e.type !== 'EXPENSE_UPDATED' || e.payload?.id !== expenseId) return;
        const key: EditKey = [e.payload.revision ?? 0, row.createdAt, row.id];
        if (!seen || laterEdit(key, best)) best = key;
        seen = true;
      } catch {
        /* not one of ours */
      }
    });
  return best;
}

/** Time of the newest name change this phone has applied for one member of a group. */
async function lastProfileUpdateAt(groupId: string, pubkey: string): Promise<number> {
  let latest = 0;
  await db.events
    .where('groupId')
    .equals(groupId)
    .each((row) => {
      if (row.pubkey !== pubkey) return;
      try {
        const e = JSON.parse(row.rawEvent) as { type?: string; payload?: { updatedAt?: number } };
        if (e.type === 'MEMBER_PROFILE_UPDATED' && typeof e.payload?.updatedAt === 'number') latest = Math.max(latest, e.payload.updatedAt);
      } catch {
        /* not one of ours */
      }
    });
  return latest;
}

async function alreadyApplied(eventId: string): Promise<boolean> {
  return (await db.events.get(eventId)) !== undefined;
}

async function remember(event: GroupEvent, groupId: string): Promise<void> {
  await db.events.put({
    id: event.id,
    kind: 31500,
    pubkey: event.author,
    createdAt: event.createdAt,
    groupId,
    parentEventIdsJson: '[]',
    rawEvent: JSON.stringify({ type: event.type, payload: event.payload }),
  });
}

function isMember(group: Group | null, pubkey: string): boolean {
  return !!group?.members.some((m) => m.pubkey.value === pubkey);
}

/**
 * @param groupId the SliceWyse group id this Marmot group carries. Events for any other
 *   group id are ignored.
 */
export async function applyGroupEvent(event: GroupEvent, groupId: string): Promise<ApplyResult> {
  if (await alreadyApplied(event.id)) return 'duplicate';
  if ((event.payload as { groupId?: string }).groupId !== groupId) return 'rejected';

  const current = await groups.getGroupById(groupId);
  let changed = true;

  switch (event.type) {
    case 'GROUP_CREATED': {
      // Only the first GROUP_CREATED counts; later ones can't rewrite the group.
      if (current) changed = false;
      else await groups.saveGroup(EventReducer.reduceGroup(event.payload));
      break;
    }
    case 'GROUP_SNAPSHOT': {
      const p = event.payload as GroupEvent<'GROUP_SNAPSHOT'>['payload'];
      if (p.group.groupId !== groupId) return 'rejected';
      if (!current) await groups.saveGroup(EventReducer.reduceGroup({ ...p.group, type: 'GROUP_CREATED' }));
      else {
        let merged = current;
        for (const m of p.group.members) {
          if (!isMember(merged, m.pubkey)) {
            merged = EventReducer.reduceMembershipAdd(merged, { type: 'MEMBERSHIP_ADDED', groupId, member: m, parentEventIds: [] });
          }
        }
        await groups.saveGroup(merged);
      }
      const memberSet = new Set(p.group.members.map((m) => m.pubkey));
      if (current) for (const m of current.members) memberSet.add(m.pubkey.value);
      for (const e of p.expenses) {
        if (e.groupId !== groupId) continue;
        if (await expenses.getExpenseById(e.id)) continue;
        const expense = EventReducer.reduceExpense(e);
        await expenses.saveExpense(e.isDeleted ? EventReducer.reduceExpenseDelete(expense, e) : expense);
      }
      for (const s of p.settlements) {
        if (s.groupId !== groupId) continue;
        if (await settlements.getSettlementById(s.id)) continue;
        const settlement = EventReducer.reduceSettlement(s);
        await settlements.saveSettlement(s.isDeleted ? EventReducer.reduceSettlementDelete(settlement) : settlement);
      }
      for (const d of p.paymentDetails) {
        // Option A (non-breaking): only accept snapshot payment details for members of this group,
        // and never let a snapshot overwrite an existing record (only the member's own
        // MEMBER_PAYMENT_DETAILS event can update it).
        if (!memberSet.has(d.pubkey)) continue;
        const existing = await db.payment_details.get([groupId, d.pubkey]);
        if (!existing) await db.payment_details.put({ groupId, ...d });
      }
      break;
    }
    case 'INVITE_CREATED':
    case 'REJOIN_KEY_SET': {
      // Handled by the sync service (it keeps these to recognise join and rejoin requests).
      changed = false;
      break;
    }
    case 'MEMBER_PAYMENT_DETAILS': {
      const p = event.payload;
      // Only the person themself can say how they want to be paid.
      if (p.pubkey !== event.author) return 'rejected';
      if (!current || !isMember(current, event.author)) return 'waiting';
      const existing = await db.payment_details.get([groupId, p.pubkey]);
      if (existing && existing.updatedAt >= p.updatedAt) {
        changed = false;
        break;
      }
      await db.payment_details.put({ groupId, pubkey: p.pubkey, upiId: p.upiId, paymentLink: p.paymentLink, updatedAt: p.updatedAt });
      break;
    }
    case 'MEMBER_PROFILE_UPDATED': {
      const p = event.payload;
      // Only the person themself can change their name or avatar, and the newest change wins.
      if (p.pubkey !== event.author) return 'rejected';
      if (!current || !isMember(current, event.author)) return 'waiting';
      if (p.updatedAt <= (await lastProfileUpdateAt(groupId, p.pubkey))) {
        changed = false;
        break;
      }
      // An update without an avatar (from an older app) leaves the avatar as it is; null clears it.
      await db.members
        .where('[groupId+pubkey]')
        .equals([groupId, p.pubkey])
        .modify({ displayName: p.displayName.trim(), ...(p.avatar !== undefined ? { avatar: p.avatar } : {}) });
      break;
    }
    case 'GROUP_UPDATED': {
      // Any member may rename the group; the latest rename wins, so an older one arriving late
      // can't undo a newer name.
      if (!current || !isMember(current, event.author)) return 'waiting';
      const p = event.payload as GroupEvent<'GROUP_UPDATED'>['payload'];
      const renamedAt = renameTimes.get(groupId) ?? (await lastRenameAt(groupId));
      if (p.updatedAt <= renamedAt) {
        changed = false;
        break;
      }
      renameTimes.set(groupId, p.updatedAt);
      await groups.saveGroup(EventReducer.reduceGroupUpdate(current, { ...p, name: p.name?.trim() || undefined }));
      break;
    }
    case 'MEMBERSHIP_ADDED': {
      if (!current || !isMember(current, event.author)) return 'waiting';
      await groups.saveGroup(EventReducer.reduceMembershipAdd(current, event.payload));
      break;
    }
    case 'MEMBERSHIP_REMOVED': {
      if (!current || !isMember(current, event.author)) return 'waiting';
      await groups.saveGroup(EventReducer.reduceMembershipRemove(current, event.payload));
      break;
    }
    case 'EXPENSE_CREATED': {
      const p = event.payload as GroupEvent<'EXPENSE_CREATED'>['payload'];
      if (!current || !isMember(current, event.author)) return 'waiting';
      if (await expenses.getExpenseById(p.id)) {
        changed = false;
        break;
      }
      await expenses.saveExpense(EventReducer.reduceExpense({ ...p, createdBy: event.author }));
      break;
    }
    case 'EXPENSE_UPDATED':
    case 'EXPENSE_DELETED': {
      const p = event.payload as { id: string };
      if (!current || !isMember(current, event.author)) return 'waiting';
      const existing = await expenses.getExpenseById(p.id);
      if (!existing) return 'waiting';
      if (existing.groupId !== groupId) return 'rejected';
      if (event.type === 'EXPENSE_DELETED') {
        await expenses.saveExpense(EventReducer.reduceExpenseDelete(existing, event.payload));
        break;
      }
      // Two people can edit the same expense at once. Every phone keeps the same one, whatever
      // order the edits arrive in: the highest revision, then the later edit, then the larger id.
      const p2 = event.payload as GroupEvent<'EXPENSE_UPDATED'>['payload'];
      const incoming: EditKey = [p2.revision ?? existing.version + 1, event.createdAt, event.id];
      if (!laterEdit(incoming, await currentEditKey(existing.id, groupId, existing.version))) {
        changed = false;
        break;
      }
      // The shared reducer forgets a prior delete; keep it.
      const updated = EventReducer.reduceExpenseUpdate(existing, event.payload);
      await expenses.saveExpense(
        new Expense({
          id: updated.id,
          groupId: updated.groupId,
          title: updated.title,
          amount: updated.amount,
          paidBy: [...updated.paidBy],
          splits: [...updated.splits],
          splitType: updated.splitType,
          date: updated.date,
          version: updated.version,
          previousVersionId: updated.previousVersionId,
          isDeleted: existing.isDeleted,
          createdBy: updated.createdBy,
        }),
      );
      break;
    }
    case 'SETTLEMENT_CREATED': {
      const p = event.payload as GroupEvent<'SETTLEMENT_CREATED'>['payload'];
      if (!current || !isMember(current, event.author)) return 'waiting';
      if (await settlements.getSettlementById(p.id)) {
        changed = false;
        break;
      }
      await settlements.saveSettlement(EventReducer.reduceSettlement({ ...p, createdBy: event.author }));
      break;
    }
    case 'SETTLEMENT_DELETED': {
      const p = event.payload as { id: string };
      if (!current || !isMember(current, event.author)) return 'waiting';
      const existing = await settlements.getSettlementById(p.id);
      if (!existing) return 'waiting';
      if (existing.groupId !== groupId) return 'rejected';
      await settlements.saveSettlement(EventReducer.reduceSettlementDelete(existing));
      break;
    }
  }

  await remember(event, groupId);
  return changed ? 'applied' : 'duplicate';
}

export interface ApplyBatchResult {
  applied: number;
  /** Still missing something; keep these and pass them in again with the next batch. */
  waiting: GroupEvent[];
  rejected: number;
}

/**
 * Applies events in whatever order they arrived. Anything that came too early is retried
 * after the others, as many rounds as keep making progress.
 */
export async function applyGroupEvents(events: readonly GroupEvent[], groupId: string): Promise<ApplyBatchResult> {
  let pending = [...events].sort((a, b) => a.createdAt - b.createdAt);
  let applied = 0;
  let rejected = 0;
  for (;;) {
    const next: GroupEvent[] = [];
    let progress = false;
    for (const event of pending) {
      const r = await applyGroupEvent(event, groupId);
      if (r === 'waiting') next.push(event);
      else {
        progress = true;
        if (r === 'applied') applied++;
        if (r === 'rejected') rejected++;
      }
    }
    pending = next;
    if (!progress || pending.length === 0) return { applied, waiting: pending, rejected };
  }
}
