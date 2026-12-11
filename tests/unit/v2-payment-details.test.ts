/**
 * Sharing how you want to be paid back with your groups, on simulated phones.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { FakeRelay } from '../helpers/marmotHarness';
import { makeDevice } from '../helpers/syncDevice';
import { parseInvite } from '../../src/v2/sync/invites';

async function twoInAGroup() {
  const relay = new FakeRelay();
  const alice = makeDevice(relay, 'Alice');
  const bob = makeDevice(relay, 'Bob');
  const groupId = await alice.sync.createGroup('Flat', 'INR');
  const { link } = await alice.sync.createInvite(groupId, 'https://slicewyse.app/');
  const parsed = parseInvite(link);
  if (!parsed.ok) throw new Error(parsed.problem);
  await bob.sync.requestJoin(parsed.invite);
  await alice.sync.tick();
  await bob.sync.tick();
  return { relay, alice, bob, groupId };
}

describe('payment details', () => {
  it("Bob's UPI ID reaches Alice's phone, and nothing readable is on the relay", async () => {
    const { relay, alice, bob, groupId } = await twoInAGroup();

    expect(await bob.sync.sharePaymentDetails({ upiId: 'bob@okhdfc', paymentLink: '' })).toBe(1);
    await alice.sync.tick();

    expect(alice.records.paymentDetails.get(`${groupId}:${bob.sync.pubkey}`)).toMatchObject({ upiId: 'bob@okhdfc', paymentLink: '' });
    expect(JSON.stringify(relay.events)).not.toContain('bob@okhdfc');
  });

  it('a later change replaces the earlier one; clearing it stops sharing', async () => {
    const { alice, bob, groupId } = await twoInAGroup();
    await bob.sync.sharePaymentDetails({ upiId: 'bob@okhdfc', paymentLink: '' });
    await alice.sync.tick();
    await new Promise((r) => setTimeout(r, 5));
    await bob.sync.sharePaymentDetails({ upiId: '', paymentLink: 'https://paypal.me/bob' });
    await alice.sync.tick();
    expect(alice.records.paymentDetails.get(`${groupId}:${bob.sync.pubkey}`)).toMatchObject({ upiId: '', paymentLink: 'https://paypal.me/bob' });
  });

  it("nobody can set someone else's payment details", async () => {
    const { alice, bob, groupId } = await twoInAGroup();
    // Alice tries to point Bob's payments at her own UPI ID.
    await alice.sync.send(groupId, 'MEMBER_PAYMENT_DETAILS', {
      groupId,
      pubkey: bob.sync.pubkey,
      upiId: 'alice@okicici',
      paymentLink: '',
      updatedAt: Date.now(),
    });
    await bob.sync.tick();
    expect(bob.records.paymentDetails.get(`${groupId}:${bob.sync.pubkey}`)).toBeUndefined();
    expect(alice.records.paymentDetails.get(`${groupId}:${bob.sync.pubkey}`)).toBeUndefined();
  });

  it('someone who joins later gets the details shared before they arrived', async () => {
    const { relay, alice, bob, groupId } = await twoInAGroup();
    await bob.sync.sharePaymentDetails({ upiId: 'bob@okhdfc', paymentLink: '' });
    await alice.sync.tick();

    const carol = makeDevice(relay, 'Carol');
    const { link } = await alice.sync.createInvite(groupId, 'https://slicewyse.app/');
    const parsed = parseInvite(link);
    if (!parsed.ok) throw new Error(parsed.problem);
    await carol.sync.requestJoin(parsed.invite);
    await alice.sync.tick();
    await carol.sync.tick();

    expect(carol.records.paymentDetails.get(`${groupId}:${bob.sync.pubkey}`)).toMatchObject({ upiId: 'bob@okhdfc' });
  });

  it('refuses links that are not https, and malformed UPI IDs', async () => {
    const { alice, groupId } = await twoInAGroup();
    await expect(
      alice.sync.send(groupId, 'MEMBER_PAYMENT_DETAILS', { groupId, pubkey: alice.sync.pubkey, upiId: '', paymentLink: 'javascript:alert(1)', updatedAt: Date.now() }),
    ).rejects.toThrow();
    await expect(
      alice.sync.send(groupId, 'MEMBER_PAYMENT_DETAILS', { groupId, pubkey: alice.sync.pubkey, upiId: 'not a upi', paymentLink: '', updatedAt: Date.now() }),
    ).rejects.toThrow();
  });
});
