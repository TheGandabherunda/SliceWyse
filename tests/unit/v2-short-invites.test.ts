/**
 * Short invite links: the link holds only a short secret. The group name, who invited you and
 * where to send the join request are stored on the relays, encrypted with a key made from that
 * secret and signed by a one-time key (not the inviter's account). Old long links still work.
 */
import { describe, it, expect } from 'vitest';
import { getPublicKey } from 'nostr-tools';
import { hexToBytes } from '@noble/hashes/utils.js';
import {
  INVITE_DETAILS_KIND,
  decodeInviteDetails,
  encodeInviteDetails,
  inviteFragment,
  inviteKeys,
  newShortSecret,
  parseInvite,
  shortInviteFragment,
  shortInviteKeys,
} from '../../src/v2/sync/invites';
import { FakeRelay } from '../helpers/marmotHarness';
import { makeDevice, advanceClock, type Device } from '../helpers/syncDevice';

const APP = 'https://gandabherunda.dpdns.org/SliceWyse/';

async function rounds(devices: Device[], n = 4) {
  for (let i = 0; i < n; i++) {
    advanceClock(70_000);
    for (const d of devices) await d.sync.tick();
  }
}

describe('the short link', () => {
  it('is about 70 characters on the website address', () => {
    const secret = newShortSecret();
    const link = `${APP}${shortInviteFragment(secret)}`;
    expect(link.length).toBeLessThanOrEqual(72);
    expect(link).toMatch(/#\/j\/1[A-Za-z0-9_-]{22}$/);
  });

  it('parses back to the same secret', () => {
    const secret = newShortSecret();
    const p = parseInvite(`${APP}${shortInviteFragment(secret)}`);
    expect(p.ok && p.kind).toBe('short');
    if (p.ok && p.kind === 'short') expect(p.secret).toBe(secret);
  });

  it('refuses damaged short links', () => {
    for (const bad of ['#/j/', '#/j/1abc', '#/j/9' + 'A'.repeat(22), '#/j/1' + 'A'.repeat(21) + '!']) {
      const p = parseInvite(APP + bad);
      expect(p.ok, bad).toBe(false);
    }
  });

  it('still reads the old long links', () => {
    const secret = 'ab'.repeat(32);
    const p = parseInvite(
      APP + inviteFragment({ secret, groupName: 'Goa', invitedBy: 'Aditi', relays: ['wss://nos.lol'], expiresAt: Date.now() + 60_000 }),
    );
    expect(p.ok && p.kind).toBe('full');
    if (p.ok && p.kind === 'full') expect(p.invite.groupName).toBe('Goa');
  });
});

describe('the details on the relays', () => {
  const details = { groupName: 'Goa trip', invitedBy: 'Aditi', relays: ['wss://nos.lol', 'wss://nostr.mom'], expiresAt: Date.now() + 60_000 };

  it('are encrypted, signed by a one-time key, and readable with the secret', () => {
    const secret = newShortSecret();
    const ev = encodeInviteDetails(secret, details, Math.floor(Date.now() / 1000));
    const k = shortInviteKeys(secret);
    expect(ev.kind).toBe(INVITE_DETAILS_KIND);
    expect(ev.pubkey).toBe(getPublicKey(hexToBytes(k.signerHex)));
    expect(ev.tags).toContainEqual(['d', k.lookup]);
    expect(ev.tags.some((t) => t[0] === 'expiration')).toBe(true);
    // Nothing readable in the published event.
    expect(JSON.stringify(ev)).not.toContain('Goa');
    expect(JSON.stringify(ev)).not.toContain('Aditi');
    expect(decodeInviteDetails(secret, ev)).toEqual({ ok: true, details });
  });

  it("can't be read with a different secret, or if someone else signed them", () => {
    const secret = newShortSecret();
    const ev = encodeInviteDetails(secret, details, 1);
    expect(decodeInviteDetails(newShortSecret(), ev).ok).toBe(false);
    const forged = encodeInviteDetails(newShortSecret(), details, 1);
    expect(decodeInviteDetails(secret, { ...forged, tags: ev.tags }).ok).toBe(false);
  });

  it('use different ids and keys from old long links', () => {
    const secret = newShortSecret();
    const k = shortInviteKeys(secret);
    expect(k.lookup).not.toBe(k.hash);
    expect(k.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(k.keyHex).toMatch(/^[0-9a-f]{64}$/);
    expect(inviteKeys(secret.padEnd(64, '0')).hash).not.toBe(k.hash);
  });
});

describe('joining with a short link', () => {
  it('works end to end: invite, look up, ask to join, be let in', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Aditi');
    const bob = makeDevice(relay, 'Bob');
    const groupId = await alice.sync.createGroup('Goa trip', 'INR');

    const { link } = await alice.sync.createInvite(groupId, APP);
    expect(link.length).toBeLessThanOrEqual(72);

    const p = parseInvite(link);
    if (!p.ok || p.kind !== 'short') throw new Error('expected a short link');
    const found = await bob.sync.lookUpInvite(p.secret);
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    expect(found.invite.groupName).toBe('Goa trip');
    expect(found.invite.invitedBy).toBe('Aditi');

    await bob.sync.requestJoin(found.invite);
    await rounds([alice, bob]);
    expect(bob.records.groups.has(groupId)).toBe(true);
  });

  it("says plainly when the details can't be found", async () => {
    const relay = new FakeRelay();
    const bob = makeDevice(relay, 'Bob');
    const found = await bob.sync.lookUpInvite(newShortSecret());
    expect(found).toEqual({ ok: false, reason: 'not-found' });
  });

  it('an invite made offline works once the phone is back online', async () => {
    const relay = new FakeRelay();
    const offline = { value: false };
    const alice = makeDevice(relay, 'Aditi', { offline });
    const bob = makeDevice(relay, 'Bob');
    const groupId = await alice.sync.createGroup('Flat', 'INR');

    offline.value = true;
    const { link, published } = await alice.sync.createInvite(groupId, APP);
    expect(published).toBe(false);
    const p = parseInvite(link);
    if (!p.ok || p.kind !== 'short') throw new Error('expected a short link');
    expect((await bob.sync.lookUpInvite(p.secret)).ok).toBe(false);

    offline.value = false;
    await rounds([alice], 1);
    expect((await bob.sync.lookUpInvite(p.secret)).ok).toBe(true);
  });

  it('re-sends the details if a relay lost them', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Aditi');
    const bob = makeDevice(relay, 'Bob');
    const groupId = await alice.sync.createGroup('Flat', 'INR');
    const { link } = await alice.sync.createInvite(groupId, APP);
    const p = parseInvite(link);
    if (!p.ok || p.kind !== 'short') throw new Error('expected a short link');

    relay.events = relay.events.filter((e) => e.kind !== INVITE_DETAILS_KIND);
    expect((await bob.sync.lookUpInvite(p.secret)).ok).toBe(false);
    advanceClock(6 * 60 * 60 * 1000);
    await rounds([alice], 1);
    expect((await bob.sync.lookUpInvite(p.secret)).ok).toBe(true);
  });
});
