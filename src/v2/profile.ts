/**
 * Rules for the You screen: names, payment details, and the account backup.
 *
 * The backup is the account key encrypted with a password the person chooses (NIP-49,
 * "ncryptsec"). It is useless without the password, so it can be saved anywhere: notes,
 * a password manager, an email to yourself.
 */
import { decrypt as decryptKey, encrypt as encryptKey } from 'nostr-tools/nip49';
import { getPublicKey } from 'nostr-tools';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { isValidUpiId } from './ui/settleUp';

export const NAME_MAX = 40;
export const PASSWORD_MIN = 8;

export type Check = { ok: true; value: string } | { ok: false; problem: string };

export function checkDisplayName(input: string): Check {
  const value = input.trim().replace(/\s+/g, ' ');
  if (!value) return { ok: false, problem: 'Enter your name' };
  if (value.length > NAME_MAX) return { ok: false, problem: `Keep it under ${NAME_MAX} characters` };
  return { ok: true, value };
}

/** Empty is fine (means "not shared"). */
export function checkUpiId(input: string): Check {
  const value = input.trim().toLowerCase();
  if (!value) return { ok: true, value: '' };
  if (!isValidUpiId(value)) return { ok: false, problem: 'That doesn’t look like a UPI ID. It looks like name@bank, for example asha@okhdfc' };
  return { ok: true, value };
}

/** Empty is fine. Only https links, so tapping one can never run code or open something unexpected. */
export function checkPaymentLink(input: string): Check {
  const value = input.trim();
  if (!value) return { ok: true, value: '' };
  let url: URL;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    return { ok: false, problem: 'That isn’t a web address' };
  }
  if (url.protocol !== 'https:') return { ok: false, problem: 'Use a link that starts with https://' };
  if (!url.hostname.includes('.')) return { ok: false, problem: 'That isn’t a web address' };
  return { ok: true, value: url.toString() };
}

export function checkBackupPassword(password: string, confirm: string): { ok: true } | { ok: false; problem: string } {
  if (password.length < PASSWORD_MIN) return { ok: false, problem: `Use at least ${PASSWORD_MIN} characters` };
  if (/^(.)\1+$/.test(password) || /^(1234|password|qwerty)/i.test(password)) {
    return { ok: false, problem: 'That password is too easy to guess' };
  }
  if (password !== confirm) return { ok: false, problem: 'The two passwords don’t match' };
  return { ok: true };
}

/**
 * Encrypts the account key with a password. `strength` is the scrypt cost (2^n); the default
 * takes about a second on a phone, which makes guessing passwords slow.
 */
export function makeBackup(secretKeyHex: string, password: string, strength = 16): string {
  return encryptKey(hexToBytes(secretKeyHex), password, strength);
}

export type RestoreResult = { ok: true; secretKeyHex: string; pubkey: string } | { ok: false; problem: string };

/** Opens a backup with its password. Never throws. */
export function restoreBackup(backup: string, password: string): RestoreResult {
  const text = backup.trim();
  if (!text.startsWith('ncryptsec1')) return { ok: false, problem: 'That isn’t a SliceWyse backup. It starts with ncryptsec1' };
  try {
    const sk = decryptKey(text, password);
    return { ok: true, secretKeyHex: bytesToHex(sk), pubkey: getPublicKey(sk) };
  } catch {
    return { ok: false, problem: 'Wrong password, or the backup was copied incompletely' };
  }
}
