import { describe, it, expect } from 'vitest';
import { Expense } from '../../src/domain/entities/Expense';
import { Settlement } from '../../src/domain/entities/Settlement';
import { Money } from '../../src/domain/value-objects/Money';
import {
  expenseImpact,
  formatMoney,
  groupByDay,
  initials,
  netForMember,
  overallBalance,
  simplifiedTransfers,
  tileStyleFor,
} from '../../src/v2/ui/viewModel';

const me = 'a'.repeat(64);
const bob = 'b'.repeat(64);
const cara = 'c'.repeat(64);

let n = 0;
function exp(o: { amount: number; currency?: string; paid: Array<[string, number]>; split: Array<[string, number]>; deleted?: boolean; date?: number }) {
  const c = o.currency ?? 'INR';
  return new Expense({
    id: `e${++n}`,
    groupId: 'g',
    title: `E${n}`,
    amount: new Money(o.amount, c),
    paidBy: o.paid.map(([pubkey, v]) => ({ pubkey, amount: new Money(v, c) })),
    splits: o.split.map(([pubkey, v]) => ({ pubkey, amount: new Money(v, c) })),
    splitType: 'EXACT',
    date: o.date ?? 0,
    createdBy: o.paid[0]![0],
    isDeleted: o.deleted,
  });
}
function settle(payer: string, payee: string, cents: number, o: { currency?: string; deleted?: boolean } = {}) {
  return new Settlement({
    id: `s${++n}`, groupId: 'g', payer, payee, amount: new Money(cents, o.currency ?? 'INR'),
    date: 0, createdBy: payer, isDeleted: o.deleted,
  });
}

describe('netForMember', () => {
  it('is what I paid minus my share, adjusted by settlements', () => {
    const net = netForMember(
      me,
      [
        exp({ amount: 3000, paid: [[me, 3000]], split: [[me, 1000], [bob, 1000], [cara, 1000]] }),
        exp({ amount: 900, paid: [[bob, 900]], split: [[me, 450], [bob, 450]] }),
      ],
      [settle(bob, me, 500)],
    );
    // paid 3000, share 1450 => +1550; Bob paid me 500 => +1050
    expect(net.get('INR')).toBe(1050);
  });

  it('ignores deleted expenses AND deleted settlements', () => {
    const net = netForMember(
      me,
      [
        exp({ amount: 1000, paid: [[me, 1000]], split: [[me, 500], [bob, 500]] }),
        exp({ amount: 5000, paid: [[bob, 5000]], split: [[me, 5000]], deleted: true }),
      ],
      [settle(bob, me, 500, { deleted: true })],
    );
    expect(net.get('INR')).toBe(500);
  });

  it('keeps currencies apart and drops settled-up currencies', () => {
    const net = netForMember(
      me,
      [
        exp({ amount: 1000, paid: [[me, 1000]], split: [[bob, 1000]] }),
        exp({ amount: 600, currency: 'USD', paid: [[bob, 600]], split: [[me, 300], [bob, 300]] }),
        exp({ amount: 200, currency: 'EUR', paid: [[me, 200]], split: [[me, 200]] }),
      ],
      [],
    );
    expect([...net.entries()]).toEqual([
      ['INR', 1000],
      ['USD', -300],
    ]);
  });
});

describe('overallBalance', () => {
  it('adds up what I am owed and what I owe across groups, per currency', () => {
    const rows = overallBalance([
      new Map([['INR', 396000]]),
      new Map([['INR', -184000]]),
      new Map([['INR', 246000], ['USD', -1500]]),
    ]);
    expect(rows).toEqual([
      { currency: 'INR', owedToYou: 642000, youOwe: 184000, net: 458000 },
      { currency: 'USD', owedToYou: 0, youOwe: 1500, net: -1500 },
    ]);
  });

  it('is empty when everything is settled', () => {
    expect(overallBalance([new Map(), new Map()])).toEqual([]);
  });
});

