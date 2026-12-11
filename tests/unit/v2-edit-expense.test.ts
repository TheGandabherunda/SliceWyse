/**
 * Editing and deleting an expense: the form reopens with what was saved, and the change or
 * removal reaches everyone else in the group.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { FakeRelay } from '../helpers/marmotHarness';
import { makeDevice, type Device } from '../helpers/syncDevice';
import { parseInvite } from '../../src/v2/sync/invites';
import { formFromExpense } from '../../src/v2/ui/expenseForm';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const C = 'c'.repeat(64);
const money = (amountCents: number) => ({ amountCents });

describe('Reopening an expense in the form', () => {
  it('an equal split reopens as equal among the same people', () => {
    const v = formFromExpense(
      {
        title: 'Dinner',
        amount: money(90000),
        paidBy: [{ pubkey: B, amount: money(90000) }],
        splits: [{ pubkey: A, amount: money(45000) }, { pubkey: B, amount: money(45000) }],
        splitType: 'EQUAL',
        date: new Date(2026, 11, 3, 20, 15).getTime(),
      },
      [A, B, C],
    );
    expect(v.amountText).toBe('900');
    expect(v.title).toBe('Dinner');
    expect(v.dateIso).toBe('2026-12-03');
    expect(v.payerMode).toBe('single');
    expect(v.payer).toBe(B);
    expect(v.split.mode).toBe('EQUAL');
    expect(v.split.included).toEqual([A, B]);
  });

  it('an even split saved as exact amounts reopens as equal, so a new total re-divides it', () => {
    const v = formFromExpense(
      {
        title: 'Taxi',
        amount: money(1000),
        paidBy: [{ pubkey: A, amount: money(1000) }],
        splits: [{ pubkey: A, amount: money(334) }, { pubkey: B, amount: money(333) }, { pubkey: C, amount: money(333) }],
        splitType: 'EXACT',
        date: Date.now(),
      },
      [A, B, C],
    );
    expect(v.split.mode).toBe('EQUAL');
    expect(v.split.included).toEqual([A, B, C]);
  });

  it('other splits reopen as the exact amounts, and several payers keep their amounts', () => {
    const v = formFromExpense(
      {
        title: 'Villa',
        amount: money(100050),
        paidBy: [{ pubkey: A, amount: money(60000) }, { pubkey: C, amount: money(40050) }],
        splits: [{ pubkey: A, amount: money(25050) }, { pubkey: B, amount: money(75000) }, { pubkey: C, amount: money(0) }],
        splitType: 'PERCENT',
        date: Date.now(),
      },
      [A, B, C],
    );
    expect(v.amountText).toBe('1000.5');
    expect(v.payerMode).toBe('multiple');
    expect(v.payerAmounts).toEqual({ [A]: '600', [C]: '400.5' });
    expect(v.split.mode).toBe('EXACT');
    expect(v.split.exact).toEqual({ [A]: '250.5', [B]: '750' });
  });
});

async function twoPeople(): Promise<{ alice: Device; bob: Device; groupId: string }> {
  const relay = new FakeRelay();
  const alice = makeDevice(relay, 'Alice');
  const bob = makeDevice(relay, 'Bob');
  const groupId = await alice.sync.createGroup('Trip', 'INR');
  const { link } = await alice.sync.createInvite(groupId, 'https://slicewyse.app/');
  const parsed = parseInvite(link);
  if (!parsed.ok) throw new Error(parsed.problem);
  await bob.sync.requestJoin(parsed.invite);
  for (let r = 0; r < 3; r++) for (const d of [alice, bob]) await d.sync.tick();
  return { alice, bob, groupId };
}

describe('Editing and deleting reaches the rest of the group', () => {
  it('a change made on one phone shows on the other, and a delete removes it there', async () => {
    const { alice, bob, groupId } = await twoPeople();
    const a = alice.sync.pubkey;
    const b = bob.sync.pubkey;
    const day = new Date(2026, 11, 3, 20, 0).getTime();
    await alice.sync.send(groupId, 'EXPENSE_CREATED', {
      id: 'exp-1', groupId, title: 'Dinner', amountCents: 1000, currency: 'INR',
      paidBy: [{ pubkey: a, amountCents: 1000 }],
      splits: [{ pubkey: a, amountCents: 500 }, { pubkey: b, amountCents: 500 }],
      splitType: 'EQUAL', date: day, createdBy: a, parentEventIds: [],
    });
    for (let r = 0; r < 2; r++) for (const d of [alice, bob]) await d.sync.tick();
    expect(bob.records.expenses.get('exp-1')?.title).toBe('Dinner');

    // Bob fixes it: it was ₹1,200, he paid, and it was the day before.
    await bob.sync.send(groupId, 'EXPENSE_UPDATED', {
      id: 'exp-1', groupId, title: 'Dinner at Toit', amountCents: 1200, currency: 'INR',
      paidBy: [{ pubkey: b, amountCents: 1200 }],
      splits: [{ pubkey: a, amountCents: 600 }, { pubkey: b, amountCents: 600 }],
      splitType: 'EQUAL', date: day - 86_400_000, revision: 2, parentEventIds: [],
    });
    for (let r = 0; r < 2; r++) for (const d of [alice, bob]) await d.sync.tick();
    const onAlice = alice.records.expenses.get('exp-1')!;
    expect(onAlice.title).toBe('Dinner at Toit');
    expect(onAlice.amountCents).toBe(1200);
    expect(onAlice.paidBy.map((p) => p.pubkey)).toEqual([b]);
    expect(onAlice.splits.map((s) => s.amountCents)).toEqual([600, 600]);
    expect(onAlice.date).toBe(day - 86_400_000);

    await alice.sync.send(groupId, 'EXPENSE_DELETED', { id: 'exp-1', groupId, parentEventIds: [], isDeleted: true });
    for (let r = 0; r < 2; r++) for (const d of [alice, bob]) await d.sync.tick();
    expect(bob.records.expenseTitles(groupId)).toEqual([]);
  });
});
