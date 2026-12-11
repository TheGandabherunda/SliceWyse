import { describe, it, expect } from 'vitest';
import { generateSecretKey, getPublicKey } from 'nostr-tools';
import { bytesToHex } from '@noble/hashes/utils.js';
import {
  checkBackupPassword,
  checkDisplayName,
  checkPaymentLink,
  checkUpiId,
  makeBackup,
  restoreBackup,
} from '../../src/v2/profile';

describe('profile checks', () => {
  it('names: trims, collapses spaces, refuses empty and very long', () => {
    expect(checkDisplayName('  Asha   Rao ')).toEqual({ ok: true, value: 'Asha Rao' });
    expect(checkDisplayName('   ')).toMatchObject({ ok: false });
    expect(checkDisplayName('x'.repeat(41))).toMatchObject({ ok: false });
  });

  it('UPI ID: optional, lower-cased, must look like name@bank', () => {
    expect(checkUpiId('')).toEqual({ ok: true, value: '' });
    expect(checkUpiId(' Asha@OKHDFC ')).toEqual({ ok: true, value: 'asha@okhdfc' });
    expect(checkUpiId('9876543210@ybl')).toEqual({ ok: true, value: '9876543210@ybl' });
    expect(checkUpiId('asha')).toMatchObject({ ok: false });
  });

  it('payment link: optional, https only, adds https:// when left out', () => {
    expect(checkPaymentLink('')).toEqual({ ok: true, value: '' });
    expect(checkPaymentLink('paypal.me/asha')).toEqual({ ok: true, value: 'https://paypal.me/asha' });
    expect(checkPaymentLink('https://venmo.com/u/asha')).toEqual({ ok: true, value: 'https://venmo.com/u/asha' });
    expect(checkPaymentLink('http://example.com')).toMatchObject({ ok: false });
    expect(checkPaymentLink('javascript:alert(1)')).toMatchObject({ ok: false });
    expect(checkPaymentLink('not a link')).toMatchObject({ ok: false });
  });

  it('backup password: long enough, not trivial, typed the same twice', () => {
    expect(checkBackupPassword('short', 'short')).toMatchObject({ ok: false });
    expect(checkBackupPassword('aaaaaaaaaa', 'aaaaaaaaaa')).toMatchObject({ ok: false });
    expect(checkBackupPassword('password123', 'password123')).toMatchObject({ ok: false });
    expect(checkBackupPassword('goa trip 2026!', 'goa trip 2025!')).toEqual({ ok: false, problem: 'The two passwords don’t match' });
    expect(checkBackupPassword('goa trip 2026!', 'goa trip 2026!')).toEqual({ ok: true });
  });
});

describe('account backup', () => {
  // Low scrypt cost keeps the test fast; the app uses the default (slower, harder to guess).
  const FAST = 4;

  it('restores the same account with the right password', () => {
    const sk = generateSecretKey();
    const backup = makeBackup(bytesToHex(sk), 'goa trip 2026!', FAST);
    expect(backup.startsWith('ncryptsec1')).toBe(true);
    expect(backup).not.toContain(bytesToHex(sk));
    expect(restoreBackup(backup, 'goa trip 2026!')).toEqual({ ok: true, secretKeyHex: bytesToHex(sk), pubkey: getPublicKey(sk) });
  });

  it('refuses a wrong password, a damaged backup, or something else entirely', () => {
    const backup = makeBackup(bytesToHex(generateSecretKey()), 'goa trip 2026!', FAST);
    expect(restoreBackup(backup, 'goa trip 2025!')).toMatchObject({ ok: false, problem: expect.stringContaining('Wrong password') });
    expect(restoreBackup(backup.slice(0, -6), 'goa trip 2026!')).toMatchObject({ ok: false });
    expect(restoreBackup('nsec1abc', 'x')).toMatchObject({ ok: false, problem: expect.stringContaining('ncryptsec1') });
  });
});
