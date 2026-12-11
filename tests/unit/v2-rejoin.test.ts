/**
 * Losing a phone and restoring the account on a new one.
 *
 * The restored account is the same person (same public key) but the new phone has none
 * of the group's encryption keys. Opening an invite link again must let a member bring
 * the new phone in, with the group's history, without adding the person twice.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { FakeRelay } from '../helpers/marmotHarness';
import { makeDevice, type Device } from '../helpers/syncDevice';
import { parseInvite } from '../../src/v2/sync/invites';

const APP = 'https://slicewyse.app/';

function expense(groupId: string, payer: string, id: string, title: string, cents: number) {
  return {
    id, groupId, title, amountCents: cents, currency: 'INR',
    paidBy: [{ pubkey: payer, amountCents: cents }],
    splits: [{ pubkey: payer, amountCents: cents }],
    splitType: 'EXACT' as const, date: Date.now(), createdBy: payer, parentEventIds: [],
  };
}

async function join(groupId: string, member: Device, joiner: Device) {
  const { link } = await member.sync.createInvite(groupId, APP);
  const parsed = parseInvite(link);
  if (!parsed.ok) throw new Error(parsed.problem);
  await joiner.sync.requestJoin(parsed.invite);
  await member.sync.tick();
  return joiner.sync.tick();
}

describe('Restoring on a new phone', () => {
  it('the restored phone is let back in, gets the history, and the person is not listed twice', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice');
    const bob = makeDevice(relay, 'Bob');

    const groupId = await alice.sync.createGroup('Flat', 'INR');
    await join(groupId, alice, bob);
    await alice.sync.send(groupId, 'EXPENSE_CREATED', expense(groupId, alice.sync.pubkey, 'rent', 'Rent', 4_000_000));
    await bob.sync.send(groupId, 'EXPENSE_CREATED', expense(groupId, bob.sync.pubkey, 'wifi', 'Wi-Fi', 99_900));
    await alice.sync.tick();

    // Bob loses his phone and restores his account (same key) on a new one.
    const newPhone = makeDevice(relay, 'Bob', { secretKeyHex: bob.secretKeyHex });
    expect(newPhone.sync.pubkey).toBe(bob.sync.pubkey);
    expect(newPhone.records.groups.has(groupId)).toBe(false);

    const result = await join(groupId, alice, newPhone);
    expect(result.joined).toEqual([groupId]);
    expect(newPhone.records.expenseTitles(groupId)).toEqual(['Rent', 'Wi-Fi']);

    const members = await newPhone.records.memberPubkeys(groupId);
    expect(members.filter((p) => p === bob.sync.pubkey)).toHaveLength(1);
    expect(members.sort()).toEqual([alice.sync.pubkey, bob.sync.pubkey].sort());

    // Life goes on: the restored phone adds an expense and Alice receives it.
    await newPhone.sync.send(groupId, 'EXPENSE_CREATED', expense(groupId, bob.sync.pubkey, 'gas', 'Gas', 120_000));
    await alice.sync.tick();
    expect(alice.records.expenseTitles(groupId)).toEqual(['Gas', 'Rent', 'Wi-Fi']);
  });

  it('a phone that is still in the group is not re-added by asking again', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice');
    const bob = makeDevice(relay, 'Bob');
    const groupId = await alice.sync.createGroup('Flat', 'INR');
    await join(groupId, alice, bob);

    // Bob (same phone, still in the group) opens another invite link by mistake.
    const { link } = await alice.sync.createInvite(groupId, APP);
    await bob.sync.tick(); // his phone learns about the new invite inside the group
    const parsed = parseInvite(link);
    if (!parsed.ok) throw new Error(parsed.problem);
    expect(await bob.sync.requestJoin(parsed.invite)).toBe(groupId);
    expect((await alice.sync.tick()).admitted).toEqual([]);
  });
});
