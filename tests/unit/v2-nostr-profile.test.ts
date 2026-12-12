/**
 * Saving your name to your public Nostr profile changes only the name and keeps everything
 * else other Nostr apps put there. It never saves blind when the profile can't be fetched.
 */
import { describe, it, expect } from 'vitest';
import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent, type Event as NostrEvent } from 'nostr-tools/pure';
import { saveNameToNostrProfile, type ProfileNetwork } from '../../src/v2/nostrProfile';

const sk = generateSecretKey();
const pubkey = getPublicKey(sk);
const signer = { signEvent: (d: Parameters<typeof finalizeEvent>[0]) => finalizeEvent(d, sk) };
const NOW = 1_800_000_000_000;

function fakeNetwork(latest: NostrEvent | null | 'unreachable', accept = true) {
  const published: NostrEvent[] = [];
  const network: ProfileNetwork = {
    fetchLatest: async () => latest,
    publish: async (e) => {
      published.push(e);
      return accept;
    },
  };
  return { network, published };
}

const existing = finalizeEvent(
  {
    kind: 0,
    created_at: Math.floor(NOW / 1000) + 60, // a slightly fast clock on another device
    tags: [['alt', 'profile']],
    content: JSON.stringify({ name: 'old', display_name: 'Old Name', about: 'Hiker', picture: 'https://img/p.png', lud16: 'me@wallet.com', nip05: 'me@site.com' }),
  },
  sk,
);

describe('Saving the name to the Nostr profile', () => {
  it('changes only the name and keeps every other field and tag', async () => {
    const { network, published } = fakeNetwork(existing);
    expect(await saveNameToNostrProfile(pubkey, ' Abi ', signer, network, () => NOW)).toBe('saved');
    expect(published).toHaveLength(1);
    const e = published[0]!;
    expect(verifyEvent(e)).toBe(true);
    expect(e.kind).toBe(0);
    expect(JSON.parse(e.content)).toEqual({
      name: 'Abi', display_name: 'Abi', about: 'Hiker', picture: 'https://img/p.png', lud16: 'me@wallet.com', nip05: 'me@site.com',
    });
    expect(e.tags).toEqual([['alt', 'profile']]);
    expect(e.created_at).toBeGreaterThan(existing.created_at);
  });

  it('creates a profile with just the name when there is none', async () => {
    const { network, published } = fakeNetwork(null);
    await saveNameToNostrProfile(pubkey, 'Abi', signer, network, () => NOW);
    expect(JSON.parse(published[0]!.content)).toEqual({ name: 'Abi', display_name: 'Abi' });
    expect(published[0]!.created_at).toBe(Math.floor(NOW / 1000));
  });

  it('does not save anything when Nostr can’t be reached', async () => {
    const { network, published } = fakeNetwork('unreachable');
    await expect(saveNameToNostrProfile(pubkey, 'Abi', signer, network, () => NOW)).rejects.toThrow(/online/);
    expect(published).toHaveLength(0);
  });

  it('skips the save when the name is already the same', async () => {
    const same = finalizeEvent({ kind: 0, created_at: 1, tags: [], content: JSON.stringify({ name: 'Abi', display_name: 'Abi', about: 'x' }) }, sk);
    const { network, published } = fakeNetwork(same);
    expect(await saveNameToNostrProfile(pubkey, 'Abi', signer, network, () => NOW)).toBe('unchanged');
    expect(published).toHaveLength(0);
  });

  it('reports a failure when no relay accepts the update', async () => {
    const { network } = fakeNetwork(null, false);
    await expect(saveNameToNostrProfile(pubkey, 'Abi', signer, network, () => NOW)).rejects.toThrow(/relay/);
  });
});