describe('expenseImpact', () => {
  it('says how much I lent, borrowed, or that I was not involved', () => {
    expect(expenseImpact(exp({ amount: 2400, paid: [[me, 2400]], split: [[me, 400], [bob, 2000]] }), me)).toEqual({ kind: 'lent', cents: 2000 });
    expect(expenseImpact(exp({ amount: 4860, paid: [[bob, 4860]], split: [[me, 810], [bob, 4050]] }), me)).toEqual({ kind: 'borrowed', cents: 810 });
    expect(expenseImpact(exp({ amount: 100, paid: [[bob, 100]], split: [[cara, 100]] }), me)).toEqual({ kind: 'not-involved' });
    expect(expenseImpact(exp({ amount: 100, paid: [[me, 100]], split: [[me, 100]] }), me)).toEqual({ kind: 'even' });
  });
});

describe('groupByDay', () => {
  it('labels Today and Yesterday and sorts newest first', () => {
    const now = new Date(2026, 11, 11, 15, 0).getTime();
    const items = [
      { id: 'old', date: new Date(2026, 11, 2, 9, 0).getTime() },
      { id: 'y', date: new Date(2026, 11, 10, 23, 30).getTime() },
      { id: 't1', date: new Date(2026, 11, 11, 8, 0).getTime() },
      { id: 't2', date: new Date(2026, 11, 11, 12, 0).getTime() },
      { id: 'lastyear', date: new Date(2025, 0, 5).getTime() },
    ];
    const sections = groupByDay(items, now, 'en-GB');
    expect(sections.map((s) => [s.label, s.items.map((i) => i.id)])).toEqual([
      ['Today', ['t2', 't1']],
      ['Yesterday', ['y']],
      ['2 Dec', ['old']],
      ['5 Jan 2025', ['lastyear']],
    ]);
  });
});

describe('formatMoney', () => {
  it('drops .00 on whole amounts, keeps real paise/cents, and never shows a sign', () => {
    expect(formatMoney(458000, 'INR')).toBe('₹4,580');
    expect(formatMoney(1_00_00_000, 'INR')).toBe('₹1,00,000');
    expect(formatMoney(46050, 'INR')).toBe('₹460.50');
    expect(formatMoney(-14650, 'USD', 'en-US')).toBe('$146.50');
  });
});

describe('simplifiedTransfers', () => {
  it('settles each currency separately and ignores deleted items', () => {
    const transfers = simplifiedTransfers(
      [
        exp({ amount: 3000, paid: [[me, 3000]], split: [[me, 1000], [bob, 1000], [cara, 1000]] }),
        exp({ amount: 600, currency: 'USD', paid: [[bob, 600]], split: [[me, 600]] }),
        exp({ amount: 9999, paid: [[cara, 9999]], split: [[me, 9999]], deleted: true }),
      ],
      [settle(bob, me, 400), settle(cara, me, 1000, { deleted: true })],
    );
    expect(transfers).toEqual(
      expect.arrayContaining([
        { from: bob, to: me, cents: 600, currency: 'INR' },
        { from: cara, to: me, cents: 1000, currency: 'INR' },
        { from: me, to: bob, cents: 600, currency: 'USD' },
      ]),
    );
    expect(transfers).toHaveLength(3);
  });

  it('returns nothing once everyone is square', () => {
    expect(
      simplifiedTransfers([exp({ amount: 1000, paid: [[me, 1000]], split: [[bob, 1000]] })], [settle(bob, me, 1000)]),
    ).toEqual([]);
  });
});

describe('small helpers', () => {
  it('initials and stable tile colours', () => {
    expect(initials('Aditi Rao')).toBe('AR');
    expect(initials('karan')).toBe('KA');
    expect(initials('  ')).toBe('?');
    expect(tileStyleFor('grp_1')).toBe(tileStyleFor('grp_1'));
    expect(['t1', 't2', 't3', 't4']).toContain(tileStyleFor('anything'));
  });
});
