/**
 * Renaming a group: the new name reaches everyone, only members can rename, and the most
 * recent rename wins even when an older one arrives late.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../../src/infrastructure/db/SliceWyseDatabase';
import { DexieGroupRepository } from '../../src/infrastructure/repositories/DexieGroupRepository';
import { applyGroupEvent } from '../../src/v2/sync/applyGroupEvent';
import type { GroupEvent } from '../../src/v2/sync/GroupEvents';
import { renameGroup } from '../../src/v2/sync/writes';
import { FakeRelay } from '../helpers/marmotHarness';
import { makeDevice } from '../helpers/syncDevice';
import { parseInvite } from '../../src/v2/sync/invites';

const GROUP_ID = 'grp_rename';
const alice = 'a'.repeat(64);
const bob = 'b'.repeat(64);
const stranger = 'f'.repeat(64);
const now = Date.now();

let n = 0;
const ev = (author: string, type: GroupEvent['type'], payload: object): GroupEvent =>
  ({ id: `ev-${++n}`, author, createdAt: 0, type, payload }) as GroupEvent;
const rename = (author: string, name: string, updatedAt: number) =>
  ev(author, 'GROUP_UPDATED', { type: 'GROUP_UPDATED', groupId: GROUP_ID, name, parentEventIds: [], updatedAt });
const nameNow = async () => (await new DexieGroupRepository().getGroupById(GROUP_ID))?.name;

describe('Renaming a group (what each phone accepts)', () => {
  beforeEach(async () => {
    await Promise.all([db.groups.clear(), db.members.clear(), db.events.clear()]);
    await applyGroupEvent(
      ev(alice, 'GROUP_CREATED', {
        type: 'GROUP_CREATED', groupId: GROUP_ID, name: 'Goa', currency: 'INR', keyVersion: 1, parentEventIds: [],
        members: [
          { pubkey: alice, displayName: 'Alice', joinedAt: now },
          { pubkey: bob, displayName: 'Bob', joinedAt: now },
        ],
        createdAt: now,
      }),
      GROUP_ID,
    );
  });

  it('any member can rename it, and members and money stay the same', async () => {
    expect(await applyGroupEvent(rename(bob, 'Goa 2026', now + 1000), GROUP_ID)).toBe('applied');
    const g = await new DexieGroupRepository().getGroupById(GROUP_ID);
    expect(g?.name).toBe('Goa 2026');
    expect(g?.currency).toBe('INR');
    expect(g?.members.map((m) => m.pubkey.value).sort()).toEqual([alice, bob]);
  });

  it("someone who isn't in the group can't rename it", async () => {
    expect(await applyGroupEvent(rename(stranger, 'Hijacked', now + 1000), GROUP_ID)).toBe('waiting');
    expect(await nameNow()).toBe('Goa');
  });

  it('an older rename arriving late does not undo a newer one', async () => {
    await applyGroupEvent(rename(alice, 'Newest', now + 2000), GROUP_ID);
    expect(await applyGroupEvent(rename(bob, 'Older', now + 1000), GROUP_ID)).toBe('duplicate');
    expect(await nameNow()).toBe('Newest');
  });

  it('a blank name is ignored', async () => {
    await applyGroupEvent(rename(alice, '   ', now + 1000), GROUP_ID);
    expect(await nameNow()).toBe('Goa');
  });
});

describe('Renaming on one phone shows on the other', () => {
  it('Bob renames the trip and Alice sees the new name', async () => {
    const relay = new FakeRelay();
    const a = makeDevice(relay, 'Alice');
    const b = makeDevice(relay, 'Bob');
    const groupId = await a.sync.createGroup('Trip', 'INR');
    const { link } = await a.sync.createInvite(groupId, 'https://slicewyse.app/');
    const parsed = parseInvite(link);
    if (!parsed.ok) throw new Error(parsed.problem);
    await b.sync.requestJoin(parsed.invite);
    for (let r = 0; r < 3; r++) for (const d of [a, b]) await d.sync.tick();
    expect(b.records.groups.get(groupId)?.name).toBe('Trip');

    await b.sync.send(groupId, 'GROUP_UPDATED', { groupId, name: 'Goa trip 2026', parentEventIds: [], updatedAt: Date.now() });
    for (let r = 0; r < 2; r++) for (const d of [a, b]) await d.sync.tick();
    expect(a.records.groups.get(groupId)?.name).toBe('Goa trip 2026');
    expect(b.records.groups.get(groupId)?.name).toBe('Goa trip 2026');
  });
});

describe('Checks before sending a rename', () => {
  it('refuses an empty or very long name', async () => {
    await expect(renameGroup(GROUP_ID, '   ')).rejects.toThrow('Give the group a name');
    await expect(renameGroup(GROUP_ID, 'x'.repeat(61))).rejects.toThrow('under 60');
  });
});
