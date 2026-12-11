import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { db } from '../../src/infrastructure/db/SliceWyseDatabase';
import { identityService } from '../../src/infrastructure/identity/IdentityService';
import { syncCoordinator } from '../../src/application/services/SyncCoordinator';
import { CreateGroupUseCase } from '../../src/application/use-cases/CreateGroupUseCase';
import { AddExpenseUseCase } from '../../src/application/use-cases/AddExpenseUseCase';
import { DexieExpenseRepository } from '../../src/infrastructure/repositories/DexieExpenseRepository';
import { calculateSplit } from '../../src/domain/services/SplitCalculator';
import { expenseImpact } from '../../src/v2/ui/viewModel';

const bob = 'b'.repeat(64);
const cara = 'c'.repeat(64);

describe('AddExpenseUseCase with the new add-expense screen inputs', () => {
  const createGroup = new CreateGroupUseCase();
  const addExpense = new AddExpenseUseCase();
  const expenseRepo = new DexieExpenseRepository();

  beforeEach(async () => {
    vi.spyOn(syncCoordinator, 'processSyncQueue').mockResolvedValue(undefined);
    await db.identities.clear();
    await db.groups.clear();
    await db.members.clear();
    await db.expenses.clear();
    await db.events.clear();
    await identityService.generateIdentity('Alice');
  });

  it('saves a Shares split with two payers and a past date, and reads back exactly', async () => {
    const group = await createGroup.execute({ name: 'Goa', currency: 'INR' });
    const alice = group.members[0]!.pubkey.value;

    // What the screen does: work out the shares first, then save the exact amounts.
    const split = calculateSplit({
      totalCents: 276000,
      participants: [alice, bob, cara],
      mode: 'SHARES',
      values: { [alice]: 1, [bob]: 2, [cara]: 3 },
    });
    if (!split.ok) throw new Error(split.problem);
    const lastWeek = Date.now() - 7 * 86_400_000;

    const saved = await addExpense.execute({
      groupId: group.id,
      title: 'Dinner at Thalassa',
      amountCents: 276000,
      currency: 'INR',
      payerAmounts: { [alice]: 200000, [bob]: 76000 },
      splitType: 'SHARES',
      splitAmounts: split.amounts,
      date: lastWeek,
    });

    const stored = await expenseRepo.getExpenseById(saved.id);
    expect(stored).toBeDefined();
    expect(stored!.splitType).toBe('SHARES');
    expect(stored!.date).toBe(lastWeek);
    expect(stored!.paidBy.map((p) => [p.pubkey, p.amount.amountCents])).toEqual([
      [alice, 200000],
      [bob, 76000],
    ]);
    expect(Object.fromEntries(stored!.splits.map((s) => [s.pubkey, s.amount.amountCents]))).toEqual({
      [alice]: 46000,
      [bob]: 92000,
      [cara]: 138000,
    });
    // Alice paid ₹2,000, her share is ₹460 → she lent ₹1,540.
    expect(expenseImpact(stored!, alice)).toEqual({ kind: 'lent', cents: 154000 });
  });

  it('refuses shares or payers that do not add up, and saves nothing', async () => {
    const group = await createGroup.execute({ name: 'Flat', currency: 'INR' });
    const alice = group.members[0]!.pubkey.value;
    const before = await db.expenses.count();

    await expect(
      addExpense.execute({
        groupId: group.id, title: 'Rent', amountCents: 10000, currency: 'INR', paidByPubkey: alice,
        splitType: 'SHARES', splitAmounts: { [alice]: 5000, [bob]: 4000 },
      }),
    ).rejects.toThrow('Shares must add up to the total');

    await expect(
      addExpense.execute({
        groupId: group.id, title: 'Rent', amountCents: 10000, currency: 'INR',
        payerAmounts: { [alice]: 6000 }, splitAmounts: { [alice]: 5000, [bob]: 5000 },
      }),
    ).rejects.toThrow('Paid amounts add up to less than the total');

    await expect(
      addExpense.execute({ groupId: group.id, title: 'Rent', amountCents: 10000, currency: 'INR', splitAmounts: { [alice]: 10000 } }),
    ).rejects.toThrow('Choose who paid');

    expect(await db.expenses.count()).toBe(before);
  });

  it('still works the old way: one payer, equal split, no date', async () => {
    const group = await createGroup.execute({ name: 'Lunch', currency: 'INR' });
    const alice = group.members[0]!.pubkey.value;
    const saved = await addExpense.execute({
      groupId: group.id, title: 'Biryani', amountCents: 10000, currency: 'INR',
      paidByPubkey: alice, participantPubkeys: [alice, bob, cara], splitType: 'EQUAL',
    });
    const stored = await expenseRepo.getExpenseById(saved.id);
    expect(stored!.splits.map((s) => s.amount.amountCents)).toEqual([3334, 3333, 3333]);
    expect(stored!.paidBy).toHaveLength(1);
    expect(Math.abs(stored!.date - Date.now())).toBeLessThan(60_000);
  });
});
