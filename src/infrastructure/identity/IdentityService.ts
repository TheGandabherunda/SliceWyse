import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { bytesToHex, hexToBytes } from 'nostr-tools/utils';
import * as nip19 from 'nostr-tools/nip19';
import { SimplePool } from 'nostr-tools/pool';
import { db, type IdentityRecord } from '../db/SliceWyseDatabase';
import type { Avatar } from '../../domain/value-objects/Avatar';

/** Relays that serve most people's Nostr profiles (kind 0), used to fill in a name on sign-in. */
const PROFILE_RELAYS = ['wss://purplepag.es', 'wss://relay.primal.net', 'wss://nos.lol'];

export interface NostrWindowExtension {
  getPublicKey(): Promise<string>;
  signEvent(event: Record<string, unknown>): Promise<Record<string, unknown>>;
  nip44?: {
    encrypt(pubkey: string, plaintext: string): Promise<string>;
    decrypt(pubkey: string, ciphertext: string): Promise<string>;
  };
}

declare global {
  interface Window {
    nostr?: NostrWindowExtension;
  }
}

/** The signed-in account on this device: creating it, importing it, and its display name. */
export class IdentityService {
  /** Creates a new Nostr key on this device and makes it the signed-in account. */
  async generateIdentity(displayName: string, avatar: Avatar | null = null): Promise<IdentityRecord> {
    if (!displayName || displayName.trim().length === 0) {
      throw new Error('Display name is required');
    }

    const secretKeyBytes = generateSecretKey();
    const identity: IdentityRecord = {
      pubkey: getPublicKey(secretKeyBytes),
      secretKey: bytesToHex(secretKeyBytes),
      displayName: displayName.trim(),
      avatar,
      isExtension: false,
      isCurrent: 1,
      createdAt: Date.now(),
    };

    await db.identities.where({ isCurrent: 1 }).modify({ isCurrent: 0 });
    await db.identities.put(identity);
    return identity;
  }

  /** Signs in with an existing key (nsec1… or 64-character hex). */
  async importSecretKey(nsecOrHex: string, displayNameInput: string = ''): Promise<IdentityRecord> {
    const trimmed = nsecOrHex.trim();
    let secretKeyHex: string;

    if (trimmed.startsWith('nsec1')) {
      const decoded = nip19.decode(trimmed);
      if (decoded.type !== 'nsec') throw new Error('Invalid nsec string');
      secretKeyHex = bytesToHex(decoded.data as Uint8Array);
    } else if (/^[0-9a-f]{64}$/i.test(trimmed)) {
      secretKeyHex = trimmed.toLowerCase();
    } else {
      throw new Error('Invalid secret key format. Must be an nsec1... string or 64-character hex.');
    }

    const pubkeyHex = getPublicKey(hexToBytes(secretKeyHex));
    const identity: IdentityRecord = {
      pubkey: pubkeyHex,
      secretKey: secretKeyHex,
      displayName: await this.nameFor(pubkeyHex, displayNameInput),
      isExtension: false,
      isCurrent: 1,
      createdAt: Date.now(),
    };

    await db.identities.where({ isCurrent: 1 }).modify({ isCurrent: 0 });
    await db.identities.put(identity);
    return identity;
  }

  /** Signs in with a NIP-07 browser extension (e.g. Alby, nos2x); the key stays in the extension. */
  async connectExtension(displayNameInput: string = ''): Promise<IdentityRecord> {
    if (typeof window === 'undefined' || !window.nostr) {
      throw new Error('NIP-07 extension not detected in browser');
    }

    const pubkeyHex = (await window.nostr.getPublicKey())?.trim().toLowerCase();
    if (!pubkeyHex || !/^[0-9a-f]{64}$/.test(pubkeyHex)) {
      throw new Error('Invalid public key returned by extension');
    }

    const identity: IdentityRecord = {
      pubkey: pubkeyHex,
      displayName: await this.nameFor(pubkeyHex, displayNameInput),
      isExtension: true,
      isCurrent: 1,
      createdAt: Date.now(),
    };

    await db.identities.where({ isCurrent: 1 }).modify({ isCurrent: 0 });
    await db.identities.put(identity);
    return identity;
  }

  /** The name given, or the person's Nostr profile name, or a short form of their npub. */
  private async nameFor(pubkeyHex: string, given: string): Promise<string> {
    const name = given.trim() || (await this.hydrateProfile(pubkeyHex, 2500));
    return name || `${nip19.npubEncode(pubkeyHex).slice(0, 10)}...`;
  }

  /** Looks up the display name in the person's Nostr profile (kind 0). Null if none is found in time. */
  async hydrateProfile(pubkeyHex: string, timeoutMs: number = 3000): Promise<string | null> {
    const pool = new SimplePool();
    try {
      const event = await pool.get(PROFILE_RELAYS, { kinds: [0], authors: [pubkeyHex] }, { maxWait: timeoutMs });
      if (!event) return null;
      const profile = JSON.parse(event.content) as Record<string, unknown>;
      const name = [profile.display_name, profile.name, profile.username, profile.displayName].find(
        (v): v is string => typeof v === 'string' && v.trim().length > 0,
      );
      return name ? name.trim() : null;
    } catch {
      return null;
    } finally {
      pool.close(PROFILE_RELAYS);
    }
  }

  async getCurrentIdentity(): Promise<IdentityRecord | undefined> {
    return await db.identities.where({ isCurrent: 1 }).first();
  }

  /** Changes the signed-in person's name here and in every group on this device. */
  async updateDisplayName(newName: string): Promise<void> {
    const trimmed = newName.trim();
    if (!trimmed) throw new Error('Display name cannot be empty');

    const current = await this.getCurrentIdentity();
    if (!current) return;

    await db.identities.update(current.pubkey, { displayName: trimmed });
    await db.members.filter((m) => m.pubkey.toLowerCase() === current.pubkey.toLowerCase()).modify({ displayName: trimmed });
  }
}

export const identityService = new IdentityService();
