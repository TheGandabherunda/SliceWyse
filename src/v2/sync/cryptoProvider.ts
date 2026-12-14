/**
 * Marmot's default crypto, but with the two curve operations done in JavaScript instead of
 * WebCrypto:
 * - Ed25519 signatures use @noble/curves;
 * - the X25519 key exchange (HPKE) uses @hpke/dhkem-x25519.
 *
 * Marmot uses WebCrypto's Ed25519 and X25519 whenever `crypto.subtle` exists, without checking
 * that the browser supports them. Android System WebView before 137 (and older Safari/Chrome)
 * don't, so creating or joining a group failed there ("generateKey: Algorithm: Unrecognized
 * name"). The results are the same either way: keys are stored as the same raw bytes and both
 * algorithms are deterministic, so groups made before this change keep working.
 * Hashing, HKDF and AES-GCM still use WebCrypto; every browser supports those.
 */
import { CipherSuite, HkdfSha256, Aes128Gcm, Aes256Gcm, type KemInterface } from '@hpke/core';
import { DhkemX25519HkdfSha256 } from '@hpke/dhkem-x25519';
import { ciphersuites, defaultCryptoProvider, type CryptoProvider } from '@internet-privacy/marmot-ts/mls';
import { ed25519 } from '@noble/curves/ed25519.js';

type Impl = Awaited<ReturnType<CryptoProvider['getCiphersuiteImpl']>>;
type Hpke = Impl['hpke'];

const suiteIds = (suffix: string) =>
  new Set<number>(
    Object.entries(ciphersuites)
      .filter(([name]) => name.includes(suffix))
      .map(([, id]) => id as number),
  );
const ED25519_SUITES = suiteIds('_Ed25519');
/** The X25519 suites with SHA-256 key derivation, which are the only ones Marmot uses. */
const X25519_SUITES = new Map<number, 'AES128' | 'AES256' | null>(
  Object.entries(ciphersuites)
    .filter(([name]) => name.includes('_DHKEMX25519_'))
    .map(([name, id]) => [id as number, name.includes('AES128GCM') ? 'AES128' : name.includes('AES256GCM') ? 'AES256' : null]),
);

/** WebCrypto stores an Ed25519 private key as 48-byte PKCS#8; the raw 32-byte seed is its tail. */
export function ed25519Seed(signKey: Uint8Array): Uint8Array {
  return signKey.length === 48 ? signKey.slice(16) : signKey;
}

const buf = (b: Uint8Array): ArrayBuffer => b.slice().buffer as ArrayBuffer;

const nobleSignature: Impl['signature'] = {
  async sign(signKey, message) {
    return ed25519.sign(message, ed25519Seed(signKey));
  },
  async verify(publicKey, message, signature) {
    return ed25519.verify(signature, message, publicKey);
  },
  async keygen() {
    const signKey = ed25519.utils.randomSecretKey();
    return { signKey, publicKey: ed25519.getPublicKey(signKey) };
  },
};

/**
 * The same HPKE Marmot builds, with the X25519 KEM swapped for the JavaScript one. Symmetric
 * encryption (encryptAead/decryptAead) is Marmot's own, unchanged.
 */
function jsX25519Hpke(base: Hpke, aes: 'AES128' | 'AES256'): Hpke {
  const cs = new CipherSuite({
    kem: new DhkemX25519HkdfSha256() as unknown as KemInterface,
    kdf: new HkdfSha256(),
    aead: aes === 'AES128' ? new Aes128Gcm() : new Aes256Gcm(),
  });
  const fail = (e: unknown) => new Error(`${e}`);
  return {
    ...base,
    async open(privateKey, kemOutput, ciphertext, info, aad) {
      try {
        const opts = { recipientKey: privateKey as CryptoKey, enc: buf(kemOutput), info: buf(info) };
        return new Uint8Array(await cs.open(opts, buf(ciphertext), aad ? buf(aad) : new ArrayBuffer(0)));
      } catch (e) {
        throw fail(e);
      }
    },
    async seal(publicKey, plaintext, info, aad) {
      const r = await cs.seal({ recipientPublicKey: publicKey as CryptoKey, info: buf(info) }, buf(plaintext), aad ? buf(aad) : new ArrayBuffer(0));
      return { ct: new Uint8Array(r.ct), enc: new Uint8Array(r.enc) };
    },
    async exportSecret(publicKey, exporterContext, length, info) {
      const ctx = await cs.createSenderContext({ recipientPublicKey: publicKey as CryptoKey, info: buf(info) });
      return { enc: new Uint8Array(ctx.enc), secret: new Uint8Array(await ctx.export(buf(exporterContext), length)) };
    },
    async importSecret(privateKey, exporterContext, kemOutput, length, info) {
      try {
        const ctx = await cs.createRecipientContext({ recipientKey: privateKey as CryptoKey, info: buf(info), enc: buf(kemOutput) });
        return new Uint8Array(await ctx.export(buf(exporterContext), length));
      } catch (e) {
        throw fail(e);
      }
    },
    async importPrivateKey(k) {
      try {
        return (await cs.kem.deserializePrivateKey(buf(k))) as never;
      } catch (e) {
        throw fail(e);
      }
    },
    async importPublicKey(k) {
      try {
        return (await cs.kem.deserializePublicKey(buf(k))) as never;
      } catch (e) {
        throw fail(e);
      }
    },
    async exportPublicKey(k) {
      return new Uint8Array(await cs.kem.serializePublicKey(k as CryptoKey));
    },
    async exportPrivateKey(k) {
      return new Uint8Array(await cs.kem.serializePrivateKey(k as CryptoKey));
    },
    async deriveKeyPair(ikm) {
      const kp = await cs.kem.deriveKeyPair(buf(ikm));
      return { privateKey: kp.privateKey as never, publicKey: kp.publicKey as never };
    },
    async generateKeyPair() {
      const kp = await cs.kem.generateKeyPair();
      return { privateKey: kp.privateKey as never, publicKey: kp.publicKey as never };
    },
  };
}

export const cryptoProvider: CryptoProvider = {
  async getCiphersuiteImpl(id) {
    const impl = await defaultCryptoProvider.getCiphersuiteImpl(id);
    const aes = X25519_SUITES.get(id);
    return {
      ...impl,
      ...(ED25519_SUITES.has(id) ? { signature: nobleSignature } : {}),
      ...(aes ? { hpke: jsX25519Hpke(impl.hpke, aes) } : {}),
    };
  },
};
