/**
 * Groups move to working relays: old groups pick up the new defaults, and a relay that has been
 * failing for 3 days is replaced. Only one member makes each change.
 */
import { describe, it, expect } from 'vitest';
import { FakeRelay } from '../helpers/marmotHarness';
import { makeDevice, advanceClock, type Device, inviteFrom } from '../helpers/syncDevice';
import { DEFAULT_RELAYS, REPLACE_AFTER_MS } from '../../src/v2/sync/relays';

const OLD = ['wss://nos.lol', 'wss://relay.primal.net', 'wss://offchain.pub'];

async function groupRelays(d: Device, groupId: string): Promise<string[]> {
  return [...((await d.sync.client.groups.get(groupId)).groupData?.relays ?? [])];
}

async function settle(devices: Device[], rounds = 4) {
  for (let i = 0; i < rounds; i++) {
    advanceClock(70_000);
    for (const d of devices) await d.sync.tick();
  }
}

describe('moving groups to working relays', () => {
  it('a group made with the old three relays picks up the new five, for every member', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice', { relays: OLD });
    const bob = makeDevice(relay, 'Bob', { relays: OLD });
    const groupId = await alice.sync.createGroup('Trip', 'INR');
    const { link } = await alice.sync.createInvite(groupId, 'https://slicewyse.app/');
    const invite = await inviteFrom(bob, link);
    await bob.sync.requestJoin(invite);
    await settle([alice, bob]);
    // The group stores its relays sorted, so compare without order.
    expect([...(await groupRelays(alice, groupId))].sort()).toEqual([...OLD].sort());

    // Both phones update to the new list.
    alice.sync.setRelays(DEFAULT_RELAYS);
    bob.sync.setRelays(DEFAULT_RELAYS);
    await settle([alice, bob]);

    expect([...(await groupRelays(alice, groupId))].sort()).toEqual([...DEFAULT_RELAYS].sort());
    expect([...(await groupRelays(bob, groupId))].sort()).toEqual([...DEFAULT_RELAYS].sort());
  });

  it('replaces a relay that has been failing for 3 days', async () => {
    const relay = new FakeRelay();
    const failing: Record<string, number> = {};
    const health = { failingSince: (u: string) => failing[u] ?? null };
    const alice = makeDevice(relay, 'Alice', { relays: DEFAULT_RELAYS, health });
    const groupId = await alice.sync.createGroup('Flat', 'INR');
    await settle([alice]);
    expect([...(await groupRelays(alice, groupId))].sort()).toEqual([...DEFAULT_RELAYS].sort());

    failing['wss://nostr.mom'] = Date.now();
    advanceClock(REPLACE_AFTER_MS);
    await settle([alice]);

    const now = await groupRelays(alice, groupId);
    expect(now).not.toContain('wss://nostr.mom');
    expect(now).toContain('wss://nostr.bitcoiner.social');
    expect(now).toHaveLength(5);
  });
});
