import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { finalizeEvent, generateSecretKey, getPublicKey, nip19, nip44 } from 'nostr-tools';
import { bytesToHex } from '@noble/hashes/utils.js';
import { db } from '../../src/infrastructure/db/SliceWyseDatabase';
import { makeBackup } from '../../src/v2/profile';
import {
  connectRemoteSigner,
  restoreFromBackup,
  signInWithExtension,
  signInWithPrivateKey,
  type RemoteSignerDeps,
} from '../../src/v2/signin';
import { signerFor } from '../../src/v2/sync/accountSigner';

const FAST = 4; // low key-stretching cost so the test is quick

async function current() {
  return db.identities.where({ isCurrent: 1 }).toArray();
}

beforeEach(async () => {
  await db.identities.clear();
});

describe('restore from backup', () => {
  it('brings back the same account, with the name given, as the only current one', async () => {
    await db.identities.put({ pubkey: 'f'.repeat(64), displayName: 'Old', isExtension: false, isCurrent: 1, createdAt: 1 });
    const sk = generateSecretKey();
    const backup = makeBackup(bytesToHex(sk), 'goa trip 2026!', FAST);

    const restored = await restoreFromBackup(backup, 'goa trip 2026!', 'Asha');
    expect(restored.pubkey).toBe(getPublicKey(sk));
    expect(restored.secretKey).toBe(bytesToHex(sk));
    expect(restored.displayName).toBe('Asha');
    expect((await current()).map((i) => i.pubkey)).toEqual([getPublicKey(sk)]);
  });

  it('a wrong password changes nothing', async () => {
    const backup = makeBackup(bytesToHex(generateSecretKey()), 'goa trip 2026!', FAST);
    await expect(restoreFromBackup(backup, 'wrong password!')).rejects.toThrow(/Wrong password/);
    expect(await db.identities.count()).toBe(0);
  });
});

describe('remote signer (Amber / nsec.app)', () => {
  // The signer app's own key (it differs from the account key it holds).
  const bunkerPubkey = getPublicKey(generateSecretKey());

  function fakeDeps(sk: Uint8Array, opts: { failConnect?: boolean } = {}): RemoteSignerDeps & { authUrls: string[] } {
    const authUrls: string[] = [];
    const ck = (peer: string) => nip44.v2.utils.getConversationKey(sk, peer);
    return {
      authUrls,
      parse: async (input) =>
        input.startsWith('bunker://') ? { pubkey: bunkerPubkey, relays: ['wss://relay.nsec.app'], secret: 'abc' } : null,
      connect: async (_client, _pointer, onAuth) => {
        onAuth('https://nsec.app/approve?x=1');
        if (opts.failConnect) throw new Error('timeout');
        return {
          getPublicKey: async () => getPublicKey(sk),
          signEvent: async (d) => finalizeEvent(d, sk),
          nip44Encrypt: async (p, t) => nip44.v2.encrypt(t, ck(p)),
          nip44Decrypt: async (p, t) => nip44.v2.decrypt(t, ck(p)),
        };
      },
    };
  }

  it('stores the connection, not the account key, and the app can sign with it', async () => {
    const sk = generateSecretKey();
    const deps = fakeDeps(sk);
    const onAuth = (url: string) => deps.authUrls.push(url);
    const id = await connectRemoteSigner('bunker://bbb?relay=wss://relay.nsec.app', { displayName: 'Ravi', deps, onAuth });

    expect(id.pubkey).toBe(getPublicKey(sk));
    expect(id.secretKey).toBeUndefined();
    expect(id.remoteSigner).toMatchObject({ bunkerPubkey, relays: ['wss://relay.nsec.app'] });
    expect(id.remoteSigner!.clientSecretKey).toMatch(/^[0-9a-f]{64}$/);
    expect(id.remoteSigner!.clientSecretKey).not.toBe(bytesToHex(sk));
    expect(deps.authUrls).toEqual(['https://nsec.app/approve?x=1']);
    expect(signerFor(id)).not.toBeNull();
  });

  it('explains what to paste when the link is wrong, and when the app does not answer', async () => {
    const deps = fakeDeps(generateSecretKey());
    await expect(connectRemoteSigner('hello', { deps })).rejects.toThrow(/bunker:\/\//);
    await expect(connectRemoteSigner('bunker://x', { deps: fakeDeps(generateSecretKey(), { failConnect: true }) })).rejects.toThrow(
      /didn’t answer/,
    );
    expect(await db.identities.count()).toBe(0);
  });
});

describe('browser extension', () => {
  const g = globalThis as unknown as { window?: unknown };
  let saved: unknown;
  beforeEach(() => {
    saved = g.window;
  });
  afterEach(() => {
    g.window = saved;
  });

  it('refuses an extension that cannot encrypt, with a plain reason', async () => {
    const sk = generateSecretKey();
    g.window = { nostr: { getPublicKey: async () => getPublicKey(sk), signEvent: async (d: never) => finalizeEvent(d, sk) } };
    await expect(signInWithExtension('Ravi')).rejects.toThrow(/NIP-44/);
    expect(await db.identities.count()).toBe(0);
  });

  it('says so when no extension is installed', async () => {
    g.window = {};
    await expect(signInWithExtension()).rejects.toThrow(/No Nostr browser extension/);
  });
});

describe('private key', () => {
  it('signs in with an nsec', async () => {
    const sk = generateSecretKey();
    const id = await signInWithPrivateKey(nip19.nsecEncode(sk), 'Ravi');
    expect(id.pubkey).toBe(getPublicKey(sk));
    expect(id.displayName).toBe('Ravi');
  });

  it('points people with a backup to the right option, and refuses nonsense', async () => {
    await expect(signInWithPrivateKey('ncryptsec1qqqqqq')).rejects.toThrow(/Restore from backup/);
    await expect(signInWithPrivateKey('not a key')).rejects.toThrow(/nsec1/);
    expect(await db.identities.count()).toBe(0);
  });
});
