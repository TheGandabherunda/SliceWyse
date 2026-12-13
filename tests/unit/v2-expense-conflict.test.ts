/**
 * Two people edit the same expense at about the same time. Phones receive the edits in
 * different orders, but every phone must end up showing the same expense.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../../src/infrastructure/db/SliceWyseDatabase';
import { applyGroupEvent } from '../../src/v2/sync/applyGroupEvent';
import type { GroupEvent } from '../../src/v2/sync/GroupEvents';

const GROUP_ID = 'grp_flat';
const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const now = Date.now();

const ev = (id: string, author: string, createdAt: number, type: GroupEvent['type'], payload: object): GroupEvent =>
  ({ id, author, createdAt, type, payload: { type, ...payload } }) as GroupEvent;

const created = ev('e-group', A, 100, 'GROUP_CREATED', {
  groupId: GROUP_ID, name: 'Flat', currency: 'INR', keyVersion: 1, parentEventIds: [], createdAt: now,
  members: [{ pubkey: A, displayName: 'Alice', joinedAt: now }, { pubkey: B, displayName: 'Bob', joinedAt: now }],
});
const dinner = ev('e-dinner', A, 110, 'EXPENSE_CREATED', {
  id: 'exp-1', groupId: GROUP_ID, title: 'Dinner', amountCents: 1000, currency: 'INR',
  paidBy: [{ pubkey: A, amountCents: 1000 }],
  splits: [{ pubkey: A, amountCents: 500 }, { pubkey: B, amountCents: 500 }],
  splitType: 'EQUAL', date: now, createdBy: A, parentEventIds: [],
});
const edit = (id: string, author: string, createdAt: number, revision: number, amountCents: number, title: string) =>
  ev(id, author, createdAt, 'EXPENSE_UPDATED', {
    id: 'exp-1', groupId: GROUP_ID, title, amountCents, currency: 'INR',
    paidBy: [{ pubkey: author, amountCents }],
    splits: [{ pubkey: A, amountCents: amountCents / 2 }, { pubkey: B, amountCents: amountCents / 2 }],
    splitType: 'EQUAL', date: now, revision, parentEventIds: [],
  });
const deleted = (id: string, createdAt: number) =>
  ev(id, B, createdAt, 'EXPENSE_DELETED', { id: 'exp-1', groupId: GROUP_ID, parentEventIds: [], isDeleted: true });

async function clearDb() {
  await Promise.all([db.groups.clear(), db.members.clear(), db.expenses.clear(), db.settlements.clear(), db.events.clear()]);
}

/** A fresh phone that receives the group, the expense, then `events` in this order. */
async function phoneAfter(events: GroupEvent[]) {
  await clearDb();
  for (const e of [created, dinner, ...events]) await applyGroupEvent(e, GROUP_ID);
  const row = await db.expenses.get('exp-1');
  return { title: row?.title, amountCents: row?.amountCents, isDeleted: row?.isDeleted };
}

describe('Two people editing the same expense', () => {
  beforeEach(clearDb);

  it('both phones keep the same edit, whichever arrives first (later edit wins)', async () => {
    const alice = edit('e-alice', A, 200, 2, 1200, 'Dinner at Toit');
    const bob = edit('e-bob', B, 205, 2, 1600, 'Dinner + drinks');
    const one = await phoneAfter([alice, bob]);
    const two = await phoneAfter([bob, alice]);
    expect(one).toEqual(two);
    expect(one).toMatchObject({ title: 'Dinner + drinks', amountCents: 1600 });
  });

  it('edits made in the same second still agree (tie broken the same way everywhere)', async () => {
    const x = edit('e-1111', A, 300, 2, 1200, 'From Alice');
    const y = edit('e-9999', B, 300, 2, 1800, 'From Bob');
    const one = await phoneAfter([x, y]);
    const two = await phoneAfter([y, x]);
    expect(one).toEqual(two);
    expect(one.title).toBe('From Bob');
  });

  it('an older edit arriving late does not undo a newer one', async () => {
    const first = edit('e-first', A, 200, 2, 1200, 'First fix');
    const second = edit('e-second', B, 260, 3, 1400, 'Second fix');
    const inOrder = await phoneAfter([first, second]);
    const late = await phoneAfter([second, first]);
    expect(late).toEqual(inOrder);
    expect(late).toMatchObject({ title: 'Second fix', amountCents: 1400 });
  });

  it('a delete wins over an edit in either order', async () => {
    const change = edit('e-change', A, 200, 2, 1200, 'Changed');
    const gone = deleted('e-gone', 201);
    expect((await phoneAfter([change, gone])).isDeleted).toBe(true);
    expect((await phoneAfter([gone, change])).isDeleted).toBe(true);
  });

  it('three edits in every order end the same', async () => {
    const edits = [
      edit('e-p', A, 200, 2, 1100, 'P'),
      edit('e-q', B, 210, 2, 1300, 'Q'),
      edit('e-r', A, 205, 3, 1500, 'R'),
    ];
    const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    const results = [];
    for (const o of orders) results.push(await phoneAfter(o.map((i) => edits[i]!)));
    for (const r of results) expect(r).toEqual(results[0]);
    expect(results[0]).toMatchObject({ title: 'R', amountCents: 1500 });
  });
});
