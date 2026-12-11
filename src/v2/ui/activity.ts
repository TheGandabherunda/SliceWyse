/**
 * What the Activity and Friends tabs show, worked out from the groups on this device.
 * Pure functions: no storage, no screens, so they can be tested directly.
 */
import type { Group } from '../../domain/entities/Group';
import type { Expense } from '../../domain/entities/Expense';
import type { Settlement } from '../../domain/entities/Settlement';
import { expenseImpact, simplifiedTransfers, type ExpenseImpact } from './viewModel';

export interface GroupRecords {
  group: Group;
  expenses: readonly Expense[];
  settlements: readonly Settlement[];
}

export type ActivityItem =
  | {
      kind: 'expense';
      id: string;
      date: number;
      groupId: string;
      groupName: string;
      /** Who added it. */
      by: string;
      title: string;
      cents: number;
      currency: string;
      impact: ExpenseImpact;
    }
  | {
      kind: 'settlement';
      id: string;
      date: number;
      groupId: string;
      groupName: string;
      by: string;
      payer: string;
      payee: string;
      cents: number;
      currency: string;
    }
  | {
      kind: 'joined';
      id: string;
      date: number;
      groupId: string;
      groupName: string;
      by: string;
    };

/** Everything that happened across all groups, newest first. Deleted items are left out. */
export function buildActivity(all: readonly GroupRecords[], me: string): ActivityItem[] {
  const items: ActivityItem[] = [];
  for (const { group, expenses, settlements } of all) {
    const base = { groupId: group.id, groupName: group.name };
    for (const e of expenses) {
      if (e.isDeleted) continue;
      items.push({
        kind: 'expense',
        id: `e:${e.id}`,
        date: e.date,
        ...base,
        by: e.createdBy,
        title: e.title,
        cents: e.amount.amountCents,
        currency: e.amount.currency,
        impact: expenseImpact(e, me),
      });
    }
    for (const s of settlements) {
      if (s.isDeleted) continue;
      items.push({
        kind: 'settlement',
        id: `s:${s.id}`,
        date: s.date,
        ...base,
        by: s.createdBy,
        payer: s.payer,
        payee: s.payee,
        cents: s.amount.amountCents,
        currency: s.amount.currency,
      });
    }
    // The person who made the group is its first member; "joined" for them reads oddly.
    const firstJoin = Math.min(...group.members.map((m) => m.joinedAt));
    for (const m of group.members) {
      const pubkey = m.pubkey.value;
      if (m.joinedAt === firstJoin) continue;
      items.push({ kind: 'joined', id: `j:${group.id}:${pubkey}`, date: m.joinedAt, ...base, by: pubkey });
    }
  }
  return items.sort((a, b) => b.date - a.date || a.id.localeCompare(b.id));
}

/** How many things other people did after `since` (your own actions never count as new). */
export function unreadCount(items: readonly ActivityItem[], me: string, since: number): number {
  return items.filter((i) => i.by !== me && i.date > since).length;
}

export interface FriendGroupLine {
  groupId: string;
  groupName: string;
  /** Positive: they owe you. Negative: you owe them. */
  cents: number;
  currency: string;
}

export interface FriendBalance {
  pubkey: string;
  name: string;
  /** Per currency, positive = they owe you. Settled currencies are left out. */
  net: Map<string, number>;
  /** Where it comes from, one line per group and currency. */
  groups: FriendGroupLine[];
  /** Groups you share with them (even ones that are settled). */
  sharedGroups: number;
}

/**
 * What each person owes you, or you owe them, across every group, using the same
 * simplified payments as Settle up (so the numbers always agree with it).
 * People you share a group with but are square with are included, at zero, after the rest.
 */
export function friendBalances(all: readonly GroupRecords[], me: string): FriendBalance[] {
  const friends = new Map<string, FriendBalance>();
  const friend = (pubkey: string, group: Group): FriendBalance => {
    let f = friends.get(pubkey);
    if (!f) {
      f = { pubkey, name: group.getMember(pubkey)?.displayName || `${pubkey.slice(0, 6)}…`, net: new Map(), groups: [], sharedGroups: 0 };
      friends.set(pubkey, f);
    }
    return f;
  };

  for (const { group, expenses, settlements } of all) {
    if (!group.members.some((m) => m.pubkey.value === me)) continue;
    for (const m of group.members) {
      const pk = m.pubkey.value;
      if (pk !== me) friend(pk, group).sharedGroups++;
    }
    for (const t of simplifiedTransfers(expenses, settlements)) {
      if (t.from !== me && t.to !== me) continue;
      const other = t.from === me ? t.to : t.from;
      const signed = t.to === me ? t.cents : -t.cents;
      const f = friend(other, group);
      f.net.set(t.currency, (f.net.get(t.currency) ?? 0) + signed);
      f.groups.push({ groupId: group.id, groupName: group.name, cents: signed, currency: t.currency });
    }
  }

  const list = [...friends.values()];
  for (const f of list) {
    for (const [c, v] of f.net) if (v === 0) f.net.delete(c);
    f.groups.sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents));
  }
  const size = (f: FriendBalance) => Math.max(0, ...[...f.net.values()].map(Math.abs));
  return list.sort((a, b) => size(b) - size(a) || a.name.localeCompare(b.name));
}
