import { describe, it, expect } from 'vitest';
import { Group } from '../../src/domain/entities/Group';
import { Member } from '../../src/domain/entities/Member';
import { Expense } from '../../src/domain/entities/Expense';
import { Settlement } from '../../src/domain/entities/Settlement';
import { Money } from '../../src/domain/value-objects/Money';
import { Pubkey } from '../../src/domain/value-objects/Pubkey';
import { buildActivity, friendBalances, unreadCount, type GroupRecords } from '../../src/v2/ui/activity';
import { simplifiedTransfers } from '../../src/v2/ui/viewModel';

const me = 'a'.repeat(64);
const bob = 'b'.repeat(64);
const cara = 'c'.repeat(64);
const dev = 'd'.repeat(64);

function group(id: string, name: string, members: Array<[string, string, number]>, currency = 'INR') {
  return new Group({
    id,
    name,
    currency,
    members: members.map(([pk, displayName, joinedAt]) => new Member({ pubkey: new Pubkey(pk), displayName, joinedAt })),
    createdAt: 1,
    updatedAt: 1,
  });
}

let n = 0;
function exp(groupId: string, o: { by: string; amount: number; paid: Array<[string, number]>; split: Array<[string, number]>; date: number; currency?: string; deleted?: boolean; title?: string }) {
  const c = o.currency ?? 'INR';
  return new Expense({
    id: `e${++n}`,
    groupId,
    title: o.title ?? `E${n}`,
    amount: new Money(o.amount, c),
    paidBy: o.paid.map(([pubkey, v]) => ({ pubkey, amount: new Money(v, c) })),
    splits: o.split.map(([pubkey, v]) => ({ pubkey, amount: new Money(v, c) })),
    splitType: 'EXACT',
    date: o.date,
    createdBy: o.by,
    isDeleted: o.deleted,
  });
}

function settle(groupId: string, payer: string, payee: string, cents: number, date: number, deleted = false) {
  return new Settlement({ id: `s${++n}`, groupId, payer, payee, amount: new Money(cents, 'INR'), date, createdBy: payer, isDeleted: deleted });
}

function sample(): GroupRecords[] {
  const flat = group('flat', 'Flat', [[me, 'Me', 100], [bob, 'Bob', 200], [cara, 'Cara', 300]]);
  const trip = group('trip', 'Goa', [[me, 'Me', 100], [bob, 'Bob', 150]]);
  const lunch = group('lunch', 'Lunch', [[bob, 'Bob', 100], [dev, 'Dev', 110], [me, 'Me', 120]]);
  return [
    {
      group: flat,
      expenses: [
        exp('flat', { by: me, amount: 3000, paid: [[me, 3000]], split: [[me, 1000], [bob, 1000], [cara, 1000]], date: 1000, title: 'Rent' }),
        exp('flat', { by: bob, amount: 900, paid: [[bob, 900]], split: [[me, 300], [bob, 300], [cara, 300]], date: 2000, title: 'Wi-Fi' }),
        exp('flat', { by: cara, amount: 50000, paid: [[cara, 50000]], split: [[me, 50000]], date: 2500, deleted: true }),
      ],
      settlements: [settle('flat', cara, me, 400, 3000), settle('flat', bob, me, 9999, 3500, true)],
    },
    {
      group: trip,
      expenses: [exp('trip', { by: bob, amount: 2000, paid: [[bob, 2000]], split: [[me, 1000], [bob, 1000]], date: 4000, title: 'Villa' })],
      settlements: [],
    },
    {
      group: lunch,
      expenses: [exp('lunch', { by: dev, amount: 600, currency: 'USD', paid: [[dev, 600]], split: [[me, 300], [dev, 300]], date: 5000, title: 'Tacos' })],
      settlements: [],
    },
  ];
}

