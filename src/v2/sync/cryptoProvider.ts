/**
 * Marmot's default crypto, except Ed25519 signatures always use @noble/curves.
 *
 * Marmot signs with WebCrypto's Ed25519 whenever `crypto.subtle` exists, without checking that
 * the browser supports Ed25519. Android System WebView before 137 (and older Safari/Chrome)
 * don't, so creating or joining a group failed there with a bare DOMException. The keys and
 * signatures are the same either way: Ed25519 is deterministic and both store a 32-byte public key.
 */
import { ciphersuites, defaultCryptoProvider, type CryptoProvider } from '@internet-privacy/marmot-ts/mls';
import { ed25519 } from '@noble/curves/ed25519.js';

const ED25519_SUITES = new Set<number>(
  Object.entries(ciphersuites)
    .filter(([name]) => name.endsWith('_Ed25519'))
    .map(([, id]) => id as number),
);

/** WebCrypto stores the private key as 48-byte PKCS#8; the raw 32-byte seed is its tail. */
export function ed25519Seed(signKey: Uint8Array): Uint8Array {
  return signKey.length === 48 ? signKey.slice(16) : signKey;
}

export const cryptoProvider: CryptoProvider = {
  async getCiphersuiteImpl(id) {
    const impl = await defaultCryptoProvider.getCiphersuiteImpl(id);
    if (!ED25519_SUITES.has(id)) return impl;
    return {
      ...impl,
      signature: {
        async sign(signKey: Uint8Array, message: Uint8Array) {
          return ed25519.sign(message, ed25519Seed(signKey));
        },
        async verify(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array) {
          return ed25519.verify(signature, message, publicKey);
        },
        async keygen() {
          const signKey = ed25519.utils.randomSecretKey();
          return { signKey, publicKey: ed25519.getPublicKey(signKey) };
        },
      },
    };
  },
};
