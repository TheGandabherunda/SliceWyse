/**
 * The one place screens go to change shared records. Groups created on the encrypted sync
 * (Marmot) are written through it; older groups and the sample data keep the previous path.
 */
import { AddExpenseUseCase, type AddExpenseInput } from '../../application/use-cases/AddExpenseUseCase';
import { UpdateExpenseUseCase } from '../../application/use-cases/UpdateExpenseUseCase';
import { DeleteExpenseUseCase } from '../../application/use-cases/DeleteExpenseUseCase';
import { SettleUpUseCase } from '../../application/use-cases/SettleUpUseCase';
import { CreateGroupUseCase } from '../../application/use-cases/CreateGroupUseCase';
import { calculateSplit, checkPayers } from '../../domain/services/SplitCalculator';
import { EventReducer } from '../../domain/services/EventReducer';
import { DexieGroupRepository } from '../../infrastructure/repositories/DexieGroupRepository';
import { currentSync, startSync, syncNow } from './syncRuntime';

export class NeedsEncryptedSyncError extends Error {
  constructor() {
    super('This needs the encrypted sync, which is still starting. Try again in a moment.');
  }
}

/** True when this group lives on the encrypted sync on this device. */
export async function isEncryptedGroup(groupId: string): Promise<boolean> {
  const sync = currentSync();
  return !!sync && (await sync.client.groups.has(groupId));
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
}

/** Who paid what and who owes what, checked to add up to the total. */
function payersAndShares(input: AddExpenseInput) {
  const paid = input.payerAmounts ?? (input.paidByPubkey ? { [input.paidByPubkey]: input.amountCents } : {});
  const payers = checkPayers({ totalCents: input.amountCents, paid });
  if (!payers.ok) throw new Error(payers.problem);

  let shares: Record<string, number>;
  if (input.splitAmounts) {
    const sum = Object.values(input.splitAmounts).reduce((s, v) => s + v, 0);
    if (sum !== input.amountCents) throw new Error('Shares must add up to the total');
    shares = Object.fromEntries(Object.entries(input.splitAmounts).filter(([, v]) => v > 0));
  } else {
    const r = calculateSplit({
      totalCents: input.amountCents,
      participants: input.participantPubkeys ?? Object.keys(payers.amounts),
      mode: input.splitType === 'EXACT' ? 'EXACT' : 'EQUAL',
      values: input.exactSplits,
    });
    if (!r.ok) throw new Error(r.problem);
    shares = r.amounts;
  }
  return {
    paidBy: Object.entries(payers.amounts).map(([pubkey, amountCents]) => ({ pubkey, amountCents })),
    splits: Object.entries(shares).map(([pubkey, amountCents]) => ({ pubkey, amountCents })),
  };
}

export async function addExpense(input: AddExpenseInput): Promise<void> {
  const sync = currentSync();
  if (!sync || !(await isEncryptedGroup(input.groupId))) {
    await new AddExpenseUseCase().execute(input);
    return;
  }
  await sync.send(input.groupId, 'EXPENSE_CREATED', {
    id: newId('exp'),
    groupId: input.groupId,
    title: input.title.trim(),
    amountCents: input.amountCents,
    currency: input.currency ?? 'INR',
    ...payersAndShares(input),
    splitType: input.splitType ?? 'EQUAL',
    date: input.date ?? Date.now(),
    createdBy: sync.pubkey,
    parentEventIds: [],
  });
}

