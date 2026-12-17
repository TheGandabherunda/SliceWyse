import { DexieGroupRepository } from '../../infrastructure/repositories/DexieGroupRepository';
import { DexieExpenseRepository } from '../../infrastructure/repositories/DexieExpenseRepository';
import { DexieSettlementRepository } from '../../infrastructure/repositories/DexieSettlementRepository';
import type { Group } from '../../domain/entities/Group';
import type { Expense } from '../../domain/entities/Expense';
import type { Settlement } from '../../domain/entities/Settlement';
import { netForMember, type NetByCurrency } from './viewModel';
import { rememberAvatars } from './avatars/store.svelte';

/** Reads for the v2 screens. Sync still writes through the existing repositories. */
const groupRepo = new DexieGroupRepository();
const expenseRepo = new DexieExpenseRepository();
const settlementRepo = new DexieSettlementRepository();

export interface GroupSummary {
  group: Group;
  net: NetByCurrency;
  expenseCount: number;
  lastActivity: number;
}

export interface GroupData {
  group: Group;
  expenses: Expense[];
  settlements: Settlement[];
}

export async function loadGroupSummaries(me: string): Promise<GroupSummary[]> {
  const groups = await groupRepo.getAllGroups();
  rememberAvatars(groups);
  const summaries = await Promise.all(
    groups.map(async (group) => {
      const [expenses, settlements] = await Promise.all([
        expenseRepo.getExpensesByGroupId(group.id),
        settlementRepo.getSettlementsByGroupId(group.id),
      ]);
      const live = expenses.filter((e) => !e.isDeleted);
      const liveSettlements = settlements.filter((s) => !s.isDeleted);
      const lastActivity = Math.max(group.updatedAt, ...live.map((e) => e.date), ...liveSettlements.map((s) => s.date));
      return { group, net: netForMember(me, expenses, settlements), expenseCount: live.length, lastActivity };
    }),
  );
  return summaries.sort((a, b) => b.lastActivity - a.lastActivity);
}

export async function loadGroup(groupId: string): Promise<GroupData | null> {
  const group = await groupRepo.getGroupById(groupId);
  if (!group) return null;
  rememberAvatars([group]);
  const [expenses, settlements] = await Promise.all([
    expenseRepo.getExpensesByGroupId(groupId),
    settlementRepo.getSettlementsByGroupId(groupId),
  ]);
  return { group, expenses, settlements };
}

/** Every group on this device with its records, for the Activity and Friends tabs. */
export async function loadAllGroups(): Promise<GroupData[]> {
  const groups = await groupRepo.getAllGroups();
  rememberAvatars(groups);
  return Promise.all(
    groups.map(async (group) => {
      const [expenses, settlements] = await Promise.all([
        expenseRepo.getExpensesByGroupId(group.id),
        settlementRepo.getSettlementsByGroupId(group.id),
      ]);
      return { group, expenses, settlements };
    }),
  );
}

const SEEN_KEY = (me: string) => `slicewyse.activitySeen.${me}`;

/** When the Activity tab was last opened on this device (0 if never). */
export function activitySeenAt(me: string): number {
  return Number(localStorage.getItem(SEEN_KEY(me)) ?? 0) || 0;
}

export function markActivitySeen(me: string, at: number = Date.now()): void {
  localStorage.setItem(SEEN_KEY(me), String(at));
}

/** Display name for a pubkey within a group; "You" for the current user. */
export function nameIn(group: Group, pubkey: string, me: string): string {
  if (pubkey === me) return 'You';
  const member = group.getMember(pubkey);
  return member?.displayName || `${pubkey.slice(0, 6)}…`;
}
