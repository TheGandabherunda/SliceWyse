import { describe, it, expect } from 'vitest';
import { GroupStats } from '../../src/domain/services/GroupStats';
import { Expense, type SplitType } from '../../src/domain/entities/Expense';
import { Money } from '../../src/domain/value-objects/Money';

const alice = 'a'.repeat(64);
const bob = 'b'.repeat(64);
const charlie = 'c'.repeat(64);

let seq = 0;
function expense(opts: {
  amount: number;
  currency?: string;
  paidBy: Array<[string, number]>;
  splits: Array<[string, number]>;
  splitType?: SplitType;
  isDeleted?: boolean;
}) {
  const currency = opts.currency ?? 'INR';
  return new Expense({
    id: `exp_${++seq}`,
    groupId: 'grp_1',
    title: `Expense ${seq}`,
    amount: new Money(opts.amount, currency),
    paidBy: opts.paidBy.map(([pubkey, cents]) => ({ pubkey, amount: new Money(cents, currency) })),
    splits: opts.splits.map(([pubkey, cents]) => ({ pubkey, amount: new Money(cents, currency) })),
    splitType: opts.splitType ?? 'EXACT',
    date: 1_700_000_000_000,
    createdBy: opts.paidBy[0]![0],
    isDeleted: opts.isDeleted,
  });
}

const cents = (stats: ReturnType<typeof GroupStats.compute>[number], pubkey: string) => {
  const m = stats.members.find((x) => x.pubkey === pubkey)!;
  return { share: m.share.amountCents, paid: m.paid.amountCents };
};

describe('GroupStats', () => {
  it('totals the group and works out what it cost each member', () => {
    const stats = GroupStats.compute([
      // Villa ₹24,000: Alice paid, split 3 ways
      expense({ amount: 2_400_000, paidBy: [[alice, 2_400_000]], splits: [[alice, 800_000], [bob, 800_000], [charlie, 800_000]] }),
      // Dinner ₹4,860: Bob paid, Alice and Bob only
      expense({ amount: 486_000, paidBy: [[bob, 486_000]], splits: [[alice, 243_000], [bob, 243_000]] }),
    ]);

    expect(stats).toHaveLength(1);
    const inr = stats[0]!;
    expect(inr.currency).toBe('INR');
    expect(inr.totalSpend.amountCents).toBe(2_886_000);
    expect(inr.expenseCount).toBe(2);
    expect(cents(inr, alice)).toEqual({ share: 1_043_000, paid: 2_400_000 });
    expect(cents(inr, bob)).toEqual({ share: 1_043_000, paid: 486_000 });
    expect(cents(inr, charlie)).toEqual({ share: 800_000, paid: 0 });
  });

  it('member shares always add up to the group total', () => {
    const [inr] = GroupStats.compute([
      expense({ amount: 1000, paidBy: [[alice, 1000]], splits: [[alice, 334], [bob, 333], [charlie, 333]] }),
      expense({ amount: 777, paidBy: [[bob, 500], [charlie, 277]], splits: [[alice, 700], [charlie, 77]] }),
    ]);
    const shareSum = inr!.members.reduce((s, m) => s + m.share.amountCents, 0);
    const paidSum = inr!.members.reduce((s, m) => s + m.paid.amountCents, 0);
    expect(shareSum).toBe(inr!.totalSpend.amountCents);
    expect(paidSum).toBe(inr!.totalSpend.amountCents);
  });

  it('ignores deleted expenses', () => {
    const [inr] = GroupStats.compute([
      expense({ amount: 1000, paidBy: [[alice, 1000]], splits: [[alice, 500], [bob, 500]] }),
      expense({ amount: 9000, paidBy: [[bob, 9000]], splits: [[bob, 9000]], isDeleted: true }),
    ]);
    expect(inr!.totalSpend.amountCents).toBe(1000);
    expect(inr!.expenseCount).toBe(1);
    expect(cents(inr!, bob)).toEqual({ share: 500, paid: 0 });
  });

  it('keeps currencies apart instead of adding them together', () => {
    const stats = GroupStats.compute([
      expense({ amount: 500_000, currency: 'INR', paidBy: [[alice, 500_000]], splits: [[alice, 250_000], [bob, 250_000]] }),
      expense({ amount: 6_000, currency: 'USD', paidBy: [[bob, 6_000]], splits: [[alice, 3_000], [bob, 3_000]] }),
    ]);
    expect(stats.map((s) => [s.currency, s.totalSpend.amountCents])).toEqual([
      ['INR', 500_000],
      ['USD', 6_000],
    ]);
    const usd = stats.find((s) => s.currency === 'USD')!;
    expect(usd.totalSpend.currency).toBe('USD');
    expect(cents(usd, alice)).toEqual({ share: 3_000, paid: 0 });
  });

  it('lists members with no expenses at zero, and sorts by share', () => {
    const [inr] = GroupStats.compute(
      [expense({ amount: 900, paidBy: [[alice, 900]], splits: [[alice, 300], [bob, 600]] })],
      [alice, bob, charlie],
    );
    expect(inr!.members.map((m) => m.pubkey)).toEqual([bob, alice, charlie]);
    expect(cents(inr!, charlie)).toEqual({ share: 0, paid: 0 });
  });

  it('returns nothing for a group with no expenses', () => {
    expect(GroupStats.compute([], [alice, bob])).toEqual([]);
  });
});
