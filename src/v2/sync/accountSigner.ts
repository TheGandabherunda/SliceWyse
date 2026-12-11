/**
 * Picks the signer for the signed-in account. Kept apart from signers.ts so that file has
 * no browser or network dependencies and can be tested on its own.
 */
import { BunkerSigner } from 'nostr-tools/nip46';
import { hexToBytes } from '@noble/hashes/utils.js';
import type { IdentityRecord } from '../../infrastructure/db/SliceWyseDatabase';
import { extensionSigner, localSigner, remoteSigner, type AccountSigner, type Nip07 } from './signers';

/** The browser extension, if one is installed (another part of the app also declares window.nostr). */
function browserExtension(): Nip07 | null {
  if (typeof window === 'undefined') return null;
  return ((window as unknown as { nostr?: Nip07 }).nostr ?? null);
}

let remote: { key: string; signer: AccountSigner } | null = null;

/** The signer for this account, or null if it can't sign right now (e.g. extension not installed). */
export function signerFor(identity: IdentityRecord): AccountSigner | null {
  if (identity.secretKey) return localSigner(identity.secretKey);

  if (identity.remoteSigner) {
    const key = `${identity.pubkey}:${identity.remoteSigner.bunkerPubkey}`;
    if (remote?.key !== key) {
      const conn = BunkerSigner.fromBunker(
        hexToBytes(identity.remoteSigner.clientSecretKey),
        { pubkey: identity.remoteSigner.bunkerPubkey, relays: identity.remoteSigner.relays, secret: null },
        { timeout: 60_000 },
      );
      remote = { key, signer: remoteSigner(conn) };
    }
    return remote.signer;
  }

  const ext = identity.isExtension ? browserExtension() : null;
  return ext ? extensionSigner(ext) : null;
}
