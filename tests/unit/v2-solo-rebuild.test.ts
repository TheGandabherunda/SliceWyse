/**
 * A group with only you in it can't be rejoined after a restore (nobody else is there to let you
 * back in), so it's rebuilt: a fresh encrypted group under the same group, with every expense, and
 * the invite links you'd already shared still working.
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

/** What a restored phone gets from the backup for a group (see backup.ts). */
async function backupOf(d: Device, groupId: string) {
  const snapshot = await d.records.snapshot(groupId);
  const extras = await d.sync.backupExtras(groupId);
  return { snapshot: snapshot!, extras };
}

/** Puts a backed-up group into a new phone's records, as restoring does. */
async function restoreInto(d: Device, author: string, groupId: string, snapshot: unknown) {
  await d.records.apply(
    [{ id: 'backup', author, createdAt: 0, type: 'GROUP_SNAPSHOT', payload: snapshot } as never],
    groupId,
  );
}

describe('rebuilding a group that was just you', () => {
  it('comes back with the same name and expenses, and works for new invites', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice');
    const groupId = await alice.sync.createGroup('Savings jar', 'INR');
    await alice.sync.send(groupId, 'EXPENSE_CREATED', expense(groupId, alice.sync.pubkey, 'e1', 'Gold coin', 500_000));
    await rounds([alice], 1);
    const saved = await backupOf(alice, groupId);

    // Alice restores her account on a new phone.
    const newPhone = makeDevice(relay, 'Alice', { secretKeyHex: alice.secretKeyHex });
    await restoreInto(newPhone, alice.sync.pubkey, groupId, saved.snapshot);
    const rebuilt = await newPhone.sync.rebuildSoloGroup({ groupId, name: 'Savings jar', extras: saved.extras });
    expect(rebuilt).toMatch(/^[0-9a-f]{64}$/);
    const newId = rebuilt as string;

    // It's a fresh encrypted group (the old one can't be reopened), with everything in it.
    expect(newId).not.toBe(groupId);
    expect(await newPhone.sync.groupIds()).toEqual([newId]);
    expect(newPhone.records.expenseTitles(newId)).toEqual(['Gold coin']);
    expect(newPhone.records.groups.get(newId)?.name).toBe('Savings jar');
    // The old copy is gone from this phone.
    expect(newPhone.records.groups.has(groupId)).toBe(false);

    // She can keep using it: a new expense, and a new invite that works.
    await newPhone.sync.send(newId, 'EXPENSE_CREATED', expense(newId, alice.sync.pubkey, 'e2', 'Silver coin', 90_000));
    const friend = makeDevice(relay, 'Bina');
    const { link } = await newPhone.sync.createInvite(newId, APP);
    await friend.sync.requestJoin(await inviteFrom(friend, link));
    await rounds([newPhone, friend]);
    expect(friend.records.groups.has(newId)).toBe(true);
    expect(friend.records.expenseTitles(newId)).toEqual(['Gold coin', 'Silver coin']);
  });

  it('a link shared before the restore still lets a friend in', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice');
    const groupId = await alice.sync.createGroup('Flat', 'INR');
    await alice.sync.send(groupId, 'EXPENSE_CREATED', expense(groupId, alice.sync.pubkey, 'e1', 'Deposit', 2_000_000));
    // Alice shares a link, then loses her phone before the friend opens it.
    const { link } = await alice.sync.createInvite(groupId, APP);
    await rounds([alice], 1);
    const saved = await backupOf(alice, groupId);
    expect(saved.extras.invites).toHaveLength(1);
    expect(saved.extras.invites[0]!.secret).toBeTruthy();

    const newPhone = makeDevice(relay, 'Alice', { secretKeyHex: alice.secretKeyHex });
    await restoreInto(newPhone, alice.sync.pubkey, groupId, saved.snapshot);
    const newId = (await newPhone.sync.rebuildSoloGroup({ groupId, name: 'Flat', extras: saved.extras })) as string;

    // The friend opens the old link now, and lands in the rebuilt group.
    const friend = makeDevice(relay, 'Bina');
    await friend.sync.requestJoin(await inviteFrom(friend, link));
    await rounds([newPhone, friend]);
    expect(friend.records.groups.has(newId)).toBe(true);
    expect(friend.records.expenseTitles(newId)).toEqual(['Deposit']);
  });

  it('does nothing for a group this phone is already in', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice');
    const groupId = await alice.sync.createGroup('Flat', 'INR');
    const extras = await alice.sync.backupExtras(groupId);
    expect(await alice.sync.rebuildSoloGroup({ groupId, name: 'Flat', extras })).toBe(null);
  });
});

