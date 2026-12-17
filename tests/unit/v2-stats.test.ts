/** The numbers on the Stats screen: summary figures, spending over time, settling up, contributions, biggest expenses. */
import { describe, it, expect } from 'vitest';
import { Expense } from '../../src/domain/entities/Expense';
import { Settlement } from '../../src/domain/entities/Settlement';
import { Money } from '../../src/domain/value-objects/Money';
import { groupStats, spendingOverTime } from '../../src/v2/ui/stats';

const me = 'a'.repeat(64);
const bob = 'b'.repeat(64);
const cara = 'c'.repeat(64);
const DAY = 86_400_000;
const d = (y: number, m: number, day: number, h = 12) => new Date(y, m - 1, day, h).getTime();

let n = 0;
function exp(o: { amount: number; title?: string; currency?: string; paid: Array<[string, number]>; split: Array<[string, number]>; date: number; deleted?: boolean }) {
  const c = o.currency ?? 'INR';
  return new Expense({
    id: `e${++n}`, groupId: 'g', title: o.title ?? `E${n}`, amount: new Money(o.amount, c),
    paidBy: o.paid.map(([pubkey, v]) => ({ pubkey, amount: new Money(v, c) })),
    splits: o.split.map(([pubkey, v]) => ({ pubkey, amount: new Money(v, c) })),
    splitType: 'EXACT', date: o.date, createdBy: o.paid[0]![0], isDeleted: o.deleted,
  });
}
function settle(payer: string, payee: string, cents: number, o: { currency?: string; deleted?: boolean } = {}) {
  return new Settlement({ id: `s${++n}`, groupId: 'g', payer, payee, amount: new Money(cents, o.currency ?? 'INR'), date: 0, createdBy: payer, isDeleted: o.deleted });
}

// A 3-day trip with an unequal split.
const trip = [
  exp({ title: 'Villa', amount: 9000, paid: [[me, 9000]], split: [[me, 3000], [bob, 3000], [cara, 3000]], date: d(2026, 12, 2) }),
  exp({ title: 'Dinner', amount: 3000, paid: [[bob, 3000]], split: [[me, 2000], [bob, 500], [cara, 500]], date: d(2026, 12, 2, 21) }),
  exp({ title: 'Cab', amount: 1200, paid: [[cara, 1200]], split: [[me, 400], [bob, 400], [cara, 400]], date: d(2026, 12, 4) }),
  exp({ title: 'Deleted', amount: 99999, paid: [[me, 99999]], split: [[me, 99999]], date: d(2026, 12, 3), deleted: true }),
];
const members = [me, bob, cara];

describe('groupStats summary', () => {
  it('totals live expenses only, with averages over the days from first to last expense', () => {
    const [s] = groupStats(trip, [], members, me);
    expect(s!.currency).toBe('INR');
    expect(s!.totalCents).toBe(13200);
    expect(s!.expenseCount).toBe(3);
    expect(s!.days).toBe(3); // 2, 3 and 4 Dec, counted inclusively
    expect(s!.averagePerDayCents).toBe(4400);
    expect(s!.averagePerExpenseCents).toBe(4400);
  });

  it("uses your real share from the splits, not total ÷ people", () => {
    const [s] = groupStats(trip, [], members, me);
    expect(s!.myShareCents).toBe(3000 + 2000 + 400);
    expect(s!.myShareCents).not.toBe(Math.round(13200 / 3));
  });

  it('names the largest expense', () => {
    const [s] = groupStats(trip, [], members, me);
    expect(s!.largest).toMatchObject({ title: 'Villa', cents: 9000 });
  });

  it('keeps currencies apart', () => {
    const mixed = [...trip, exp({ amount: 5000, currency: 'EUR', paid: [[bob, 5000]], split: [[me, 2500], [bob, 2500]], date: d(2026, 12, 3) })];
    const stats = groupStats(mixed, [], members, me);
    expect(stats.map((s) => s.currency)).toEqual(['INR', 'EUR']);
    expect(stats.find((s) => s.currency === 'EUR')!.totalCents).toBe(5000);
  });

  it('is empty with no live expenses', () => {
    expect(groupStats([trip[3]!], [], members, me)).toEqual([]);
  });
});

