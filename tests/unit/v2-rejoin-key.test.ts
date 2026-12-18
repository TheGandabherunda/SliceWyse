/**
 * Getting back into shared groups after restoring on a new phone, without asking for an invite.
 *
 * Each group has a private rejoin key, shared only inside the encrypted group. A new phone
 * restored from backup asks to rejoin with it; members let it in only if the account asking
 * is already a member. Anyone else holding the key is refused.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { FakeRelay } from '../helpers/marmotHarness';
import { makeDevice, advanceClock, inviteFrom, type Device } from '../helpers/syncDevice';

const APP = 'https://slicewyse.app/';

function expense(groupId: string, payer: string, id: string, title: string, cents: number) {
  return {
    id, groupId, title, amountCents: cents, currency: 'INR',
    paidBy: [{ pubkey: payer, amountCents: cents }],
    splits: [{ pubkey: payer, amountCents: cents }],
    splitType: 'EXACT' as const, date: Date.now(), createdBy: payer, parentEventIds: [],
  };
}

async function rounds(devices: Device[], n = 4) {
  for (let i = 0; i < n; i++) {
    advanceClock(70_000);
    for (const d of devices) await d.sync.tick();
  }
}

async function sharedGroup() {
  const relay = new FakeRelay();
  const alice = makeDevice(relay, 'Alice');
  const bob = makeDevice(relay, 'Bob');
  const groupId = await alice.sync.createGroup('Flat', 'INR');
  const { link } = await alice.sync.createInvite(groupId, APP);
  await bob.sync.requestJoin(await inviteFrom(bob, link));
  await rounds([alice, bob]);
  return { relay, alice, bob, groupId };
}

describe('the rejoin key', () => {
  it('every member has the same key for a group, and backups carry it', async () => {
    const { alice, bob, groupId } = await sharedGroup();
    const a = await alice.sync.rejoinKey(groupId);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await bob.sync.rejoinKey(groupId)).toBe(a);
    expect((await bob.sync.backupExtras(groupId)).rejoinKey).toBe(a);
  });

  it('a new phone gets back into the group with it, and both sides carry on', async () => {
    const { relay, alice, bob, groupId } = await sharedGroup();
    await alice.sync.send(groupId, 'EXPENSE_CREATED', expense(groupId, alice.sync.pubkey, 'rent', 'Rent', 400_000));
    await rounds([alice, bob]);
    const key = await bob.sync.rejoinKey(groupId);

    // Bob restores his account (same key) on a new phone; his backup gave it the rejoin key.
    const newPhone = makeDevice(relay, 'Bob', { secretKeyHex: bob.secretKeyHex });
    await newPhone.sync.requestRejoin({ groupId, groupName: 'Flat', rejoinKey: key! });
    await rounds([alice, newPhone]);

    expect(newPhone.records.groups.has(groupId)).toBe(true);
    expect(newPhone.records.expenseTitles(groupId)).toEqual(['Rent']);

    // Life goes on both ways.
    await newPhone.sync.send(groupId, 'EXPENSE_CREATED', expense(groupId, bob.sync.pubkey, 'wifi', 'Wi-Fi', 99_900));
    await alice.sync.send(groupId, 'EXPENSE_CREATED', expense(groupId, alice.sync.pubkey, 'gas', 'Gas', 50_000));
    await rounds([alice, newPhone]);
    expect(alice.records.expenseTitles(groupId)).toEqual(['Gas', 'Rent', 'Wi-Fi']);
    expect(newPhone.records.expenseTitles(groupId)).toEqual(['Gas', 'Rent', 'Wi-Fi']);
    // Still one Bob.
    const members = await newPhone.records.memberPubkeys(groupId);
    expect(members.filter((p) => p === bob.sync.pubkey)).toHaveLength(1);
  });

  it('someone who is not a member is refused, even holding the key', async () => {
    const { relay, alice, bob, groupId } = await sharedGroup();
    const key = await bob.sync.rejoinKey(groupId);
    const stranger = makeDevice(relay, 'Mallory');
    await stranger.sync.requestRejoin({ groupId, groupName: 'Flat', rejoinKey: key! });
    await rounds([alice, stranger]);
    expect(stranger.records.groups.has(groupId)).toBe(false);
    const members = await alice.records.memberPubkeys(groupId);
    expect(members).not.toContain(stranger.sync.pubkey);
  });

  it('the old phone can no longer read new messages', async () => {
    const { relay, alice, bob, groupId } = await sharedGroup();
    const key = await bob.sync.rejoinKey(groupId);
    const newPhone = makeDevice(relay, 'Bob', { secretKeyHex: bob.secretKeyHex });
    await newPhone.sync.requestRejoin({ groupId, groupName: 'Flat', rejoinKey: key! });
    await rounds([alice, newPhone]);
    await alice.sync.send(groupId, 'EXPENSE_CREATED', expense(groupId, alice.sync.pubkey, 'secret', 'After the switch', 1_000));
    await rounds([alice, newPhone, bob]);
    expect(bob.records.expenseTitles(groupId)).not.toContain('After the switch');
    expect(newPhone.records.expenseTitles(groupId)).toContain('After the switch');
  });

  it('a phone that is still in the group is not re-added', async () => {
    const { alice, bob, groupId } = await sharedGroup();
    const key = await bob.sync.rejoinKey(groupId);
    expect(await bob.sync.requestRejoin({ groupId, groupName: 'Flat', rejoinKey: key! })).toBe(groupId);
    await rounds([alice, bob]);
    expect((await alice.sync.tick()).admitted).toEqual([]);
  });
});
