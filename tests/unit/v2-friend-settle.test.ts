import { describe, it, expect } from 'vitest';
import { Group } from '../../src/domain/entities/Group';
import { Member } from '../../src/domain/entities/Member';
import { Expense } from '../../src/domain/entities/Expense';
import { Settlement } from '../../src/domain/entities/Settlement';
import { Money } from '../../src/domain/value-objects/Money';
import { Pubkey } from '../../src/domain/value-objects/Pubkey';
import { friendBalances, type GroupRecords } from '../../src/v2/ui/activity';
import { planFriendSettlement } from '../../src/v2/ui/friendSettle';
import { simplifiedTransfers } from '../../src/v2/ui/viewModel';

const me = 'a'.repeat(64);
const karan = 'b'.repeat(64);
const priya = 'c'.repeat(64);
const dev = 'd'.repeat(64);
const names: Record<string, string> = { [me]: 'Me', [karan]: 'Karan', [priya]: 'Priya', [dev]: 'Dev' };

function group(id: string, pks: string[]) {
  return new Group({
    id,
    name: id,
    currency: 'INR',
    members: pks.map((pk, i) => new Member({ pubkey: new Pubkey(pk), displayName: names[pk]!, joinedAt: i + 1 })),
    createdAt: 1,
    updatedAt: 1,
  });
}

let n = 0;
function exp(groupId: string, payer: string, split: Array<[string, number]>, currency = 'INR') {
  const total = split.reduce((s, [, v]) => s + v, 0);
  return new Expense({
    id: `e${++n}`,
    groupId,
    title: `E${n}`,
    amount: new Money(total, currency),
    paidBy: [{ pubkey: payer, amount: new Money(total, currency) }],
    splits: split.map(([pubkey, v]) => ({ pubkey, amount: new Money(v, currency) })),
    splitType: 'EXACT',
    date: n,
    createdBy: payer,
  });
}

/** Records the planned settle-ups into the groups, as the app would. */
function apply(all: GroupRecords[], plan: ReturnType<typeof planFriendSettlement>): GroupRecords[] {
  return all.map((g) => ({
    ...g,
    settlements: [
      ...g.settlements,
      ...plan.records
        .filter((r) => r.groupId === g.group.id)
        .map(
          (r) =>
            new Settlement({
              id: `s${++n}`,
              groupId: r.groupId,
              payer: r.payer,
              payee: r.payee,
              amount: new Money(r.cents, r.currency),
              date: 9e12,
              createdBy: me,
            }),
        ),
    ],
  }));
}

function owedBetween(all: GroupRecords[], a: string, b: string) {
  return all.flatMap(({ group, expenses, settlements }) =>
    simplifiedTransfers(expenses, settlements)
      .filter((t) => (t.from === a && t.to === b) || (t.from === b && t.to === a))
      .map((t) => `${group.name}: ${names[t.from]} → ${names[t.to]} ${t.cents} ${t.currency}`),
  );
}

describe('settling up with one friend across groups', () => {
  it('nets the groups: Karan owes me in the flat, I owe him for the trip', () => {
    const all: GroupRecords[] = [
      { group: group('flat', [me, karan]), expenses: [exp('flat', me, [[me, 1000], [karan, 1000]])], settlements: [] },
      { group: group('trip', [me, karan]), expenses: [exp('trip', karan, [[me, 400], [karan, 400]])], settlements: [] },
    ];
    const plan = planFriendSettlement(all, me, karan);
    expect([...plan.net]).toEqual([['INR', 600]]);
    expect(plan.records.map((r) => [r.groupName, names[r.payer], names[r.payee], r.cents])).toEqual([
      ['flat', 'Karan', 'Me', 1000],
      ['trip', 'Me', 'Karan', 400],
    ]);

    const after = apply(all, plan);
    expect(owedBetween(after, me, karan)).toEqual([]);
    expect(friendBalances(after, me).find((f) => f.pubkey === karan)!.net.size).toBe(0);
  });

  it('leaves other people’s debts alone', () => {
    // Flat: I paid 3000 for me, Karan and Priya. Priya owes me too.
    const all: GroupRecords[] = [
      {
        group: group('flat', [me, karan, priya]),
        expenses: [exp('flat', me, [[me, 1000], [karan, 1000], [priya, 1000]])],
        settlements: [],
      },
    ];
    const plan = planFriendSettlement(all, me, karan);
    const after = apply(all, plan);
    expect(owedBetween(after, me, karan)).toEqual([]);
    expect(owedBetween(after, me, priya)).toEqual(['flat: Priya → Me 1000 INR']);
  });

  it('keeps currencies apart', () => {
    const all: GroupRecords[] = [
      { group: group('flat', [me, karan]), expenses: [exp('flat', me, [[karan, 500]])], settlements: [] },
      { group: group('nyc', [me, karan]), expenses: [exp('nyc', karan, [[me, 300]], 'USD')], settlements: [] },
    ];
    const plan = planFriendSettlement(all, me, karan);
    expect([...plan.net].sort()).toEqual([
      ['INR', 500],
      ['USD', -300],
    ]);
    expect(owedBetween(apply(all, plan), me, karan)).toEqual([]);
  });

  it('nothing to do when you are square', () => {
    const all: GroupRecords[] = [{ group: group('flat', [me, karan]), expenses: [], settlements: [] }];
    expect(planFriendSettlement(all, me, karan)).toEqual({ net: new Map(), records: [] });
  });

  it('always leaves nothing between you in any group (randomised groups of up to four people)', () => {
    let seed = 11;
    const rnd = (k: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) % k);
    const people = [me, karan, priya, dev];
    for (let run = 0; run < 300; run++) {
      const all: GroupRecords[] = [];
      for (let gi = 0; gi < 1 + rnd(3); gi++) {
        const members = [me, karan, ...people.slice(2).filter(() => rnd(2) === 0)];
        const id = `g${run}_${gi}`;
        const expenses = Array.from({ length: 1 + rnd(5) }, () => {
          const payer = members[rnd(members.length)]!;
          const split = members.filter(() => rnd(3) > 0).map((pk) => [pk, 1 + rnd(5000)] as [string, number]);
          return exp(id, payer, split.length ? split : [[payer, 100]]);
        });
        all.push({ group: group(id, members), expenses, settlements: [] });
      }
      const after = apply(all, planFriendSettlement(all, me, karan));
      expect(owedBetween(after, me, karan), `run ${run}`).toEqual([]);
    }
  });
});
