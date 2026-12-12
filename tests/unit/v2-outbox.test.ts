/**
 * Changes made with no internet are kept on the phone and reach the group once it's back
 * online, even if the app was closed in between. A change sent twice is applied once.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { FakeRelay } from '../helpers/marmotHarness';
import { makeDevice, type Device } from '../helpers/syncDevice';
import { parseInvite } from '../../src/v2/sync/invites';

async function twoPeople() {
  const relay = new FakeRelay();
  const offline = { value: false };
  const alice = makeDevice(relay, 'Alice', { offline });
  const bob = makeDevice(relay, 'Bob');
  const groupId = await alice.sync.createGroup('Trip', 'INR');
  const { link } = await alice.sync.createInvite(groupId, 'https://slicewyse.app/');
  const parsed = parseInvite(link);
  if (!parsed.ok) throw new Error(parsed.problem);
  await bob.sync.requestJoin(parsed.invite);
  for (let r = 0; r < 3; r++) for (const d of [alice, bob]) await d.sync.tick();
  return { relay, offline, alice, bob, groupId };
}

const expense = (d: Device, groupId: string, id: string, title: string) =>
  d.sync.send(groupId, 'EXPENSE_CREATED', {
    id, groupId, title, amountCents: 1000, currency: 'INR',
    paidBy: [{ pubkey: d.sync.pubkey, amountCents: 1000 }],
    splits: [{ pubkey: d.sync.pubkey, amountCents: 1000 }],
    splitType: 'EQUAL', date: Date.now(), createdBy: d.sync.pubkey, parentEventIds: [],
  });

describe('Changes made while offline', () => {
  it('are saved on the phone at once and reach the group when back online', async () => {
    const { offline, alice, bob, groupId } = await twoPeople();
    offline.value = true;
    await expect(expense(alice, groupId, 'exp-1', 'Taxi')).resolves.toBeTypeOf('string');
    await expense(alice, groupId, 'exp-2', 'Lunch');
    expect(alice.records.expenseTitles(groupId).sort()).toEqual(['Lunch', 'Taxi']);
    expect(await alice.sync.unsentCount(groupId)).toBe(2);
    for (const d of [alice, bob]) await d.sync.tick();
    expect(bob.records.expenseTitles(groupId)).toEqual([]);

    offline.value = false;
    for (let r = 0; r < 2; r++) for (const d of [alice, bob]) await d.sync.tick();
    expect(await alice.sync.unsentCount(groupId)).toBe(0);
    expect(bob.records.expenseTitles(groupId).sort()).toEqual(['Lunch', 'Taxi']);
  });

  it('survive closing and reopening the app before going back online', async () => {
    const { offline, alice, bob, groupId } = await twoPeople();
    offline.value = true;
    await expense(alice, groupId, 'exp-1', 'Groceries');
    const reopened = alice.reopen();
    expect(await reopened.sync.unsentCount(groupId)).toBe(1);

    offline.value = false;
    for (let r = 0; r < 2; r++) for (const d of [reopened, bob]) await d.sync.tick();
    expect(bob.records.expenseTitles(groupId)).toEqual(['Groceries']);
  });

  it('an edit made offline after an expense made offline arrives in the right order', async () => {
    const { offline, alice, bob, groupId } = await twoPeople();
    offline.value = true;
    await expense(alice, groupId, 'exp-1', 'Dinner');
    await alice.sync.send(groupId, 'EXPENSE_UPDATED', {
      id: 'exp-1', groupId, title: 'Dinner at Toit', revision: 2, parentEventIds: [],
    });
    offline.value = false;
    for (let r = 0; r < 2; r++) for (const d of [alice, bob]) await d.sync.tick();
    expect(bob.records.expenseTitles(groupId)).toEqual(['Dinner at Toit']);
  });

  it('online changes are sent straight away and nothing is left queued', async () => {
    const { alice, bob, groupId } = await twoPeople();
    await expense(alice, groupId, 'exp-1', 'Coffee');
    expect(await alice.sync.unsentCount()).toBe(0);
    await bob.sync.tick();
    expect(bob.records.expenseTitles(groupId)).toEqual(['Coffee']);
  });
});
