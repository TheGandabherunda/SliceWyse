/**
 * Per-device SliceWyse records kept in memory, so several simulated phones can run in one
 * test process (the app's own database is one shared browser database per process).
 * Follows the same rules as src/v2/sync/applyGroupEvent.ts for what is accepted.
 */
import type { GroupStore } from '../../src/v2/sync/MarmotSync';
import type { GroupEvent, GroupEventPayload } from '../../src/v2/sync/GroupEvents';

type Group = Omit<GroupEventPayload<'GROUP_CREATED'>, 'type'>;
type Expense = GroupEventPayload<'EXPENSE_CREATED'> & { isDeleted: boolean };
type Settlement = GroupEventPayload<'SETTLEMENT_CREATED'> & { isDeleted: boolean };

export class MemoryGroupStore implements GroupStore {
  groups = new Map<string, Group>();
  expenses = new Map<string, Expense>();
  settlements = new Map<string, Settlement>();
  /** `${groupId}:${pubkey}` → how that person wants to be paid. */
  paymentDetails = new Map<string, GroupEventPayload<'MEMBER_PAYMENT_DETAILS'>>();
  private seen = new Set<string>();
  private renamedAt = new Map<string, number>();
  /** `${groupId}:${pubkey}` → time of that member's newest name change applied here. */
  private nameChangedAt = new Map<string, number>();

  private isMember(groupId: string, pubkey: string) {
    return !!this.groups.get(groupId)?.members.some((m) => m.pubkey === pubkey);
  }

  /** Returns 'wait' when the event depends on something not here yet. */
  private applyOne(e: GroupEvent, groupId: string): 'ok' | 'wait' | 'drop' {
    if (this.seen.has(e.id)) return 'drop';
    if ((e.payload as { groupId?: string }).groupId !== groupId) return 'drop';
    switch (e.type) {
      case 'GROUP_CREATED': {
        if (!this.groups.has(groupId)) {
          const { type: _t, ...g } = e.payload;
          this.groups.set(groupId, g);
        }
        break;
      }
      case 'GROUP_SNAPSHOT': {
        const p = e.payload;
        if (p.group.groupId !== groupId) return 'drop';
        const g = this.groups.get(groupId);
        if (!g) this.groups.set(groupId, structuredClone(p.group));
        else for (const m of p.group.members) if (!g.members.some((x) => x.pubkey === m.pubkey)) g.members.push(m);
        const memberSet = new Set(p.group.members.map((m) => m.pubkey));
        if (g) for (const m of g.members) memberSet.add(m.pubkey);
        for (const x of p.expenses) if (x.groupId === groupId && !this.expenses.has(x.id)) this.expenses.set(x.id, { ...x, isDeleted: x.isDeleted ?? false });
        for (const s of p.settlements) if (s.groupId === groupId && !this.settlements.has(s.id)) this.settlements.set(s.id, { ...s, isDeleted: s.isDeleted ?? false });
        for (const d of p.paymentDetails ?? []) {
          if (!memberSet.has(d.pubkey)) continue;
          const key = `${groupId}:${d.pubkey}`;
          if (!this.paymentDetails.has(key)) this.paymentDetails.set(key, { groupId, ...d });
        }
        break;
      }
      case 'GROUP_UPDATED': {
        const g = this.groups.get(groupId);
        if (!g || !this.isMember(groupId, e.author)) return 'wait';
        const at = this.renamedAt.get(groupId) ?? 0;
        if (e.payload.updatedAt > at && e.payload.name?.trim()) {
          g.name = e.payload.name.trim();
          this.renamedAt.set(groupId, e.payload.updatedAt);
        }
        break;
      }
      case 'MEMBERSHIP_ADDED': {
        const g = this.groups.get(groupId);
        if (!g || !this.isMember(groupId, e.author)) return 'wait';
        if (!g.members.some((m) => m.pubkey === e.payload.member.pubkey)) g.members.push(e.payload.member);
        break;
      }
      case 'EXPENSE_CREATED': {
        if (!this.isMember(groupId, e.author)) return 'wait';
        if (!this.expenses.has(e.payload.id)) this.expenses.set(e.payload.id, { ...e.payload, isDeleted: false });
        break;
      }
      case 'EXPENSE_UPDATED':
      case 'EXPENSE_DELETED': {
        const existing = this.expenses.get(e.payload.id);
        if (!this.isMember(groupId, e.author) || !existing) return 'wait';
        if (e.type === 'EXPENSE_DELETED') existing.isDeleted = true;
        else {
          const { type: _t, revision: _r, parentEventIds: _p, isDeleted: _d, ...changes } = e.payload;
          for (const [k, v] of Object.entries(changes)) if (v !== undefined) (existing as Record<string, unknown>)[k] = v;
        }
        break;
      }
      case 'SETTLEMENT_CREATED': {
        if (!this.isMember(groupId, e.author)) return 'wait';
        if (!this.settlements.has(e.payload.id)) this.settlements.set(e.payload.id, { ...e.payload, isDeleted: false });
        break;
      }
      case 'MEMBER_PAYMENT_DETAILS': {
        if (e.payload.pubkey !== e.author) return 'drop';
        if (!this.isMember(groupId, e.author)) return 'wait';
        const key = `${groupId}:${e.payload.pubkey}`;
        const existing = this.paymentDetails.get(key);
        if (!existing || existing.updatedAt < e.payload.updatedAt) this.paymentDetails.set(key, e.payload);
        break;
      }
      case 'MEMBER_PROFILE_UPDATED': {
        if (e.payload.pubkey !== e.author) return 'drop';
        if (!this.isMember(groupId, e.author)) return 'wait';
        const key = `${groupId}:${e.payload.pubkey}`;
        if (e.payload.updatedAt > (this.nameChangedAt.get(key) ?? 0)) {
          const m = this.groups.get(groupId)!.members.find((x) => x.pubkey === e.payload.pubkey)!;
          m.displayName = e.payload.displayName.trim();
          // Like the app: an update without an avatar (older app) keeps it; null clears it.
          if (e.payload.avatar !== undefined) m.avatar = e.payload.avatar;
          this.nameChangedAt.set(key, e.payload.updatedAt);
        }
        break;
      }
      default:
        break;
    }
    this.seen.add(e.id);
    return 'ok';
  }

