/**
 * Invite links.
 *
 * A link carries a random secret in the URL fragment (never sent to any server). From it,
 * both sides derive:
 * - `hash`: a public id. Join requests are tagged with it so group members can find them.
 * - `key`: encrypts the join request, so only group members (who learned the key inside
 *   the encrypted group) can read who is asking to join.
 *
 * Short links (`#/j/1…`, about 70 characters) hold only a 16-byte secret. The group name, who
 * invited you, the group's relays and the expiry are published on the relays (kind 30520),
 * encrypted with a key made from the secret and signed by a one-time key also made from it,
 * so they can't be tied to the inviter's account. Old long links (`#/join/…`) carry those
 * details in the link itself and still work.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, randomBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { finalizeEvent, getPublicKey, nip44, verifyEvent, type Event as NostrEvent } from 'nostr-tools';
import { z } from 'zod';
import { normalizeRelayUrl } from './relays';

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface InviteLinkData {
  /** 32-byte secret, hex. */
  secret: string;
  groupName: string;
  invitedBy: string;
  /** Relays the group uses; the join request is published there. */
  relays: string[];
  expiresAt: number;
}

export interface InviteKeys {
  hash: string;
  keyHex: string;
}

function derive(label: string, secretHex: string): string {
  const label8 = utf8ToBytes(label);
  const secret = hexToBytes(secretHex);
  const buf = new Uint8Array(label8.length + secret.length);
  buf.set(label8);
  buf.set(secret, label8.length);
  return bytesToHex(sha256(buf));
}

export function inviteKeys(secretHex: string): InviteKeys {
  return { hash: derive('slicewyse-invite-id:', secretHex), keyHex: derive('slicewyse-invite-key:', secretHex) };
}

export function newInviteSecret(): string {
  return bytesToHex(randomBytes(32));
}