describe('contributions', () => {
  it('gives each person paid, share and net, from the actual splits', () => {
    const [s] = groupStats(trip, [], members, me);
    const by = new Map(s!.contributions.map((c) => [c.pubkey, c]));
    expect(by.get(me)).toMatchObject({ paidCents: 9000, shareCents: 5400, netCents: 3600 });
    expect(by.get(bob)).toMatchObject({ paidCents: 3000, shareCents: 3900, netCents: -900 });
    expect(by.get(cara)).toMatchObject({ paidCents: 1200, shareCents: 3900, netCents: -2700 });
    const sum = s!.contributions.reduce((t, c) => t + c.netCents, 0);
    expect(sum).toBe(0);
  });

  it('puts you first, then the biggest payers', () => {
    const [s] = groupStats(trip, [], [bob, cara, me], me);
    expect(s!.contributions.map((c) => c.pubkey)).toEqual([me, bob, cara]);
  });

  it('includes members with no expenses yet, at zero', () => {
    const dan = 'd'.repeat(64);
    const [s] = groupStats(trip, [], [...members, dan], me);
    expect(s!.contributions.find((c) => c.pubkey === dan)).toMatchObject({ paidCents: 0, shareCents: 0, netCents: 0 });
  });
});

describe('settling up', () => {
  it('compares what was owed with what has been paid back', () => {
    // Before any payment, bob owes 900 and cara owes 2700 → 3600 owed in total.
    const [before] = groupStats(trip, [], members, me);
    expect(before!.settling).toEqual({ owedCents: 3600, paidBackCents: 0, leftCents: 3600 });

    const [after] = groupStats(trip, [settle(cara, me, 2000), settle(bob, me, 500, { deleted: true })], members, me);
    expect(after!.settling).toEqual({ owedCents: 3600, paidBackCents: 2000, leftCents: 1600 });
  });

  it('is all settled once every debt is paid', () => {
    const [s] = groupStats(trip, [settle(cara, me, 2700), settle(bob, me, 900)], members, me);
    expect(s!.settling).toEqual({ owedCents: 3600, paidBackCents: 3600, leftCents: 0 });
  });

  it("doesn't count a payment that clears nobody's debt", () => {
    // bob and cara both owe; bob paying cara moves debt around but clears none of it.
    const [s] = groupStats(trip, [settle(bob, cara, 500)], members, me);
    expect(s!.settling).toEqual({ owedCents: 3600, paidBackCents: 0, leftCents: 3600 });
  });

  it('shows an overpayment as money owed again, never a negative amount', () => {
    // bob pays 500 more than he owed, so I now owe bob 500.
    const [s] = groupStats(trip, [settle(cara, me, 2700), settle(bob, me, 1400)], members, me);
    expect(s!.settling).toEqual({ owedCents: 3600, paidBackCents: 3100, leftCents: 500 });
  });
});

describe('biggest expenses', () => {
  it('lists the top 3, largest first, with their part of the total', () => {
    const [s] = groupStats(trip, [], members, me);
    expect(s!.biggest.map((b) => b.title)).toEqual(['Villa', 'Dinner', 'Cab']);
    expect(s!.biggest[0]).toMatchObject({ cents: 9000, payer: me, percentOfTotal: 68 });
  });
});

describe('spendingOverTime', () => {
  it('buckets by day, filling days with no spending', () => {
    const [s] = groupStats(trip, [], members, me);
    const days = spendingOverTime(s!.live, 'day');
    expect(days.map((b) => b.cents)).toEqual([12000, 0, 1200]);
    expect(days.map((b) => b.start)).toEqual([d(2026, 12, 2, 0), d(2026, 12, 3, 0), d(2026, 12, 4, 0)]);
  });

  it('buckets by week (Monday start) and by month', () => {
    const long = [
      exp({ amount: 100, paid: [[me, 100]], split: [[me, 100]], date: d(2026, 11, 30) }), // Mon 30 Nov
      exp({ amount: 200, paid: [[me, 200]], split: [[me, 200]], date: d(2026, 12, 6) }), // Sun 6 Dec, same week
      exp({ amount: 400, paid: [[me, 400]], split: [[me, 400]], date: d(2026, 12, 7) }), // Mon 7 Dec, next week
    ];
    const [s] = groupStats(long, [], [me], me);
    expect(spendingOverTime(s!.live, 'week').map((b) => b.cents)).toEqual([300, 400]);
    expect(spendingOverTime(s!.live, 'month').map((b) => b.cents)).toEqual([100, 600]);
  });

  it('picks the busiest bucket', () => {
    const [s] = groupStats(trip, [], members, me);
    expect(s!.busiestDay).toMatchObject({ start: d(2026, 12, 2, 0), cents: 12000 });
  });

  it('keeps at most the last 12 buckets for long groups', () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      exp({ amount: 100, paid: [[me, 100]], split: [[me, 100]], date: d(2026, 1, 1) + i * DAY }));
    const [s] = groupStats(many, [], [me], me);
    expect(spendingOverTime(s!.live, 'day')).toHaveLength(12);
  });
});
