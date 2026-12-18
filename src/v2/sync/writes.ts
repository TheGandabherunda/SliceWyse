/**
 * The one place screens go to change shared records.
 *
 * Every change is a group event. For encrypted groups it is sent to the group through
 * Marmot and applied here; for groups that only exist on this phone (made before encrypted
 * groups, or the dev sample data) it is applied here only. Both go through the same checks
 * in applyGroupEvent, so a group's records always follow the same rules.
 */
import { calculateSplit, checkPayers } from '../../domain/services/SplitCalculator';
import type { SplitType } from '../../domain/entities/Expense';
import { db } from '../../infrastructure/db/SliceWyseDatabase';
import { applyGroupEvent } from './applyGroupEvent';
import { groupEventIntent, type GroupEventInput, type GroupEventType } from './GroupEvents';
import { currentSync, noteGroupChange, startSync, syncNow } from './syncRuntime';
import { IS_NATIVE_APP, PUBLIC_APP_URL } from '../app-info';
import { UserError } from '../userError';

export class NeedsEncryptedSyncError extends UserError {
  constructor() {
    super('SliceWyse is still connecting. Try again in a moment.');
  }
}

export interface ExpenseInput {
  groupId: string;
  title: string;
  amountCents: number;
  currency?: string;
  /** Who paid how much (cents); or a single payer of the whole amount via paidByPubkey. */
  payerAmounts?: Record<string, number>;
  paidByPubkey?: string;
  participantPubkeys?: string[];
  splitType?: SplitType;
  /** Exact amount each person owes (cents); must add up to the total. */
  splitAmounts?: Record<string, number>;
  exactSplits?: Record<string, number>;
  date?: number;
}

/** True when this group lives on the encrypted sync on this device. */
export async function isEncryptedGroup(groupId: string): Promise<boolean> {
  const sync = currentSync();
  return !!sync && (await sync.client.groups.has(groupId));
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
}

async function myPubkey(): Promise<string> {
  const sync = currentSync();
  if (sync) return sync.pubkey;
  const me = await db.identities.where({ isCurrent: 1 }).first();
  if (!me) throw new UserError('Sign in first');
  return me.pubkey;
}

/** Sends a change to an encrypted group, or applies it on this phone for a phone-only group. */
async function record<T extends GroupEventType>(groupId: string, type: T, payload: GroupEventInput<T>): Promise<void> {
  const sync = currentSync();
  if (sync && (await isEncryptedGroup(groupId))) {
    await sync.send(groupId, type, payload);
    noteGroupChange();
    return;
  }
  const { event } = groupEventIntent(await myPubkey(), type, payload);
  const result = await applyGroupEvent(event, groupId);
  if (result === 'rejected' || result === 'waiting') throw new UserError('This group is no longer on this phone');
}

/** Who paid what and who owes what, checked to add up to the total. */
function payersAndShares(input: ExpenseInput) {
  const paid = input.payerAmounts ?? (input.paidByPubkey ? { [input.paidByPubkey]: input.amountCents } : {});
  const payers = checkPayers({ totalCents: input.amountCents, paid });
  if (!payers.ok) throw new UserError(payers.problem);

  let shares: Record<string, number>;
  if (input.splitAmounts) {
    const sum = Object.values(input.splitAmounts).reduce((s, v) => s + v, 0);
    if (sum !== input.amountCents) throw new UserError('Shares must add up to the total');
    shares = Object.fromEntries(Object.entries(input.splitAmounts).filter(([, v]) => v > 0));
  } else {
    const r = calculateSplit({
      totalCents: input.amountCents,
      participants: input.participantPubkeys ?? Object.keys(payers.amounts),
      mode: input.splitType === 'EXACT' ? 'EXACT' : 'EQUAL',
      values: input.exactSplits,
    });
    if (!r.ok) throw new UserError(r.problem);
    shares = r.amounts;
  }
  return {
    paidBy: Object.entries(payers.amounts).map(([pubkey, amountCents]) => ({ pubkey, amountCents })),
    splits: Object.entries(shares).map(([pubkey, amountCents]) => ({ pubkey, amountCents })),
  };
}

