import { afterEach, describe, expect, it, vi } from 'vitest';
import { ciphersuites, defaultCryptoProvider } from '@internet-privacy/marmot-ts/mls';
import { cryptoProvider, ed25519Seed } from '../../src/v2/sync/cryptoProvider';

const SUITE = ciphersuites.MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519;
const msg = new TextEncoder().encode('hello');

describe('crypto provider', () => {
  afterEach(() => vi.restoreAllMocks());

  it('signs and verifies when the browser has no WebCrypto Ed25519 (old Android WebView)', async () => {
    const unsupported = () => Promise.reject(new DOMException('Algorithm: Unrecognized name', 'NotSupportedError'));
    vi.spyOn(crypto.subtle, 'generateKey').mockImplementation(unsupported as never);
    vi.spyOn(crypto.subtle, 'importKey').mockImplementation(unsupported as never);

    const { signature } = await cryptoProvider.getCiphersuiteImpl(SUITE);
    const { signKey, publicKey } = await signature.keygen();
    const sig = await signature.sign(signKey, msg);
    expect(await signature.verify(publicKey, msg, sig)).toBe(true);
    expect(await signature.verify(publicKey, new TextEncoder().encode('other'), sig)).toBe(false);
  });

  it('keeps using keys made by the WebCrypto version, with identical signatures', async () => {
    const web = (await defaultCryptoProvider.getCiphersuiteImpl(SUITE)).signature;
    const ours = (await cryptoProvider.getCiphersuiteImpl(SUITE)).signature;
    const { signKey, publicKey } = await web.keygen();
    expect(ed25519Seed(signKey)).toHaveLength(32);

    const sig = await ours.sign(signKey, msg);
    expect(sig).toEqual(await web.sign(signKey, msg));
    expect(await web.verify(publicKey, msg, sig)).toBe(true);
    expect(await ours.verify(publicKey, msg, await web.sign(signKey, msg))).toBe(true);
  });
});
