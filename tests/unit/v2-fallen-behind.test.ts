/**
 * A phone that was away while relays deleted messages it needed can't read its group any more.
 * The app should notice and say so, instead of silently showing an old copy.
 */
import { describe, it, expect } from 'vitest';
import { FakeRelay } from '../helpers/marmotHarness';
import { makeDevice, advanceClock, type Device, inviteFrom } from '../helpers/syncDevice';
import { BEHIND_AFTER_MS } from '../../src/v2/sync/MarmotSync';

async function rounds(devices: Device[], n = 3) {
  for (let i = 0; i < n; i++) {
    advanceClock(70_000);
    for (const d of devices) await d.sync.tick();
  }
}

/** Alice adds an expense paid by her, split with nobody else (enough to need the group's key). */
async function addExpense(alice: Device, groupId: string, id: string, title: string) {
  const a = alice.sync.pubkey;
  await alice.sync.send(groupId, 'EXPENSE_CREATED', {
    id, groupId, title, amountCents: 1000, currency: 'INR',
    paidBy: [{ pubkey: a, amountCents: 1000 }],
    splits: [{ pubkey: a, amountCents: 1000 }],
    splitType: 'EQUAL', date: Date.now(), createdBy: a, parentEventIds: [],
  });
}

/** Makes a two-person group with Bob in it. */
async function twoPeople() {
  const relay = new FakeRelay();
  const alice = makeDevice(relay, 'Alice');
  const bob = makeDevice(relay, 'Bob');
  const groupId = await alice.sync.createGroup('Flat', 'INR');
  const { link } = await alice.sync.createInvite(groupId, 'https://slicewyse.app/');
  const invite = await inviteFrom(bob, link);
  await bob.sync.requestJoin(invite);
  await rounds([alice, bob]);
  return { relay, alice, bob, groupId };
}

describe('noticing a phone has fallen behind', () => {
  it('a phone that keeps up is fine', async () => {
    const { alice, bob, groupId } = await twoPeople();
    await addExpense(alice, groupId, 'e1', 'Rent');
    await rounds([alice, bob]);
    expect(bob.records.expenseTitles(groupId)).toEqual(['Rent']);
    expect(await bob.sync.groupHealth(groupId)).toEqual({ state: 'ok' });
    expect((await bob.sync.tick()).behind).toEqual([]);
  });

  it('when the messages a phone missed are deleted, it says the group has fallen behind', async () => {
    const { relay, alice, bob, groupId } = await twoPeople();
    expect(await bob.sync.groupHealth(groupId)).toEqual({ state: 'ok' });

    // While Bob is away, the group moves on: a third person joins (a new key for everyone)…
    const carol = makeDevice(relay, 'Carol');
    const { link } = await alice.sync.createInvite(groupId, 'https://slicewyse.app/');
    const invite = await inviteFrom(carol, link);
    await carol.sync.requestJoin(invite);
    const before = new Set(relay.events.map((e) => e.id));
    await rounds([alice, carol]);

    // …and the relay deletes the message that would have given Bob the new key.
    const groupKeyChanges = relay.events.filter((e) => e.kind === 445 && !before.has(e.id));
    expect(groupKeyChanges.length).toBeGreaterThan(0);
    const firstChange = groupKeyChanges[0]!;
    relay.events = relay.events.filter((e) => e.id !== firstChange.id);

    // Something new happens that Bob can't open without that key.
    await addExpense(alice, groupId, 'e2', 'Groceries');
    await rounds([alice, carol], 1);

    // Bob comes back. At first the app gives the missing message time to turn up…
    await rounds([bob]);
    expect((await bob.sync.groupHealth(groupId)).state).toBe('ok');
    // …but once messages have sat unopened for half an hour, it says the group has fallen behind.
    advanceClock(BEHIND_AFTER_MS);
    await rounds([bob], 1);
    expect((await bob.sync.groupHealth(groupId)).state).toBe('behind');
    expect((await bob.sync.tick()).behind).toEqual([groupId]);
    // Alice is unaffected.
    expect(await alice.sync.groupHealth(groupId)).toEqual({ state: 'ok' });
  });
});
