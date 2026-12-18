import { describe, it, expect } from 'vitest';
import { INVITE_TTL_MS, inviteFragment, inviteKeys, newInviteSecret, parseInvite } from '../../src/v2/sync/invites';

const base = {
  secret: 'ab'.repeat(32),
  groupName: 'Goa, December ☀️',
  invitedBy: 'Aditi Rao',
  relays: ['wss://relay.damus.io', 'wss://nos.lol'],
  expiresAt: Date.now() + INVITE_TTL_MS,
};

describe('invite links', () => {
  it('round-trip through a full link, including non-English names', () => {
    const link = `https://slicewyse.app/${inviteFragment(base)}`;
    expect(parseInvite(link)).toEqual({ ok: true, kind: 'full', invite: base });
  });

  it('only put URL-safe characters in the link', () => {
    expect(inviteFragment(base)).toMatch(/^#\/join\/[A-Za-z0-9_-]+$/);
  });

  it('refuse expired, damaged or foreign links with a plain reason', () => {
    expect(parseInvite(inviteFragment({ ...base, expiresAt: 1 }))).toEqual({ ok: false, problem: 'This invite has expired. Ask for a new one.' });
    expect(parseInvite('#/join/not-json')).toMatchObject({ ok: false, problem: expect.stringContaining('damaged') });
    expect(parseInvite('https://example.com/#/somewhere')).toMatchObject({ ok: false });
    expect(parseInvite(inviteFragment({ ...base, relays: ['http://insecure.example'] }))).toMatchObject({ ok: false });
    expect(parseInvite(inviteFragment({ ...base, relays: ['ws://relay.example.com'] }))).toMatchObject({ ok: false });
    expect(parseInvite(inviteFragment({ ...base, relays: ['ws://localhost:7777'] }))).toMatchObject({ ok: true });
    expect(parseInvite(inviteFragment({ ...base, secret: 'nothex' }))).toMatchObject({ ok: false });
  });

  it('derive a public id and a separate key, neither equal to the secret', () => {
    const k = inviteKeys(base.secret);
    expect(k.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(k.keyHex).toMatch(/^[0-9a-f]{64}$/);
    expect(new Set([k.hash, k.keyHex, base.secret]).size).toBe(3);
    expect(inviteKeys(base.secret)).toEqual(k);
    expect(inviteKeys(newInviteSecret()).hash).not.toBe(k.hash);
  });
});
