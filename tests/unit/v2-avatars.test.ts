/**
 * Avatars: a preset someone picks (an animal, a face, a food or an emoji on a colour). Only the
 * choice travels, inside the encrypted group, with the person's name; never on a public profile.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { AvatarSchema } from '../../src/domain/value-objects/Avatar';
import { db } from '../../src/infrastructure/db/SliceWyseDatabase';
import { DexieGroupRepository } from '../../src/infrastructure/repositories/DexieGroupRepository';
import { DexieGroupStore } from '../../src/v2/sync/DexieGroupStore';
import { applyGroupEvent } from '../../src/v2/sync/applyGroupEvent';
import { MemberProfileUpdatedPayloadSchema, type GroupEvent } from '../../src/v2/sync/GroupEvents';
import { parseInvite } from '../../src/v2/sync/invites';
import { FakeRelay } from '../helpers/marmotHarness';
import { makeDevice, type Device } from '../helpers/syncDevice';

describe('AvatarSchema', () => {
  it('accepts the four sets', () => {
    for (const a of [
      { set: 'animal', id: 'fox' },
      { set: 'face', id: 'f07' },
      { set: 'food', id: '🥟' },
      { set: 'emoji', id: '🦄', bg: 'sky' },
      { set: 'emoji', id: '👩🏽‍💻', bg: 'mint' },
    ]) {
      expect(AvatarSchema.safeParse(a).success, JSON.stringify(a)).toBe(true);
    }
  });

  it('refuses anything else (no images, no free colours)', () => {
    for (const a of [
      { set: 'photo', id: 'x' },
      { set: 'animal', id: '' },
      { set: 'animal', id: 'x'.repeat(40) },
      { set: 'emoji', id: '🦄', bg: '#ff0000' },
      { set: 'emoji', id: '🦄', bg: 'url(javascript:alert(1))' },
    ]) {
      expect(AvatarSchema.safeParse(a).success, JSON.stringify(a)).toBe(false);
    }
  });

  it('older senders without an avatar are still understood', () => {
    const p = { groupId: 'g', pubkey: 'a'.repeat(64), displayName: 'Ann', updatedAt: 1 };
    const parsed = MemberProfileUpdatedPayloadSchema.parse(p);
    expect(parsed.avatar).toBeUndefined();
  });
});

describe('avatars between two phones', () => {
  const tick = async (devices: Device[], rounds = 3) => {
    for (let r = 0; r < rounds; r++) for (const d of devices) await d.sync.tick();
  };

  it("each sees the other's avatar after joining, and later changes", async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice', { avatar: { set: 'animal', id: 'fox' } });
    const bob = makeDevice(relay, 'Bob', { avatar: { set: 'face', id: 'f03' } });

    const groupId = await alice.sync.createGroup('Trip', 'INR');
    const { link } = await alice.sync.createInvite(groupId, 'https://slicewyse.app/');
    const parsed = parseInvite(link);
    if (!parsed.ok) throw new Error(parsed.problem);
    await bob.sync.requestJoin(parsed.invite);
    await tick([alice, bob]);

    expect(bob.records.memberAvatar(groupId, alice.sync.pubkey)).toEqual({ set: 'animal', id: 'fox' });
    expect(alice.records.memberAvatar(groupId, bob.sync.pubkey)).toEqual({ set: 'face', id: 'f03' });

    await alice.sync.shareProfile('Alice', { set: 'emoji', id: '🦄', bg: 'sky' });
    await tick([alice, bob], 2);
    expect(bob.records.memberAvatar(groupId, alice.sync.pubkey)).toEqual({ set: 'emoji', id: '🦄', bg: 'sky' });

    // Back to initials.
    await alice.sync.shareProfile('Alice', null);
    await tick([alice, bob], 2);
    expect(bob.records.memberAvatar(groupId, alice.sync.pubkey)).toBeNull();
    expect(bob.records.memberName(groupId, alice.sync.pubkey)).toBe('Alice');
  });

  it('a name change keeps the avatar', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice', { avatar: { set: 'animal', id: 'owl' } });
    const bob = makeDevice(relay, 'Bob');
    const groupId = await alice.sync.createGroup('Flat', 'INR');
    const { link } = await alice.sync.createInvite(groupId, 'https://slicewyse.app/');
    const parsed = parseInvite(link);
    if (!parsed.ok) throw new Error(parsed.problem);
    await bob.sync.requestJoin(parsed.invite);
    await tick([alice, bob]);

    await alice.sync.shareDisplayName('Ali');
    await tick([alice, bob], 2);
    expect(bob.records.memberName(groupId, alice.sync.pubkey)).toBe('Ali');
    expect(bob.records.memberAvatar(groupId, alice.sync.pubkey)).toEqual({ set: 'animal', id: 'owl' });
    // Bob picked nothing: he stays on initials for Alice.
    expect(alice.records.memberAvatar(groupId, bob.sync.pubkey) ?? null).toBeNull();
  });
});

// The phone's own database follows the same rules.
describe("avatars in the phone's database", () => {
  const GROUP_ID = 'grp_avatars';
  const A = 'a'.repeat(64);
  const B = 'b'.repeat(64);
  const now = Date.now();
  const groups = new DexieGroupRepository();
  const ev = (id: string, author: string, type: GroupEvent['type'], payload: object): GroupEvent =>
    ({ id, author, createdAt: 0, type, payload }) as GroupEvent;
  const created = ev('e-group', A, 'GROUP_CREATED', {
    type: 'GROUP_CREATED', groupId: GROUP_ID, name: 'Flat', currency: 'INR', keyVersion: 1, parentEventIds: [], createdAt: now,
    members: [
      { pubkey: A, displayName: 'Alice', joinedAt: now, avatar: { set: 'animal', id: 'cat' } },
      { pubkey: B, displayName: 'Bob', joinedAt: now },
    ],
  });
  const profile = (id: string, author: string, pubkey: string, updatedAt: number, avatar?: unknown) =>
    ev(id, author, 'MEMBER_PROFILE_UPDATED', {
      groupId: GROUP_ID, pubkey, displayName: pubkey === A ? 'Alice' : 'Bob', updatedAt, ...(avatar === undefined ? {} : { avatar }),
    });
  const avatarOf = async (pubkey: string) =>
    (await groups.getGroupById(GROUP_ID))?.members.find((m) => m.pubkey.value === pubkey)?.avatar ?? null;

  beforeEach(async () => {
    await Promise.all([db.groups.clear(), db.members.clear(), db.events.clear(), db.identities.clear()]);
    await applyGroupEvent(created, GROUP_ID);
  });

  it('keeps the avatar a group was created with', async () => {
    expect(await avatarOf(A)).toEqual({ set: 'animal', id: 'cat' });
    expect(await avatarOf(B)).toBeNull();
  });

  it('applies the newest change; an older one arriving late is ignored', async () => {
    await applyGroupEvent(profile('p2', B, B, now + 2000, { set: 'food', id: '🍕' }), GROUP_ID);
    await applyGroupEvent(profile('p1', B, B, now + 1000, { set: 'animal', id: 'frog' }), GROUP_ID);
    expect(await avatarOf(B)).toEqual({ set: 'food', id: '🍕' });
  });

  it('an update from an older app (no avatar) leaves the avatar as it is', async () => {
    await applyGroupEvent(profile('p1', A, A, now + 1000), GROUP_ID);
    expect(await avatarOf(A)).toEqual({ set: 'animal', id: 'cat' });
  });

  it('null goes back to initials', async () => {
    await applyGroupEvent(profile('p1', A, A, now + 1000, null), GROUP_ID);
    expect(await avatarOf(A)).toBeNull();
  });

  it("only the person themself can change their avatar", async () => {
    expect(await applyGroupEvent(profile('p1', B, A, now + 1000, { set: 'animal', id: 'frog' }), GROUP_ID)).toBe('rejected');
    expect(await avatarOf(A)).toEqual({ set: 'animal', id: 'cat' });
  });

  it("a newcomer's avatar arrives with them, and snapshots carry everyone's", async () => {
    const C = 'c'.repeat(64);
    await applyGroupEvent(
      ev('m1', A, 'MEMBERSHIP_ADDED', {
        type: 'MEMBERSHIP_ADDED', groupId: GROUP_ID, parentEventIds: [],
        member: { pubkey: C, displayName: 'Cara', joinedAt: now, avatar: { set: 'emoji', id: '🌻', bg: 'butter' } },
      }),
      GROUP_ID,
    );
    expect(await avatarOf(C)).toEqual({ set: 'emoji', id: '🌻', bg: 'butter' });

    const snap = await new DexieGroupStore().snapshot(GROUP_ID);
    const byKey = new Map(snap!.group.members.map((m) => [m.pubkey, m.avatar ?? null]));
    expect(byKey.get(A)).toEqual({ set: 'animal', id: 'cat' });
    expect(byKey.get(C)).toEqual({ set: 'emoji', id: '🌻', bg: 'butter' });
    expect(byKey.get(B)).toBeNull();
  });
});