  async apply(events: GroupEvent[], groupId: string): Promise<GroupEvent[]> {
    let pending = [...events].sort((a, b) => a.createdAt - b.createdAt);
    for (;;) {
      const next: GroupEvent[] = [];
      let progress = false;
      for (const e of pending) {
        const r = this.applyOne(e, groupId);
        if (r === 'wait') next.push(e);
        else progress = true;
      }
      pending = next;
      if (!progress || pending.length === 0) return pending;
    }
  }

  async snapshot(groupId: string) {
    const group = this.groups.get(groupId);
    if (!group) return null;
    return {
      groupId,
      group: structuredClone(group),
      expenses: [...this.expenses.values()].filter((x) => x.groupId === groupId).map(({ isDeleted: _d, ...x }) => x),
      settlements: [...this.settlements.values()].filter((s) => s.groupId === groupId),
      paymentDetails: [...this.paymentDetails.values()]
        .filter((d) => d.groupId === groupId)
        .map(({ pubkey, upiId, paymentLink, updatedAt }) => ({ pubkey, upiId, paymentLink, updatedAt })),
    };
  }

  async memberPubkeys(groupId: string) {
    return this.groups.get(groupId)?.members.map((m) => m.pubkey) ?? [];
  }

  async forget(groupId: string) {
    this.groups.delete(groupId);
    for (const [id, x] of this.expenses) if (x.groupId === groupId) this.expenses.delete(id);
    for (const [id, s] of this.settlements) if (s.groupId === groupId) this.settlements.delete(id);
    for (const [key, d] of this.paymentDetails) if (d.groupId === groupId) this.paymentDetails.delete(key);
  }

  memberName(groupId: string, pubkey: string): string | undefined {
    return this.groups.get(groupId)?.members.find((m) => m.pubkey === pubkey)?.displayName;
  }

  /** The member's avatar, or null for initials. */
  memberAvatar(groupId: string, pubkey: string): unknown {
    return this.groups.get(groupId)?.members.find((m) => m.pubkey === pubkey)?.avatar ?? null;
  }

  expenseTitles(groupId: string): string[] {
    return [...this.expenses.values()].filter((x) => x.groupId === groupId && !x.isDeleted).map((x) => x.title).sort();
  }
}
