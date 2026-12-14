/**
 * Groups must work on browsers without WebCrypto Ed25519/X25519 (Android System WebView before
 * 137), and give the same results as Marmot's default crypto where those exist.
 */
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ciphersuites, defaultCryptoProvider } from '@internet-privacy/marmot-ts/mls';
import { cryptoProvider, ed25519Seed } from '../../src/v2/sync/cryptoProvider';
import { FakeRelay } from '../helpers/marmotHarness';
import { makeDevice } from '../helpers/syncDevice';
import { parseInvite } from '../../src/v2/sync/invites';

const SUITE = ciphersuites.MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519;
const enc = (s: string) => new TextEncoder().encode(s);

/** Makes WebCrypto behave like Android WebView 124: no Ed25519, no X25519. */
function withoutCurveWebCrypto() {
  const s = crypto.subtle;
  const named = (alg: unknown) => (typeof alg === 'string' ? alg : (alg as { name?: string } | null)?.name ?? '');
  const isCurve = (alg: unknown) => /^(Ed25519|X25519)$/i.test(named(alg));
  const reject = () => Promise.reject(new DOMException("Failed to execute on 'SubtleCrypto': Algorithm: Unrecognized name", 'NotSupportedError'));
  for (const m of ['generateKey', 'importKey', 'sign', 'verify', 'deriveBits', 'deriveKey'] as const) {
    const real = (s[m] as (...a: unknown[]) => unknown).bind(s);
    vi.spyOn(s, m).mockImplementation(((...args: unknown[]) => {
      const alg = m === 'importKey' ? args[2] : args[0];
      return isCurve(alg) ? reject() : real(...args);
    }) as never);
  }
}

describe('crypto provider', () => {
  afterEach(() => vi.restoreAllMocks());

  it('creates a group, invites, joins and shares an expense without WebCrypto Ed25519/X25519', async () => {
    withoutCurveWebCrypto();
    // The default crypto really does fail here, as it did on the phone.
    const plain = await defaultCryptoProvider.getCiphersuiteImpl(SUITE);
    await expect(plain.signature.keygen()).rejects.toThrow(/Unrecognized name/);
    await expect(plain.hpke.generateKeyPair()).rejects.toThrow();

    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice');
    const bob = makeDevice(relay, 'Bob');
    const groupId = await alice.sync.createGroup('Trip', 'INR');
    const { link } = await alice.sync.createInvite(groupId, 'https://slicewyse.app/');
    const parsed = parseInvite(link);
    if (!parsed.ok) throw new Error(parsed.problem);
    await bob.sync.requestJoin(parsed.invite);
    for (let r = 0; r < 3; r++) for (const d of [alice, bob]) await d.sync.tick();

    await alice.sync.send(groupId, 'EXPENSE_CREATED', {
      id: 'exp-1', groupId, title: 'Taxi', amountCents: 1000, currency: 'INR',
      paidBy: [{ pubkey: alice.sync.pubkey, amountCents: 1000 }],
      splits: [{ pubkey: alice.sync.pubkey, amountCents: 500 }, { pubkey: bob.sync.pubkey, amountCents: 500 }],
      splitType: 'EQUAL', date: Date.now(), createdBy: alice.sync.pubkey, parentEventIds: [],
    });
    for (let r = 0; r < 2; r++) for (const d of [alice, bob]) await d.sync.tick();
    expect(bob.records.expenseTitles(groupId)).toEqual(['Taxi']);
  });

  it('signs exactly like WebCrypto and keeps using keys WebCrypto made', async () => {
    const web = (await defaultCryptoProvider.getCiphersuiteImpl(SUITE)).signature;
    const ours = (await cryptoProvider.getCiphersuiteImpl(SUITE)).signature;
    const { signKey, publicKey } = await web.keygen();
    expect(ed25519Seed(signKey)).toHaveLength(32);
    const sig = await ours.sign(signKey, enc('hello'));
    expect(sig).toEqual(await web.sign(signKey, enc('hello')));
    expect(await web.verify(publicKey, enc('hello'), sig)).toBe(true);
    expect(await ours.verify(publicKey, enc('other'), sig)).toBe(false);
  });

  it('derives the same X25519 keys as WebCrypto and opens what it sealed', async () => {
    const web = (await defaultCryptoProvider.getCiphersuiteImpl(SUITE)).hpke;
    const ours = (await cryptoProvider.getCiphersuiteImpl(SUITE)).hpke;
    const ikm = new Uint8Array(32).map((_, i) => i + 1);
    const a = await web.deriveKeyPair(ikm);
    const b = await ours.deriveKeyPair(ikm);
    expect(await ours.exportPublicKey(b.publicKey)).toEqual(await web.exportPublicKey(a.publicKey));
    expect(await ours.exportPrivateKey(b.privateKey)).toEqual(await web.exportPrivateKey(a.privateKey));

    // A key saved by the WebCrypto version opens a message sealed by ours, and back again.
    const savedPriv = await web.exportPrivateKey(a.privateKey);
    const savedPub = await web.exportPublicKey(a.publicKey);
    const sealed = await ours.seal(await ours.importPublicKey(savedPub), enc('secret'), enc('info'));
    expect(await web.open(a.privateKey, sealed.enc, sealed.ct, enc('info'))).toEqual(enc('secret'));
    const back = await web.seal(a.publicKey, enc('reply'), enc('info'));
    expect(await ours.open(await ours.importPrivateKey(savedPriv), back.enc, back.ct, enc('info'))).toEqual(enc('reply'));
  });
});
