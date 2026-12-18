/**
 * MarmotSync on one device: create a group, add an expense, close and reopen the app
 * (same identity and browser storage, new session), and keep going.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { FakeRelay } from '../helpers/marmotHarness';
import { makeDevice } from '../helpers/syncDevice';

const expense = (id: string, groupId: string, title: string, payer: string, cents: number) => ({
  id,
  groupId,
  title,
  amountCents: cents,
  currency: 'INR',
  paidBy: [{ pubkey: payer, amountCents: cents }],
  splits: [{ pubkey: payer, amountCents: cents }],
  splitType: 'EXACT' as const,
  date: Date.now(),
  createdBy: payer,
  parentEventIds: [],
});

describe('MarmotSync', () => {
  it('creates a group and records an expense locally, with nothing readable on the relay', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice');

    const groupId = await alice.sync.createGroup('Indiranagar flat', 'INR');
    expect(groupId).toMatch(/^[0-9a-f]+$/);
    expect(alice.records.groups.get(groupId)?.name).toBe('Indiranagar flat');
    expect(await alice.records.memberPubkeys(groupId)).toEqual([alice.sync.pubkey]);

    await alice.sync.send(groupId, 'EXPENSE_CREATED', expense('exp_rent', groupId, 'December rent', alice.sync.pubkey, 4_800_000));
    expect(alice.records.expenseTitles(groupId)).toEqual(['December rent']);

    const onRelay = JSON.stringify(relay.events);
    expect(onRelay).not.toContain('December rent');
    expect(onRelay).not.toContain('Indiranagar');
  });

  it('after closing and reopening the app, the group is still there and can still be used', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice', { persistent: true });
    const groupId = await alice.sync.createGroup('Goa, December', 'INR');
    await alice.sync.send(groupId, 'EXPENSE_CREATED', expense('exp_1', groupId, 'Villa', alice.sync.pubkey, 2_400_000));

    const reopened = alice.reopen();
    const ids = (await reopened.sync.client.groups.listIds()).map((id) => (typeof id === 'string' ? id : Buffer.from(id).toString('hex')));
    expect(ids).toContain(groupId);
    await reopened.sync.tick();
    await reopened.sync.send(groupId, 'EXPENSE_CREATED', expense('exp_2', groupId, 'Scooters', reopened.sync.pubkey, 240_000));
    expect(reopened.records.expenseTitles(groupId)).toEqual(['Scooters', 'Villa']);
  });

  it('a tick with nothing new changes nothing', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice');
    const groupId = await alice.sync.createGroup('Office lunches', 'INR');
    const result = await alice.sync.tick();
    expect(result).toEqual({ changedGroups: [], joined: [], admitted: [], behind: [] });
    expect(alice.records.groups.get(groupId)?.name).toBe('Office lunches');
  });
});