/** Replaces an expense's details with the ones given, for everyone in the group. */
export async function updateExpense(expenseId: string, version: number, input: AddExpenseInput): Promise<void> {
  const { paidBy, splits } = payersAndShares(input);
  const sync = currentSync();
  if (!sync || !(await isEncryptedGroup(input.groupId))) {
    if (paidBy.length !== 1) throw new Error('Older groups can only have one payer per expense');
    await new UpdateExpenseUseCase().execute({
      expenseId,
      groupId: input.groupId,
      title: input.title.trim(),
      amountCents: input.amountCents,
      currency: input.currency,
      paidByPubkey: paidBy[0]!.pubkey,
      participantPubkeys: splits.map((s) => s.pubkey),
      splitType: 'EXACT',
      exactSplits: Object.fromEntries(splits.map((s) => [s.pubkey, s.amountCents])),
      parentEventId: expenseId,
    });
    return;
  }
  await sync.send(input.groupId, 'EXPENSE_UPDATED', {
    id: expenseId,
    groupId: input.groupId,
    title: input.title.trim(),
    amountCents: input.amountCents,
    currency: input.currency ?? 'INR',
    paidBy,
    splits,
    splitType: input.splitType ?? 'EQUAL',
    date: input.date,
    revision: version + 1,
    parentEventIds: [],
  });
}

/** Removes an expense for everyone in the group. */
export async function deleteExpense(groupId: string, expenseId: string): Promise<void> {
  const sync = currentSync();
  if (!sync || !(await isEncryptedGroup(groupId))) {
    await new DeleteExpenseUseCase().execute({ groupId, expenseId });
    return;
  }
  await sync.send(groupId, 'EXPENSE_DELETED', { id: expenseId, groupId, parentEventIds: [], isDeleted: true });
}

export async function settleUp(input: {
  groupId: string;
  payerPubkey: string;
  payeePubkey: string;
  amountCents: number;
  currency: string;
}): Promise<void> {
  const sync = currentSync();
  if (!sync || !(await isEncryptedGroup(input.groupId))) {
    await new SettleUpUseCase().execute(input);
    return;
  }
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) throw new Error('Enter an amount');
  await sync.send(input.groupId, 'SETTLEMENT_CREATED', {
    id: newId('set'),
    groupId: input.groupId,
    payer: input.payerPubkey,
    payee: input.payeePubkey,
    amountCents: input.amountCents,
    currency: input.currency,
    date: Date.now(),
    createdBy: sync.pubkey,
    parentEventIds: [],
  });
}

/** New groups go on the encrypted sync when it is available. Returns the group id. */
export async function createGroup(name: string, currency: string): Promise<string> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Give the group a name');
  const sync = currentSync() ?? (await startSync());
  if (sync) {
    const id = await sync.createGroup(trimmed, currency);
    void syncNow();
    return id;
  }
  // Sign-ins without a key on this device (browser extension) keep the previous kind of group for now.
  return (await new CreateGroupUseCase().execute({ name: trimmed, currency })).id;
}

export const MAX_GROUP_NAME = 60;

/** Renames a group for everyone in it (just this phone for older and sample groups). */
export async function renameGroup(groupId: string, name: string): Promise<void> {
  const trimmed = name.trim().replace(/\s+/g, ' ');
  if (!trimmed) throw new Error('Give the group a name');
  if (trimmed.length > MAX_GROUP_NAME) throw new Error(`Keep it under ${MAX_GROUP_NAME} characters`);
  const sync = currentSync();
  if (!sync || !(await isEncryptedGroup(groupId))) {
    const repo = new DexieGroupRepository();
    const group = await repo.getGroupById(groupId);
    if (!group) throw new Error('This group is no longer on this phone');
    await repo.saveGroup(EventReducer.reduceGroupUpdate(group, { type: 'GROUP_UPDATED', groupId, name: trimmed, parentEventIds: [], updatedAt: Date.now() }));
    return;
  }
  await sync.send(groupId, 'GROUP_UPDATED', { groupId, name: trimmed, parentEventIds: [], updatedAt: Date.now() });
}

/** An invite link for an encrypted group. */
export async function createInviteLink(groupId: string): Promise<string> {
  const sync = currentSync();
  if (!sync) throw new NeedsEncryptedSyncError();
  if (!(await isEncryptedGroup(groupId))) {
    throw new Error('Invite links work for groups made with this version of SliceWyse. Make a new group to invite people.');
  }
  const appUrl = `${location.origin}${location.pathname}`;
  return (await sync.createInvite(groupId, appUrl)).link;
}
