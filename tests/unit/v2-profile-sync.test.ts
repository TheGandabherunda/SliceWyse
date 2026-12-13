/**
 * Changing your name reaches everyone in your groups, not just your own phone. Only you can
 * change your own name, and an older change arriving late never undoes a newer one.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { FakeRelay } from '../helpers/marmotHarness';
import { makeDevice } from '../helpers/syncDevice';
import { parseInvite } from '../../src/v2/sync/invites';
import { db } from '../../src/infrastructure/db/SliceWyseDatabase';
import { applyGroupEvent } from '../../src/v2/sync/applyGroupEvent';
import type { GroupEvent } from '../../src/v2/sync/GroupEvents';

async function join(inviter: ReturnType<typeof makeDevice>, joiner: ReturnType<typeof makeDevice>, groupId: string, others: ReturnType<typeof makeDevice>[] = []) {
  const { link } = await inviter.sync.createInvite(groupId, 'https://slicewyse.app/');
  const parsed = parseInvite(link);
  if (!parsed.ok) throw new Error(parsed.problem);
  await joiner.sync.requestJoin(parsed.invite);
  for (let r = 0; r < 3; r++) for (const d of [inviter, joiner, ...others]) await d.sync.tick();
}

describe('Changing your name (two phones)', () => {
  it('shows the new name on the other member’s phone', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice');
    const bob = makeDevice(relay, 'Bob');
    const groupId = await alice.sync.createGroup('Trip', 'INR');
    await join(alice, bob, groupId);
    expect(bob.records.memberName(groupId, alice.sync.pubkey)).toBe('Alice');

    expect(await alice.sync.shareDisplayName('Alice M')).toBe(1);
    await bob.sync.tick();
    expect(bob.records.memberName(groupId, alice.sync.pubkey)).toBe('Alice M');
    expect(alice.records.memberName(groupId, alice.sync.pubkey)).toBe('Alice M');
  });

  it('someone who joins after the change sees the new name', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice');
    const bob = makeDevice(relay, 'Bob');
    const groupId = await alice.sync.createGroup('Flat', 'INR');
    await alice.sync.shareDisplayName('Alice M');
    await join(alice, bob, groupId);
    expect(bob.records.memberName(groupId, alice.sync.pubkey)).toBe('Alice M');
  });

  it('a later invite carries the new name', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice');
    const groupId = await alice.sync.createGroup('Flat', 'INR');
    await alice.sync.shareDisplayName('Alice M');
    const { data } = await alice.sync.createInvite(groupId, 'https://slicewyse.app/');
    expect(data.invitedBy).toBe('Alice M');
  });
});

// The phone's own database follows the same rules.
const GROUP_ID = 'grp_names';
const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const now = Date.now();
const ev = (id: string, author: string, createdAt: number, type: GroupEvent['type'], payload: object): GroupEvent =>
  ({ id, author, createdAt, type, payload: type === 'MEMBER_PROFILE_UPDATED' ? payload : { type, ...payload } }) as GroupEvent;
const created = ev('e-group', A, 100, 'GROUP_CREATED', {
  groupId: GROUP_ID, name: 'Flat', currency: 'INR', keyVersion: 1, parentEventIds: [], createdAt: now,
  members: [{ pubkey: A, displayName: 'Alice', joinedAt: now }, { pubkey: B, displayName: 'Bob', joinedAt: now }],
});
const rename = (id: string, author: string, pubkey: string, displayName: string, updatedAt: number) =>
  ev(id, author, Math.floor(updatedAt / 1000), 'MEMBER_PROFILE_UPDATED', { groupId: GROUP_ID, pubkey, displayName, updatedAt });

async function nameOnPhone(events: GroupEvent[], pubkey: string) {
  await Promise.all([db.groups.clear(), db.members.clear(), db.events.clear()]);
  for (const e of [created, ...events]) await applyGroupEvent(e, GROUP_ID);
  return (await db.members.where('[groupId+pubkey]').equals([GROUP_ID, pubkey]).first())?.displayName;
}

describe('Name changes on this phone’s database', () => {
  beforeEach(() => Promise.all([db.groups.clear(), db.members.clear(), db.events.clear()]));

  it('applies a member’s own name change', async () => {
    expect(await nameOnPhone([rename('n1', A, A, 'Alice M', now + 1000)], A)).toBe('Alice M');
  });

  it('keeps the newest change whatever order they arrive in', async () => {
    const older = rename('n-old', A, A, 'Old name', now + 1000);
    const newer = rename('n-new', A, A, 'New name', now + 5000);
    expect(await nameOnPhone([older, newer], A)).toBe('New name');
    expect(await nameOnPhone([newer, older], A)).toBe('New name');
  });

  it('ignores someone trying to change another member’s name', async () => {
    expect(await nameOnPhone([rename('n-bad', B, A, 'Hacked', now + 1000)], A)).toBe('Alice');
  });
});
