/**
 * Group backup: an encrypted copy of your groups on the relays that only your own key can open,
 * so a new phone gets every group, expense and payment back.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { generateSecretKey, getPublicKey } from 'nostr-tools';
import { bytesToHex, randomBytes } from '@noble/hashes/utils.js';
import { db } from '../../src/infrastructure/db/SliceWyseDatabase';
import { applyGroupEvent } from '../../src/v2/sync/applyGroupEvent';
import { DexieGroupStore } from '../../src/v2/sync/DexieGroupStore';
import { localSigner } from '../../src/v2/sync/signers';
import type { GroupEvent } from '../../src/v2/sync/GroupEvents';
import {
  BACKUP_KIND,
  MAX_PART_CHARS,
  restoreBackup,
  saveBackup,
  type BackupGroupExtras,
} from '../../src/v2/sync/backup';
import { FakeRelay, fakeNetwork, TEST_RELAY } from '../helpers/marmotHarness';

const store = new DexieGroupStore();
const now = 1_800_000_000_000;

function account() {
  const sk = generateSecretKey();
  return { pubkey: getPublicKey(sk), signer: localSigner(bytesToHex(sk)) };
}

async function clearPhone() {
  await Promise.all([
    db.groups.clear(),
    db.members.clear(),
    db.expenses.clear(),
    db.settlements.clear(),
    db.events.clear(),
    db.payment_details.clear(),
  ]);
}

let n = 0;
const ev = (author: string, type: GroupEvent['type'], payload: object): GroupEvent =>
  ({ id: `ev${++n}`, author, createdAt: 0, type, payload }) as GroupEvent;

/**
 * Makes a group on this phone with some expenses. `varied` gives each expense a random title, so
 * compression can't shrink a big group into one part (real expenses vary like this).
 */
async function makeGroup(groupId: string, name: string, me: string, other: string | null, expenseCount: number, varied = false) {
  const members = [{ pubkey: me, displayName: 'Me', joinedAt: now }];
  if (other) members.push({ pubkey: other, displayName: 'Friend', joinedAt: now });
  await applyGroupEvent(
    ev(me, 'GROUP_CREATED', { type: 'GROUP_CREATED', groupId, name, currency: 'INR', members, keyVersion: 1, parentEventIds: [], createdAt: now }),
    groupId,
  );
  for (let i = 0; i < expenseCount; i++) {
    await applyGroupEvent(
      ev(me, 'EXPENSE_CREATED', {
        id: `${groupId}-e${i}`,
        groupId,
        title: varied ? `Expense ${i} ${bytesToHex(randomBytes(24))}` : `Expense number ${i} with a reasonably long description`,
        amountCents: 1000 + i,
        currency: 'INR',
        paidBy: [{ pubkey: me, amountCents: 1000 + i }],
        splits: other
          ? [
              { pubkey: me, amountCents: 500 },
              { pubkey: other, amountCents: 500 + i },
            ]
          : [{ pubkey: me, amountCents: 1000 + i }],
        splitType: 'EXACT',
        date: now + i,
        createdBy: me,
        parentEventIds: [],
      }),
      groupId,
    );
  }
}

const extras = (groupId: string): BackupGroupExtras => ({
  marmotGroupId: `marmot-${groupId}`,
  invites: [{ secret: 'aa'.repeat(16), hash: 'bb'.repeat(32), keyHex: 'cc'.repeat(32), expiresAt: now + 1e9 }],
});