describe('buildActivity', () => {
  it('lists expenses, settle-ups and people joining across groups, newest first, without deleted items', () => {
    const items = buildActivity(sample(), me);
    expect(items.map((i) => `${i.kind}:${i.groupName}`)).toEqual([
      'expense:Lunch',
      'expense:Goa',
      'settlement:Flat',
      'expense:Flat',
      'expense:Flat',
      'joined:Flat',
      'joined:Flat',
      'joined:Goa',
      'joined:Lunch',
      'joined:Lunch',
    ]);
    expect(items.some((i) => i.kind === 'settlement' && i.cents === 9999)).toBe(false);
    expect(items.some((i) => i.kind === 'expense' && i.cents === 50000)).toBe(false);
  });

  it('says what each expense means for you', () => {
    const items = buildActivity(sample(), me);
    const rent = items.find((i) => i.kind === 'expense' && i.title === 'Rent');
    const villa = items.find((i) => i.kind === 'expense' && i.title === 'Villa');
    expect(rent && rent.kind === 'expense' && rent.impact).toEqual({ kind: 'lent', cents: 2000 });
    expect(villa && villa.kind === 'expense' && villa.impact).toEqual({ kind: 'borrowed', cents: 1000 });
  });

  it('does not say the group creator "joined"', () => {
    const items = buildActivity(sample(), me);
    expect(items.filter((i) => i.kind === 'joined' && i.groupId === 'flat').map((i) => i.by).sort()).toEqual([bob, cara].sort());
    expect(items.filter((i) => i.kind === 'joined' && i.groupId === 'lunch').map((i) => i.by).sort()).toEqual([dev, me].sort());
  });
});

describe('unreadCount', () => {
  it("counts only other people's activity after the last visit", () => {
    const items = buildActivity(sample(), me);
    expect(unreadCount(items, me, 0)).toBe(items.filter((i) => i.by !== me).length);
    expect(unreadCount(items, me, 2500)).toBe(3); // Cara's settle-up, Bob's Villa, Dev's Tacos
    expect(unreadCount(items, me, 5000)).toBe(0);
  });
});

describe('friendBalances', () => {
  it('adds up what each person owes you or you owe them, per currency, with the groups it comes from', () => {
    const friends = friendBalances(sample(), me);
    const byName = Object.fromEntries(friends.map((f) => [f.name, f]));

    // Flat, as Settle up simplifies it: Bob's net is -400 (paid 900, share 1300), so Bob pays
    // me 400; Cara's 300 for Bob's Wi-Fi is routed to me instead. Goa: I owe Bob 1000.
    // Across both: I owe Bob 600.
    expect([...byName.Bob!.net]).toEqual([['INR', -600]]);
    expect(byName.Bob!.groups.map((g) => [g.groupName, g.cents]).sort()).toEqual([
      ['Flat', 400],
      ['Goa', -1000],
    ]);
    expect(byName.Bob!.sharedGroups).toBe(3);

    // Flat: Cara owes me 1300, paid 400 → 900.
    expect([...byName.Cara!.net]).toEqual([['INR', 900]]);
    // Lunch is in dollars and stays separate.
    expect([...byName.Dev!.net]).toEqual([['USD', -300]]);
  });

  it('always agrees with what Settle up shows in each group', () => {
    const all = sample();
    const friends = friendBalances(all, me);
    for (const { group, expenses, settlements } of all) {
      for (const t of simplifiedTransfers(expenses, settlements)) {
        if (t.from !== me && t.to !== me) continue;
        const other = t.from === me ? t.to : t.from;
        const line = friends.find((f) => f.pubkey === other)!.groups.find((g) => g.groupId === group.id && g.currency === t.currency)!;
        expect(Math.abs(line.cents)).toBe(t.cents);
      }
    }
  });

  it('lists people you are square with, after the rest', () => {
    const all = sample();
    // Cara settles the rest.
    all[0]!.settlements.push(settle('flat', cara, me, 900, 6000));
    const friends = friendBalances(all, me);
    const cara2 = friends.find((f) => f.name === 'Cara')!;
    expect(cara2.net.size).toBe(0);
    expect(friends[friends.length - 1]!.name).toBe('Cara');
  });

  it('ignores groups you are not in', () => {
    const other = group('other', 'Not mine', [[bob, 'Bob', 1], [cara, 'Cara', 2]]);
    const friends = friendBalances(
      [{ group: other, expenses: [exp('other', { by: bob, amount: 100, paid: [[bob, 100]], split: [[cara, 100]], date: 1 })], settlements: [] }],
      me,
    );
    expect(friends).toEqual([]);
  });
});
