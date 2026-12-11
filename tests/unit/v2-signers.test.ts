/**
 * Every kind of account signs and encrypts through the same shape, and the sync engine
 * works with a signer that isn't a key on this device.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { InMemoryKeyValueStore } from '@internet-privacy/marmot-ts/extra';
import { finalizeEvent, generateSecretKey, getPublicKey, nip44, verifyEvent, type EventTemplate } from 'nostr-tools';
import { bytesToHex, randomBytes } from '@noble/hashes/utils.js';
import {
  MissingEncryptionError,
  extensionSigner,
  localSigner,
  remoteSigner,
  type Nip07,
  type RemoteSignerConnection,
} from '../../src/v2/sync/signers';
import { MarmotSync } from '../../src/v2/sync/MarmotSync';
import { parseInvite } from '../../src/v2/sync/invites';
import { FakeRelay, TEST_RELAY, fakeNetwork } from '../helpers/marmotHarness';
import { MemoryGroupStore } from '../helpers/memoryGroupStore';
import { makeDevice } from '../helpers/syncDevice';

const draft: EventTemplate = { kind: 1, created_at: 1_700_000_000, tags: [], content: 'hi' };

/** A pretend browser extension holding `sk`, with or without NIP-44 support. */
function fakeExtension(sk: Uint8Array, withNip44 = true): Nip07 {
  const ck = (peer: string) => nip44.v2.utils.getConversationKey(sk, peer);
  return {
    getPublicKey: async () => getPublicKey(sk),
    signEvent: async (d) => finalizeEvent(d, sk),
    ...(withNip44
      ? {
          nip44: {
            encrypt: async (peer: string, text: string) => nip44.v2.encrypt(text, ck(peer)),
            decrypt: async (peer: string, text: string) => nip44.v2.decrypt(text, ck(peer)),
          },
        }
      : {}),
  };
}

/** A pretend remote signer app (Amber / nsec.app) holding `sk`. */
function fakeRemote(sk: Uint8Array): RemoteSignerConnection {
  const ck = (peer: string) => nip44.v2.utils.getConversationKey(sk, peer);
  return {
    getPublicKey: async () => getPublicKey(sk),
    signEvent: async (d) => finalizeEvent(d, sk),
    nip44Encrypt: async (peer, text) => nip44.v2.encrypt(text, ck(peer)),
    nip44Decrypt: async (peer, text) => nip44.v2.decrypt(text, ck(peer)),
  };
}

describe('account signers', () => {
  it('each kind signs as its account and round-trips encryption with a peer', async () => {
    const sk = generateSecretKey();
    const peerSk = generateSecretKey();
    const peer = getPublicKey(peerSk);
    const peerCk = nip44.v2.utils.getConversationKey(peerSk, getPublicKey(sk));

    for (const signer of [localSigner(bytesToHex(sk)), extensionSigner(fakeExtension(sk)), remoteSigner(fakeRemote(sk))]) {
      expect(await signer.getPublicKey()).toBe(getPublicKey(sk));
      const signed = await signer.signEvent(draft);
      expect(signed.pubkey).toBe(getPublicKey(sk));
      expect(verifyEvent(signed)).toBe(true);
      const sealed = await signer.nip44.encrypt(peer, 'secret note');
      expect(nip44.v2.decrypt(sealed, peerCk)).toBe('secret note');
      expect(await signer.nip44.decrypt(peer, nip44.v2.encrypt('reply', peerCk))).toBe('reply');
    }
  });

  it('an extension without encryption support says so plainly', async () => {
    const signer = extensionSigner(fakeExtension(generateSecretKey(), false));
    expect(() => signer.nip44.encrypt('a'.repeat(64), 'x')).toThrow(MissingEncryptionError);
    expect(() => signer.nip44.encrypt('a'.repeat(64), 'x')).toThrow(/NIP-44/);
  });
});

describe('encrypted groups with a signer that is not a key on this device', () => {
  it('an extension account can be invited, join, and read the group', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice');
    const groupId = await alice.sync.createGroup('Trip', 'INR');

    // Bob's key lives in his browser extension; the app never sees it.
    const bobSk = generateSecretKey();
    const records = new MemoryGroupStore();
    const bob = new MarmotSync({
      signer: extensionSigner(fakeExtension(bobSk)),
      pubkey: getPublicKey(bobSk),
      displayName: 'Bob',
      network: fakeNetwork(relay),
      relays: [TEST_RELAY],
      clientId: bytesToHex(randomBytes(32)),
      stores: {
        groupStateStore: new InMemoryKeyValueStore(),
        keyPackageStore: new InMemoryKeyValueStore(),
        inviteStore: new InMemoryKeyValueStore(),
        ingestStateStore: new InMemoryKeyValueStore(),
      },
      groupStore: records,
      state: new InMemoryKeyValueStore<unknown>(),
    });

    const { link } = await alice.sync.createInvite(groupId, 'https://slicewyse.app/');
    const parsed = parseInvite(link);
    if (!parsed.ok) throw new Error(parsed.problem);
    await bob.requestJoin(parsed.invite);
    await alice.sync.tick();
    expect((await bob.tick()).joined).toEqual([groupId]);
    expect(records.groups.get(groupId)?.name).toBe('Trip');
  });

  it('refuses to send a join request if the signer signs as someone else', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice');
    const groupId = await alice.sync.createGroup('Trip', 'INR');
    const { link } = await alice.sync.createInvite(groupId, 'https://slicewyse.app/');
    const parsed = parseInvite(link);
    if (!parsed.ok) throw new Error(parsed.problem);

    // The app thinks it is account A, but the extension has since switched to account B.
    const a = generateSecretKey();
    const b = generateSecretKey();
    const confused = new MarmotSync({
      signer: extensionSigner(fakeExtension(b)),
      pubkey: getPublicKey(a),
      displayName: 'Confused',
      network: fakeNetwork(relay),
      relays: [TEST_RELAY],
      clientId: bytesToHex(randomBytes(32)),
      stores: { groupStateStore: new InMemoryKeyValueStore(), keyPackageStore: new InMemoryKeyValueStore() },
      groupStore: new MemoryGroupStore(),
      state: new InMemoryKeyValueStore<unknown>(),
    });
    await expect(confused.requestJoin(parsed.invite)).rejects.toThrow(/different account/);
  });
});
