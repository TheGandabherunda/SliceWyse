/**
 * One signer shape for every kind of account, matching what Marmot expects
 * (getPublicKey, signEvent, nip44 encrypt/decrypt):
 * - a key kept on this device;
 * - a browser extension (NIP-07: nos2x, Alby, Keys.Band…);
 * - a remote signer app (NIP-46: Amber on Android, nsec.app, nsecBunker).
 */
import type { Event as NostrEvent, EventTemplate } from 'nostr-tools';
import { hexToBytes } from '@noble/hashes/utils.js';
import { LocalKeySigner } from './LocalKeySigner';
import { UserError } from '../userError';

export interface AccountSigner {
  getPublicKey(): string | Promise<string>;
  signEvent(draft: EventTemplate): NostrEvent | Promise<NostrEvent>;
  nip44: {
    encrypt(peer: string, plaintext: string): string | Promise<string>;
    decrypt(peer: string, ciphertext: string): string | Promise<string>;
  };
}

/** What a NIP-07 browser extension exposes on window.nostr. */
export interface Nip07 {
  getPublicKey(): Promise<string>;
  signEvent(draft: EventTemplate & { pubkey?: string }): Promise<NostrEvent>;
  nip44?: {
    encrypt(peer: string, plaintext: string): Promise<string>;
    decrypt(peer: string, ciphertext: string): Promise<string>;
  };
}

export function localSigner(secretKeyHex: string): AccountSigner {
  return new LocalKeySigner(hexToBytes(secretKeyHex));
}

export class MissingEncryptionError extends UserError {
  constructor() {
    super('Your browser extension can’t encrypt messages (NIP-44), which encrypted groups need. Update it, or sign in another way.');
  }
}

/** Signs through a browser extension. Encrypted groups need its NIP-44 support. */
export function extensionSigner(nostr: Nip07): AccountSigner {
  const enc = nostr.nip44;
  return {
    getPublicKey: () => nostr.getPublicKey(),
    signEvent: (draft) => nostr.signEvent(draft),
    nip44: {
      encrypt: (peer, plaintext) => {
        if (!enc) throw new MissingEncryptionError();
        return enc.encrypt(peer, plaintext);
      },
      decrypt: (peer, ciphertext) => {
        if (!enc) throw new MissingEncryptionError();
        return enc.decrypt(peer, ciphertext);
      },
    },
  };
}

/** What we need from nostr-tools' BunkerSigner (NIP-46), so it can be swapped in tests. */
export interface RemoteSignerConnection {
  getPublicKey(): Promise<string>;
  signEvent(draft: EventTemplate): Promise<NostrEvent>;
  nip44Encrypt(peer: string, plaintext: string): Promise<string>;
  nip44Decrypt(peer: string, ciphertext: string): Promise<string>;
}

/** Signs through a remote signer app. Each request may need approving in that app. */
export function remoteSigner(conn: RemoteSignerConnection): AccountSigner {
  return {
    getPublicKey: () => conn.getPublicKey(),
    signEvent: (draft) => conn.signEvent(draft),
    nip44: {
      encrypt: (peer, plaintext) => conn.nip44Encrypt(peer, plaintext),
      decrypt: (peer, ciphertext) => conn.nip44Decrypt(peer, ciphertext),
    },
  };
}
