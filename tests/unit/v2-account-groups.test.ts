/**
 * Your groups are part of your account: signing in on a new phone brings every group back, with
 * no switch and no restore button. Shared groups can be read straight away and reconnect once
 * another member opens SliceWyse; groups that were just you are rebuilt; links already shared
 * keep working. A copy saved while a group is still reconnecting doesn't lose it.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { FakeRelay, fakeNetwork, TEST_RELAY } from '../helpers/marmotHarness';
import { makeDevice, advanceClock, inviteFrom, testClock, type Device } from '../helpers/syncDevice';
import { localSigner } from '../../src/v2/sync/signers';
import { accountGroupIds, restoreAccountGroups, saveBackup } from '../../src/v2/sync/backup';
import type { GroupEvent } from '../../src/v2/sync/GroupEvents';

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

function account(d: Device, relay: FakeRelay) {
  return { pubkey: d.sync.pubkey, signer: localSigner(d.secretKeyHex), network: fakeNetwork(relay), relays: [TEST_RELAY] };
}

async function save(d: Device, relay: FakeRelay) {
  return saveBackup({
    ...account(d, relay),
    store: d.records,
    groupIds: await accountGroupIds(d.sync),
    extras: (g) => d.sync.backupExtras(g),
    // The test clock, so which saved copy is newest doesn't depend on how fast the machine is.
    now: Date.now() + testClock.offsetMs,
  });
}

const applyTo = (d: Device) => (event: GroupEvent, groupId: string) => d.records.apply([event], groupId);

describe('groups come back with your account', () => {
  it('a new phone gets every group: shared ones reconnect, solo ones are rebuilt, old links work', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice');
    const bob = makeDevice(relay, 'Bob');

    const flat = await alice.sync.createGroup('Flat', 'INR');
    await bob.sync.requestJoin(await inviteFrom(bob, (await alice.sync.createInvite(flat, APP)).link));
    await rounds([alice, bob]);
    await alice.sync.send(flat, 'EXPENSE_CREATED', expense(flat, alice.sync.pubkey, 'rent', 'Rent', 400_000));

    const jar = await alice.sync.createGroup('Savings jar', 'INR');
    await alice.sync.send(jar, 'EXPENSE_CREATED', expense(jar, alice.sync.pubkey, 'coin', 'Gold coin', 500_000));
    const { link: jarLink } = await alice.sync.createInvite(jar, APP);
    await rounds([alice, bob]);
    expect((await save(alice, relay)).groups).toBe(2);

    // Alice signs in on a new phone. Nothing else to do.
    const newPhone = makeDevice(relay, 'Alice', { secretKeyHex: alice.secretKeyHex });
    const r = await restoreAccountGroups({ ...account(newPhone, relay), sync: newPhone.sync, apply: applyTo(newPhone) });
    expect(r).toMatchObject({ found: true, restored: 2, reconnecting: 1, problems: [] });

    // The shared group can be read straight away, before anyone lets her back in.
    expect(newPhone.records.expenseTitles(flat)).toEqual(['Rent']);
    expect(await newPhone.sync.reconnectingGroupIds()).toEqual([flat]);

    // Bob opens SliceWyse: she's back in, both ways.
    await rounds([bob, newPhone]);
    expect(await newPhone.sync.reconnectingGroupIds()).toEqual([]);
    expect(await newPhone.sync.groupIds()).toContain(flat);
    await bob.sync.send(flat, 'EXPENSE_CREATED', expense(flat, bob.sync.pubkey, 'wifi', 'Wi-Fi', 99_900));
    await rounds([bob, newPhone]);
    expect(newPhone.records.expenseTitles(flat)).toEqual(['Rent', 'Wi-Fi']);

    // The solo group was rebuilt, and the link she'd shared still works.
    const rebuilt = (await newPhone.sync.groupIds()).find((g) => g !== flat)!;
    expect(newPhone.records.groups.get(rebuilt)?.name).toBe('Savings jar');
    const friend = makeDevice(relay, 'Bina');
    await friend.sync.requestJoin(await inviteFrom(friend, jarLink));
    await rounds([newPhone, friend]);
    expect(friend.records.expenseTitles(rebuilt)).toEqual(['Gold coin']);
  });

  it('a copy saved while a group is still reconnecting keeps that group', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice');
    const bob = makeDevice(relay, 'Bob');
    const flat = await alice.sync.createGroup('Flat', 'INR');
    await bob.sync.requestJoin(await inviteFrom(bob, (await alice.sync.createInvite(flat, APP)).link));
    await rounds([alice, bob]);
    await alice.sync.send(flat, 'EXPENSE_CREATED', expense(flat, alice.sync.pubkey, 'rent', 'Rent', 400_000));
    await rounds([alice]);
    await save(alice, relay);

    // New phone restores (later); before Bob is around, the phone saves its copy again…
    advanceClock(5 * 60 * 1000);
    const newPhone = makeDevice(relay, 'Alice', { secretKeyHex: alice.secretKeyHex });
    await restoreAccountGroups({ ...account(newPhone, relay), sync: newPhone.sync, apply: applyTo(newPhone) });
    expect(await accountGroupIds(newPhone.sync)).toEqual([flat]);
    // …and that copy, now the newest, still has what a later phone needs to get back in.
    expect(await newPhone.sync.rejoinKey(flat)).toBeTruthy();
    expect((await save(newPhone, relay)).groups).toBe(1);

    // …and that phone is lost too. A third phone (signed in later, so its request to rejoin is
    // newer) still gets the group, and can still rejoin.
    advanceClock(60 * 60 * 1000);
    const thirdPhone = makeDevice(relay, 'Alice', { secretKeyHex: alice.secretKeyHex });
    const r = await restoreAccountGroups({ ...account(thirdPhone, relay), sync: thirdPhone.sync, apply: applyTo(thirdPhone) });
    expect(r).toMatchObject({ restored: 1, reconnecting: 1 });
    expect(thirdPhone.records.expenseTitles(flat)).toEqual(['Rent']);
    await rounds([bob, thirdPhone]);
    expect(await thirdPhone.sync.groupIds()).toContain(flat);
  });

  it('a brand-new account simply has nothing to restore', async () => {
    const relay = new FakeRelay();
    const carol = makeDevice(relay, 'Carol');
    const r = await restoreAccountGroups({ ...account(carol, relay), sync: carol.sync, apply: applyTo(carol) });
    expect(r).toEqual({ found: false, restored: 0, reconnecting: 0, problems: [] });
  });
});
