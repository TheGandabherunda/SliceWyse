/**
 * Spike: prove two independent devices can share an encrypted SliceWyse group
 * over a Nostr relay using Marmot (MLS). No mocks inside the library — only the
 * relay is simulated in memory.
 */
import { describe, it, expect } from 'vitest';
import { MarmotClient } from '@internet-privacy/marmot-ts';
import { InMemoryKeyValueStore } from '@internet-privacy/marmot-ts/extra';
import { generateSecretKey, getPublicKey } from 'nostr-tools';
import { bytesToHex, randomBytes } from '@noble/hashes/utils.js';
import { LocalKeySigner } from '../../src/v2/sync/LocalKeySigner';
import {
  FakeRelay,
  TEST_RELAY as RELAY,
  expenseIntent,
  fakeNetwork,
  groupEvents,
  ingestExpenses,
} from '../helpers/marmotHarness';

function makeDevice(relay: FakeRelay) {
  const sk = generateSecretKey();
  const pubkey = getPublicKey(sk);
  const client = new MarmotClient({
    signer: new LocalKeySigner(sk) as never,
    network: fakeNetwork(relay),
    groupStateStore: new InMemoryKeyValueStore(),
    keyPackageStore: new InMemoryKeyValueStore(),
    ingestStateStore: new InMemoryKeyValueStore(),
    clientId: bytesToHex(randomBytes(32)),
  });
  return { pubkey, client };
}

describe('Marmot spike: two devices share an encrypted group', () => {
  it('creates a group, invites, joins and exchanges expenses both ways', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay);
    const bob = makeDevice(relay);

    // Bob publishes a key package so others can invite him (works while Alice is offline).
    await bob.client.keyPackages.create({ relays: [RELAY] });
    const [bobKp] = relay.query([{ kinds: [30443], authors: [bob.pubkey], limit: 1 }]);
    expect(bobKp, 'Bob key package on relay').toBeTruthy();

    // Alice creates the group and invites Bob.
    const aliceGroup = await alice.client.groups.create('Goa, December', {
      description: 'SliceWyse spike',
      relays: [RELAY],
      adminPubkeys: [alice.pubkey],
    });
    await alice.client.groups.invite(aliceGroup.id, bobKp!);

    // Bob later fetches his gift-wrapped Welcome from the relay and joins.
    const wraps = relay.query([{ kinds: [1059], '#p': [bob.pubkey] }]);
    expect(wraps.length, 'gift-wrapped welcome for Bob').toBeGreaterThan(0);
    await bob.client.invites.ingestEvents(wraps);
    await bob.client.invites.decryptGiftWraps();
    const [invite] = await bob.client.invites.getUnread();
    expect(invite, 'Bob has an unread invite').toBeTruthy();
    const { group: bobGroup } = await bob.client.joinGroupFromWelcome({ welcomeRumor: invite! });
    expect(bytesToHex(bobGroup.groupData.nostrGroupId)).toBe(bytesToHex(aliceGroup.groupData.nostrGroupId));

    // Alice records an expense; Bob decrypts it.
    const dinner = { id: 'exp-1', title: 'Seafood at Britto’s', amountMinor: 486000, currency: 'INR', paidBy: alice.pubkey };
    await alice.client.groups.send(aliceGroup.id, expenseIntent(alice.pubkey, dinner));
    expect(await ingestExpenses(bobGroup, groupEvents(relay, bobGroup))).toContainEqual(dinner);

    // Bob records one back; Alice decrypts it.
    const scooters = { id: 'exp-2', title: 'Scooter rentals', amountMinor: 240000, currency: 'INR', paidBy: bob.pubkey };
    await bob.client.groups.send(bobGroup.id, expenseIntent(bob.pubkey, scooters));
    expect(await ingestExpenses(aliceGroup, groupEvents(relay, aliceGroup))).toContainEqual(scooters);

    // Nothing on the relay reveals the expense in plain text.
    const raw = JSON.stringify(relay.events);
    expect(raw).not.toContain('Britto');
    expect(raw).not.toContain('Scooter');
  }, 60_000);
});