function toBase64Url(text: string): string {
  const bytes = utf8ToBytes(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): string {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** `#/join/<payload>` — append to the app's address. */
export function inviteFragment(data: InviteLinkData): string {
  const compact = { s: data.secret, n: data.groupName, b: data.invitedBy, r: data.relays, e: data.expiresAt };
  return `#/join/${toBase64Url(JSON.stringify(compact))}`;
}

/** Secure relays only (validated via normalizeRelayUrl), plus localhost in dev/tests. */
function isAllowedRelay(url: string): boolean {
  if (normalizeRelayUrl(url).ok && /^wss:\/\//i.test(url)) return true;
  const allowLocal = typeof import.meta !== 'undefined' && (import.meta.env?.DEV || import.meta.env?.MODE === 'test');
  return allowLocal && /^ws:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?\/?$/.test(url);
}

/**
 * What a link holds. A long link has everything; a short one only the secret, and the rest is
 * looked up on the relays (MarmotSync.lookUpInvite).
 */
export type ParsedInvite =
  | { ok: true; kind: 'full'; invite: InviteLinkData }
  | { ok: true; kind: 'short'; secret: string }
  | { ok: false; problem: string };

/** Reads an invite from a full link or just its fragment. Never throws. */
export function parseInvite(linkOrFragment: string, now: number = Date.now()): ParsedInvite {
  const short = /#\/j\/([A-Za-z0-9_-]*)/.exec(linkOrFragment);
  if (short) {
    const body = short[1]!;
    // First character: which version of the standard relay list to look on. Only 1 exists.
    if (body[0] !== SHORT_LINK_VERSION || body.length !== 23) {
      return { ok: false, problem: 'This invite link is damaged. Ask for a new one.' };
    }
    const bytes = fromBase64UrlBytes(body.slice(1));
    if (!bytes || bytes.length !== SHORT_SECRET_BYTES) return { ok: false, problem: 'This invite link is damaged. Ask for a new one.' };
    return { ok: true, kind: 'short', secret: bytesToHex(bytes) };
  }
  const m = /#\/join\/([A-Za-z0-9_-]+)/.exec(linkOrFragment);
  if (!m) return { ok: false, problem: 'This isn’t a SliceWyse invite link' };
  let raw: { s?: unknown; n?: unknown; b?: unknown; r?: unknown; e?: unknown };
  try {
    raw = JSON.parse(fromBase64Url(m[1]!));
  } catch {
    return { ok: false, problem: 'This invite link is damaged. Ask for a new one.' };
  }
  const ok =
    typeof raw.s === 'string' && /^[0-9a-f]{64}$/.test(raw.s) &&
    typeof raw.n === 'string' && raw.n.length > 0 && raw.n.length <= 120 &&
    typeof raw.b === 'string' && raw.b.length <= 80 &&
    Array.isArray(raw.r) && raw.r.length > 0 && raw.r.length <= 8 &&
    raw.r.every((u) => typeof u === 'string' && isAllowedRelay(u)) &&
    typeof raw.e === 'number';
  if (!ok) return { ok: false, problem: 'This invite link is damaged. Ask for a new one.' };
  if ((raw.e as number) < now) return { ok: false, problem: 'This invite has expired. Ask for a new one.' };
  return {
    ok: true,
    kind: 'full',
    invite: {
      secret: raw.s as string,
      groupName: raw.n as string,
      invitedBy: raw.b as string,
      relays: raw.r as string[],
      expiresAt: raw.e as number,
    },
  };
}

// ---------------------------------------------------------------- short links

/** Event kind for a short link's details (addressable, so re-sending replaces it). */
export const INVITE_DETAILS_KIND = 30520;
/** The only version of the short link so far: look on the standard relays. */
const SHORT_LINK_VERSION = '1';
/** 16 bytes (128 bits): far beyond guessing, and 22 characters in a link. */
const SHORT_SECRET_BYTES = 16;

export function newShortSecret(): string {
  return bytesToHex(randomBytes(SHORT_SECRET_BYTES));
}

/** `#/j/1<22 characters>` — append to the app's address. */
export function shortInviteFragment(secretHex: string): string {
  return `#/j/${SHORT_LINK_VERSION}${toBase64UrlBytes(hexToBytes(secretHex))}`;
}

export interface ShortInviteKeys extends InviteKeys {
  /** Public id of the details event (its `d` tag). Not the join-request id. */
  lookup: string;
  /** Encrypts the details. */
  detailsKeyHex: string;
  /** One-time key that signs the details, so they aren't tied to the inviter's account. */
  signerHex: string;
}

export function shortInviteKeys(secretHex: string): ShortInviteKeys {
  return {
    ...inviteKeys(secretHex),
    lookup: derive('slicewyse-invite-lookup:', secretHex),
    detailsKeyHex: derive('slicewyse-invite-details:', secretHex),
    signerHex: derive('slicewyse-invite-signer:', secretHex),
  };
}

export interface InviteDetails {
  groupName: string;
  invitedBy: string;
  relays: string[];
  expiresAt: number;
}

const InviteDetailsSchema = z.object({
  groupName: z.string().min(1).max(120),
  invitedBy: z.string().max(80),
  relays: z.array(z.string().refine(isAllowedRelay)).min(1).max(10),
  expiresAt: z.number(),
});

/** The signed, encrypted event that carries a short link's details. */
export function encodeInviteDetails(secretHex: string, details: InviteDetails, createdAtSec: number): NostrEvent {
  const k = shortInviteKeys(secretHex);
  const content = nip44.v2.encrypt(JSON.stringify(InviteDetailsSchema.parse(details)), hexToBytes(k.detailsKeyHex));
  return finalizeEvent(
    {
      kind: INVITE_DETAILS_KIND,
      created_at: createdAtSec,
      tags: [
        ['d', k.lookup],
        ['expiration', String(Math.floor(details.expiresAt / 1000))],
      ],
      content,
    },
    hexToBytes(k.signerHex),
  );
}

export type DecodedDetails = { ok: true; details: InviteDetails } | { ok: false };

/** Reads a details event, checking it was signed with this link's one-time key. Never throws. */
export function decodeInviteDetails(secretHex: string, event: NostrEvent): DecodedDetails {
  try {
    const k = shortInviteKeys(secretHex);
    if (event.kind !== INVITE_DETAILS_KIND) return { ok: false };
    if (event.pubkey !== getPublicKey(hexToBytes(k.signerHex))) return { ok: false };
    if (!event.tags.some((t) => t[0] === 'd' && t[1] === k.lookup)) return { ok: false };
    if (!verifyEvent(event)) return { ok: false };
    const parsed = InviteDetailsSchema.safeParse(JSON.parse(nip44.v2.decrypt(event.content, hexToBytes(k.detailsKeyHex))));
    return parsed.success ? { ok: true, details: parsed.data } : { ok: false };
  } catch {
    return { ok: false };
  }
}

function toBase64UrlBytes(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64UrlBytes(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
  try {
    const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}