describe('backing up and restoring groups', () => {
  beforeEach(clearPhone);

  it('a new phone gets every group, expense and balance back', async () => {
    const me = account();
    const friend = account();
    const relay = new FakeRelay();
    const network = fakeNetwork(relay);
    await makeGroup('g-flat', 'Flat', me.pubkey, friend.pubkey, 5);
    await makeGroup('g-solo', 'Just me', me.pubkey, null, 2);

    const saved = await saveBackup({ ...me, network, relays: [TEST_RELAY], store, groupIds: ['g-flat', 'g-solo'], extras, now });
    expect(saved.groups).toBe(2);

    await clearPhone();
    expect(await db.groups.count()).toBe(0);

    const restored = await restoreBackup({ ...me, network, relays: [TEST_RELAY] });
    expect(restored.groups.map((g) => g.groupId).sort()).toEqual(['g-flat', 'g-solo']);
    expect(restored.problems).toEqual([]);
    expect(await db.expenses.where('groupId').equals('g-flat').count()).toBe(5);
    expect(await db.expenses.where('groupId').equals('g-solo').count()).toBe(2);
    const flat = await store.snapshot('g-flat');
    expect(flat!.group.members.map((m) => m.pubkey).sort()).toEqual([me.pubkey, friend.pubkey].sort());
    // What only the backup knows comes back too: the encrypted group and open invites.
    const g = restored.groups.find((x) => x.groupId === 'g-flat')!;
    expect(g.extras.marmotGroupId).toBe('marmot-g-flat');
    expect(g.extras.invites[0]!.secret).toBe('aa'.repeat(16));
    expect(g.solo).toBe(false);
    expect(restored.groups.find((x) => x.groupId === 'g-solo')!.solo).toBe(true);
  });

  it('relays see nothing readable: no names, no group ids', async () => {
    const me = account();
    const relay = new FakeRelay();
    await makeGroup('g-goa-trip', 'Goa trip', me.pubkey, null, 1);
    await saveBackup({ ...me, network: fakeNetwork(relay), relays: [TEST_RELAY], store, groupIds: ['g-goa-trip'], extras, now });
    const published = JSON.stringify(relay.events);
    expect(published).not.toContain('Goa');
    expect(published).not.toContain('g-goa-trip');
    expect(published).not.toContain('Expense number');
    expect(relay.events.every((e) => e.kind === BACKUP_KIND && e.pubkey === me.pubkey)).toBe(true);
  });

  it('someone else cannot read or replace it', async () => {
    const me = account();
    const stranger = account();
    const relay = new FakeRelay();
    const network = fakeNetwork(relay);
    await makeGroup('g1', 'Flat', me.pubkey, null, 1);
    await saveBackup({ ...me, network, relays: [TEST_RELAY], store, groupIds: ['g1'], extras, now });
    const theirs = await restoreBackup({ ...stranger, network, relays: [TEST_RELAY] });
    expect(theirs.groups).toEqual([]);
    expect(theirs.found).toBe(false);
  });

  it('a big group is split into parts and put back together', async () => {
    const me = account();
    const relay = new FakeRelay();
    const network = fakeNetwork(relay);
    await makeGroup('g-big', 'Big', me.pubkey, null, 600, true);
    await saveBackup({ ...me, network, relays: [TEST_RELAY], store, groupIds: ['g-big'], extras, now });
    expect(relay.events.length).toBeGreaterThan(2);
    expect(relay.events.every((e) => e.content.length <= MAX_PART_CHARS * 1.5)).toBe(true);
    await clearPhone();
    await restoreBackup({ ...me, network, relays: [TEST_RELAY] });
    expect(await db.expenses.where('groupId').equals('g-big').count()).toBe(600);
    // Saving and restoring 600 expenses is the slowest test here: allow for a busy machine.
  }, 30_000);

  it('a damaged part loses only that group and says so', async () => {
    const me = account();
    const relay = new FakeRelay();
    const network = fakeNetwork(relay);
    await makeGroup('g-a', 'A', me.pubkey, null, 1);
    await makeGroup('g-b', 'B', me.pubkey, null, 1);
    await saveBackup({ ...me, network, relays: [TEST_RELAY], store, groupIds: ['g-a', 'g-b'], extras, now });
    // Drop one group's part (the index is the one with the most recent label list; keep it).
    const index = relay.events.find((e) => e.tags.some((t) => t[0] === 'd' && t[1] === 'slicewyse-backup'))!;
    const parts = relay.events.filter((e) => e !== index);
    relay.events = [index, parts[0]!];
    await clearPhone();
    const r = await restoreBackup({ ...me, network, relays: [TEST_RELAY] });
    expect(r.groups).toHaveLength(1);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toMatch(/couldn’t be restored/i);
  });

  it('saving again replaces the old copy, and a group you left is dropped', async () => {
    const me = account();
    const relay = new FakeRelay();
    const network = fakeNetwork(relay);
    await makeGroup('g-a', 'A', me.pubkey, null, 1);
    await makeGroup('g-b', 'B', me.pubkey, null, 1);
    await saveBackup({ ...me, network, relays: [TEST_RELAY], store, groupIds: ['g-a', 'g-b'], extras, now });
    await saveBackup({ ...me, network, relays: [TEST_RELAY], store, groupIds: ['g-a'], extras, now: now + 60_000 });
    await clearPhone();
    const r = await restoreBackup({ ...me, network, relays: [TEST_RELAY] });
    expect(r.groups.map((g) => g.groupId)).toEqual(['g-a']);
  });

  it('with no backup, restore says so plainly', async () => {
    const me = account();
    const r = await restoreBackup({ ...me, network: fakeNetwork(new FakeRelay()), relays: [TEST_RELAY] });
    expect(r).toEqual({ found: false, groups: [], problems: [] });
  });
});
