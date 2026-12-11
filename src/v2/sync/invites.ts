/**
 * Invite links.
 *
 * A link carries a random secret in the URL fragment (never sent to any server). From it,
 * both sides derive:
 * - `hash`: a public id. Join requests are tagged with it so group members can find them.
 * - `key`: encrypts the join request, so only group members (who learned the key inside
 *   the encrypted group) can read who is asking to join.
 * The link also shows the group name and who invited you, so the join screen can say
 * what you are joining before anything else happens.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, randomBytes, utf8ToBytes } from '@noble/hashes/utils.js';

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

/** Secure relays only, plus a relay running on this computer (for development and self-hosting). */
function isAllowedRelay(url: string): boolean {
  return /^wss:\/\/[^\s]+$/.test(url) || /^ws:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?\/?$/.test(url);
}

export type ParsedInvite = { ok: true; invite: InviteLinkData } | { ok: false; problem: string };

/** Reads an invite from a full link or just its fragment. Never throws. */
export function parseInvite(linkOrFragment: string, now: number = Date.now()): ParsedInvite {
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
    invite: {
      secret: raw.s as string,
      groupName: raw.n as string,
      invitedBy: raw.b as string,
      relays: raw.r as string[],
      expiresAt: raw.e as number,
    },
  };
}
