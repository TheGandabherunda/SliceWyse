/**
 * Settling up with one friend across every group you share.
 *
 * Money only moves once (one UPI payment or one cash handover), but each group keeps its
 * own books, so one settle-up is recorded in each group where you two still owe each other.
 * Afterwards Settle up shows nothing between you in any of those groups.
 */
import { Settlement } from '../../domain/entities/Settlement';
import { Money } from '../../domain/value-objects/Money';
import type { GroupRecords } from './activity';
import { simplifiedTransfers } from './viewModel';

export interface FriendSettleRecord {
  groupId: string;
  groupName: string;
  payer: string;
  payee: string;
  cents: number;
  currency: string;
}

export interface FriendSettlePlan {
  /** Per currency, positive = they pay you, negative = you pay them. Settled currencies left out. */
  net: Map<string, number>;
  /** What to record, one per group, currency and direction. */
  records: FriendSettleRecord[];
}

/** Payments between me and the friend that Settle up currently suggests in this group. */
function between(expenses: GroupRecords['expenses'], settlements: readonly Settlement[], me: string, friend: string) {
  return simplifiedTransfers(expenses, settlements).filter(
    (t) => (t.from === me && t.to === friend) || (t.from === friend && t.to === me),
  );
}

export function planFriendSettlement(all: readonly GroupRecords[], me: string, friend: string): FriendSettlePlan {
  const records: FriendSettleRecord[] = [];
  const net = new Map<string, number>();

  for (const { group, expenses, settlements } of all) {
    const members = new Set(group.members.map((m) => m.pubkey.value));
    if (!members.has(me) || !members.has(friend)) continue;

    // Settle what Settle up shows, then look again in case re-simplifying the group leaves
    // something between you. In tests (including 300 random groups) one round was always
    // enough; the extra rounds are a safeguard and stop as soon as nothing is left.
    const extra: Settlement[] = [];
    const owedToMe = new Map<string, number>(); // per currency, positive = friend pays me
    for (let round = 0; round < 5; round++) {
      const lines = between(expenses, [...settlements, ...extra], me, friend);
      if (lines.length === 0) break;
      for (const t of lines) {
        extra.push(
          new Settlement({
            id: `plan_${round}_${t.from}_${t.currency}`,
            groupId: group.id,
            payer: t.from,
            payee: t.to,
            amount: new Money(t.cents, t.currency),
            date: 0,
            createdBy: me,
          }),
        );
        owedToMe.set(t.currency, (owedToMe.get(t.currency) ?? 0) + (t.from === friend ? t.cents : -t.cents));
      }
    }

    for (const [currency, cents] of owedToMe) {
      if (cents === 0) continue;
      records.push({
        groupId: group.id,
        groupName: group.name,
        payer: cents > 0 ? friend : me,
        payee: cents > 0 ? me : friend,
        cents: Math.abs(cents),
        currency,
      });
      net.set(currency, (net.get(currency) ?? 0) + cents);
    }
  }

  for (const [c, v] of net) if (v === 0) net.delete(c);
  records.sort((a, b) => b.cents - a.cents || a.groupName.localeCompare(b.groupName));
  return { net, records };
}
