/**
 * The app's GroupStore: SliceWyse records from Marmot groups go into the same browser
 * database the screens already read (groups, members, expenses, settlements).
 */
import { DexieGroupRepository } from '../../infrastructure/repositories/DexieGroupRepository';
import { DexieExpenseRepository } from '../../infrastructure/repositories/DexieExpenseRepository';
import { DexieSettlementRepository } from '../../infrastructure/repositories/DexieSettlementRepository';
import { db } from '../../infrastructure/db/SliceWyseDatabase';
import { applyGroupEvents } from './applyGroupEvent';
import type { GroupStore } from './MarmotSync';
import type { GroupEvent } from './GroupEvents';

const groups = new DexieGroupRepository();
const expenses = new DexieExpenseRepository();
const settlements = new DexieSettlementRepository();

export class DexieGroupStore implements GroupStore {
  async apply(events: GroupEvent[], groupId: string): Promise<GroupEvent[]> {
    return (await applyGroupEvents(events, groupId)).waiting;
  }

  async memberPubkeys(groupId: string): Promise<string[]> {
    const group = await groups.getGroupById(groupId);
    return group?.members.map((m) => m.pubkey.value) ?? [];
  }

  async forget(groupId: string): Promise<void> {
    await db.transaction('rw', [db.groups, db.members, db.expenses, db.settlements, db.events, db.payment_details], async () => {
      await db.groups.delete(groupId);
      await db.members.where('groupId').equals(groupId).delete();
      await db.expenses.where('groupId').equals(groupId).delete();
      await db.settlements.where('groupId').equals(groupId).delete();
      await db.events.where('groupId').equals(groupId).delete();
      await db.payment_details.where('groupId').equals(groupId).delete();
    });
  }

  async snapshot(groupId: string) {
    const group = await groups.getGroupById(groupId);
    if (!group) return null;
    const [allExpenses, allSettlements, details] = await Promise.all([
      expenses.getExpensesByGroupId(groupId),
      settlements.getSettlementsByGroupId(groupId),
      db.payment_details.where('groupId').equals(groupId).toArray(),
    ]);
    return {
      groupId,
      group: {
        groupId,
        name: group.name,
        currency: group.currency,
        members: group.members.map((m) => ({
          pubkey: m.pubkey.value,
          displayName: m.displayName,
          joinedAt: m.joinedAt,
          ...(m.avatar ? { avatar: m.avatar } : {}),
        })),
        keyVersion: 1,
        parentEventIds: [],
        createdAt: group.createdAt,
      },
      expenses: allExpenses.map((e) => ({
        id: e.id,
        groupId,
        title: e.title,
        amountCents: e.amount.amountCents,
        currency: e.amount.currency,
        paidBy: e.paidBy.map((p) => ({ pubkey: p.pubkey, amountCents: p.amount.amountCents })),
        splits: e.splits.map((s) => ({ pubkey: s.pubkey, amountCents: s.amount.amountCents })),
        splitType: e.splitType,
        date: e.date,
        revision: e.version,
        parentEventIds: [],
        isDeleted: e.isDeleted,
        createdBy: e.createdBy,
      })),
      settlements: allSettlements.map((s) => ({
        id: s.id,
        groupId,
        payer: s.payer,
        payee: s.payee,
        amountCents: s.amount.amountCents,
        currency: s.amount.currency,
        date: s.date,
        parentEventIds: [],
        isDeleted: s.isDeleted,
        createdBy: s.createdBy,
      })),
      paymentDetails: details.map(({ pubkey, upiId, paymentLink, updatedAt }) => ({ pubkey, upiId, paymentLink, updatedAt })),
    };
  }
}
