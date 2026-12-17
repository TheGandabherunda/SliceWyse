/**
 * Ways into SliceWyse besides creating a new account:
 * - restore from a backup (password-protected, made on the You screen);
 * - a remote signer app (NIP-46: Amber, nsec.app, nsecBunker) via its bunker:// link;
 * - a browser extension (NIP-07), which must support encryption for encrypted groups;
 * - pasting a private key (nsec), for people who already use Nostr.
 *
 * Each stores the account the same way the rest of the app expects (db.identities, one current).
 */
import { BunkerSigner, parseBunkerInput, type BunkerPointer } from 'nostr-tools/nip46';
import { generateSecretKey } from 'nostr-tools';
import { bytesToHex } from '@noble/hashes/utils.js';
import { db, type IdentityRecord } from '../infrastructure/db/SliceWyseDatabase';
import { identityService } from '../infrastructure/identity/IdentityService';
import { checkDisplayName, restoreBackup } from './profile';
import { MissingEncryptionError, type Nip07, type RemoteSignerConnection } from './sync/signers';
import { UserError } from './userError';
import { AvatarSchema, type Avatar } from '../domain/value-objects/Avatar';

/** A name for the account: what they typed, or a neutral placeholder they can change on You. */
function nameOrDefault(input: string | undefined, fallback: string): string {
  const c = checkDisplayName(input ?? '');
  return c.ok ? c.value : fallback;
}

async function makeCurrent(identity: IdentityRecord): Promise<IdentityRecord> {
  await db.transaction('rw', db.identities, async () => {
    await db.identities.where({ isCurrent: 1 }).modify({ isCurrent: 0 });
    await db.identities.put(identity);
  });
  return identity;
}

/** Restores an account from its backup text and password. Throws a plain-language error. */
export async function restoreFromBackup(backup: string, password: string, displayName?: string): Promise<IdentityRecord> {
  const r = restoreBackup(backup, password);
  if (!r.ok) throw new UserError(r.problem);
  const existing = await db.identities.get(r.pubkey);
  return makeCurrent({
    pubkey: r.pubkey,
    secretKey: r.secretKeyHex,
    displayName: nameOrDefault(displayName, existing?.displayName ?? 'Me'),
    isExtension: false,
    isCurrent: 1,
    createdAt: existing?.createdAt ?? Date.now(),
  });
}

export interface RemoteSignerDeps {
  /** Turns a bunker:// link or name@domain into connection details. */
  parse(input: string): Promise<BunkerPointer | null>;
  /** Opens and authorises the connection; resolves once the app has approved it. */
  connect(clientSecretKey: Uint8Array, pointer: BunkerPointer, onAuth: (url: string) => void): Promise<RemoteSignerConnection>;
}

const realRemoteDeps: RemoteSignerDeps = {
  parse: (input) => parseBunkerInput(input.trim()),
  async connect(clientSecretKey, pointer, onAuth) {
    const signer = BunkerSigner.fromBunker(clientSecretKey, pointer, { onauth: onAuth, timeout: 120_000 });
    await signer.connect();
    return signer;
  },
};

/**
 * Connects a remote signer app. The account key stays in that app; this device keeps the
 * connection details and its own throwaway key for talking to it. `onAuth` is called if the
 * app wants you to approve the connection in a web page.
 */
export async function connectRemoteSigner(
  input: string,
  opts: { displayName?: string; onAuth?: (url: string) => void; deps?: RemoteSignerDeps } = {},
): Promise<IdentityRecord> {
  const deps = opts.deps ?? realRemoteDeps;
  const pointer = await deps.parse(input);
  if (!pointer || !pointer.relays.length) {
    throw new UserError('That isn’t a signer link. In your signer app, look for “bunker://” or “connect a website”, and copy the link it gives you.');
  }
  const clientSecretKey = generateSecretKey();
  let conn: RemoteSignerConnection;
  try {
    conn = await deps.connect(clientSecretKey, pointer, opts.onAuth ?? (() => {}));
  } catch {
    throw new UserError('Your signer app didn’t answer. Open it, approve SliceWyse, and try again.');
  }
  const pubkey = await conn.getPublicKey();
  if (!/^[0-9a-f]{64}$/.test(pubkey)) throw new UserError('Your signer app sent back something unexpected. Try again.');
  const existing = await db.identities.get(pubkey);
  return makeCurrent({
    pubkey,
    displayName: nameOrDefault(opts.displayName, existing?.displayName ?? 'Me'),
    isExtension: false,
    remoteSigner: { bunkerPubkey: pointer.pubkey, relays: pointer.relays, clientSecretKey: bytesToHex(clientSecretKey) },
    isCurrent: 1,
    createdAt: existing?.createdAt ?? Date.now(),
  });
}

/** The browser extension, if one is installed. */
export function detectExtension(): Nip07 | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { nostr?: Nip07 }).nostr ?? null;
}

/** Signs in with a browser extension. Refuses extensions that can't encrypt (needed for groups). */
export async function signInWithExtension(displayName?: string): Promise<IdentityRecord> {
  const ext = detectExtension();
  if (!ext) throw new UserError('No Nostr browser extension found. Install one (nos2x, Alby or Keys.Band) or sign in another way.');
  if (!ext.nip44) throw new MissingEncryptionError();
  const name = checkDisplayName(displayName ?? '');
  return identityService.connectExtension(name.ok ? name.value : '');
}

/** Signs in with a pasted private key (nsec1… or 64-character hex). */
export async function signInWithPrivateKey(key: string, displayName?: string): Promise<IdentityRecord> {
  const trimmed = key.trim();
  if (trimmed.startsWith('ncryptsec1')) {
    throw new UserError('That’s a backup, not a private key. Use “Restore from backup” instead.');
  }
  const name = checkDisplayName(displayName ?? '');
  try {
    return await identityService.importSecretKey(trimmed, name.ok ? name.value : 'Me');
  } catch {
    throw new UserError('That isn’t a valid private key. It starts with nsec1, or is 64 letters and numbers.');
  }
}

/** Creates a brand-new account on this device, with the avatar picked on the name screen (or initials). */
export async function createAccount(displayName: string, avatar: Avatar | null = null): Promise<IdentityRecord> {
  const name = checkDisplayName(displayName);
  if (!name.ok) throw new UserError(name.problem);
  const checked = avatar === null ? null : AvatarSchema.safeParse(avatar);
  return identityService.generateIdentity(name.value, checked?.success ? checked.data : null);
}