function checkTitle(title: string): string {
  const t = title.trim();
  if (!t) throw new UserError('Add a description');
  return t;
}

export async function addExpense(input: ExpenseInput): Promise<void> {
  await record(input.groupId, 'EXPENSE_CREATED', {
    id: newId('exp'),
    groupId: input.groupId,
    title: checkTitle(input.title),
    amountCents: input.amountCents,
    currency: input.currency ?? 'INR',
    ...payersAndShares(input),
    splitType: input.splitType ?? 'EQUAL',
    date: input.date ?? Date.now(),
    createdBy: await myPubkey(),
    parentEventIds: [],
  });
}

/** Replaces an expense's details with the ones given, for everyone in the group. */
export async function updateExpense(expenseId: string, version: number, input: ExpenseInput): Promise<void> {
  await record(input.groupId, 'EXPENSE_UPDATED', {
    id: expenseId,
    groupId: input.groupId,
    title: checkTitle(input.title),
    amountCents: input.amountCents,
    currency: input.currency ?? 'INR',
    ...payersAndShares(input),
    splitType: input.splitType ?? 'EQUAL',
    date: input.date,
    revision: version + 1,
    parentEventIds: [],
  });
}

/** Removes an expense for everyone in the group. */
export async function deleteExpense(groupId: string, expenseId: string): Promise<void> {
  await record(groupId, 'EXPENSE_DELETED', { id: expenseId, groupId, parentEventIds: [], isDeleted: true });
}

export async function settleUp(input: {
  groupId: string;
  payerPubkey: string;
  payeePubkey: string;
  amountCents: number;
  currency: string;
}): Promise<void> {
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) throw new UserError('Enter an amount');
  await record(input.groupId, 'SETTLEMENT_CREATED', {
    id: newId('set'),
    groupId: input.groupId,
    payer: input.payerPubkey,
    payee: input.payeePubkey,
    amountCents: input.amountCents,
    currency: input.currency,
    date: Date.now(),
    createdBy: await myPubkey(),
    parentEventIds: [],
  });
}

/** Creates an encrypted group and returns its id. */
export async function createGroup(name: string, currency: string): Promise<string> {
  const trimmed = name.trim();
  if (!trimmed) throw new UserError('Give the group a name');
  const sync = currentSync() ?? (await startSync());
  if (!sync) throw new NeedsEncryptedSyncError();
  const id = await sync.createGroup(trimmed, currency);
  noteGroupChange();
  void syncNow();
  return id;
}

export const MAX_GROUP_NAME = 60;

/** Renames a group for everyone in it. */
export async function renameGroup(groupId: string, name: string): Promise<void> {
  const trimmed = name.trim().replace(/\s+/g, ' ');
  if (!trimmed) throw new UserError('Give the group a name');
  if (trimmed.length > MAX_GROUP_NAME) throw new UserError(`Keep it under ${MAX_GROUP_NAME} characters`);
  await record(groupId, 'GROUP_UPDATED', { groupId, name: trimmed, parentEventIds: [], updatedAt: Date.now() });
}

/**
 * An invite link for an encrypted group. `published` is false when the link's details haven't
 * reached any relay yet (offline): the link works once this phone is back online.
 */
export async function createInviteLink(groupId: string): Promise<{ link: string; published: boolean }> {
  const sync = currentSync();
  if (!sync) throw new NeedsEncryptedSyncError();
  if (!(await isEncryptedGroup(groupId))) {
    throw new UserError('This group was made with an earlier version and can’t be shared. Make a new group to invite people.');
  }
  const appUrl = IS_NATIVE_APP ? PUBLIC_APP_URL : `${location.origin}${location.pathname}`;
  const { link, published } = await sync.createInvite(groupId, appUrl);
  return { link, published };
}
