/**
 * SliceWyse events travel inside Marmot group messages and land in the receiver's own
 * database. Two simulated devices share an in-memory relay; Bob's database is checked
 * after Alice sends, so this exercises encrypt → relay → decrypt → decode → apply.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { MarmotClient, type MarmotGroup } from '@internet-privacy/marmot-ts';
import { InMemoryKeyValueStore } from '@internet-privacy/marmot-ts/extra';
import { generateSecretKey, getPublicKey } from 'nostr-tools';
import { bytesToHex, randomBytes } from '@noble/hashes/utils.js';
import { db } from '../../src/infrastructure/db/SliceWyseDatabase';
import { DexieExpenseRepository } from '../../src/infrastructure/repositories/DexieExpenseRepository';
import { DexieGroupRepository } from '../../src/infrastructure/repositories/DexieGroupRepository';
import { DexieSettlementRepository } from '../../src/infrastructure/repositories/DexieSettlementRepository';
import { LocalKeySigner } from '../../src/v2/sync/LocalKeySigner';
import { decodeGroupEvent, groupEventIntent, type GroupEvent } from '../../src/v2/sync/GroupEvents';
import { applyGroupEvent, applyGroupEvents } from '../../src/v2/sync/applyGroupEvent';
import { FakeRelay, TEST_RELAY as RELAY, fakeNetwork, groupEvents } from '../helpers/marmotHarness';

const GROUP_ID = 'grp_goa';

function device(relay: FakeRelay) {
  const sk = generateSecretKey();
  const pubkey = getPublicKey(sk);
  const client = new MarmotClient({
    signer: new LocalKeySigner(sk) as never,
    network: fakeNetwork(relay),
    groupStateStore: new InMemoryKeyValueStore(),
    keyPackageStore: new InMemoryKeyValueStore(),
    ingestStateStore: new InMemoryKeyValueStore(),
    clientId: bytesToHex(randomBytes(32)),
  });
  return { pubkey, client };
}

/** Decrypt everything the relay has for this group and decode SliceWyse events, oldest first. */
async function receive(group: MarmotGroup, relay: FakeRelay): Promise<GroupEvent[]> {
  const out: GroupEvent[] = [];
  const onMessage = (data: Uint8Array) => {
    const r = decodeGroupEvent(data);
    if (r.ok) out.push(r.event);
  };
  group.on('applicationMessage', onMessage);
  for await (const _ of group.ingest(groupEvents(relay, group))) {
    /* drain */
  }
  group.off('applicationMessage', onMessage);
  return out;
}

async function clearDb() {
  await Promise.all([db.groups.clear(), db.members.clear(), db.expenses.clear(), db.settlements.clear(), db.events.clear()]);
}

describe('SliceWyse events over Marmot', () => {
  beforeEach(clearDb);

  it("an expense and a settlement sent by Alice land in Bob's database", async () => {
    const relay = new FakeRelay();
    const alice = device(relay);
    const bob = device(relay);
    const now = Date.now();

    // Alice creates the encrypted group and invites Bob.
    await bob.client.keyPackages.create({ relays: [RELAY] });
    const [bobKp] = relay.query([{ kinds: [30443], authors: [bob.pubkey], limit: 1 }]);
    const aliceGroup = await alice.client.groups.create('Goa, December', { relays: [RELAY], adminPubkeys: [alice.pubkey] });
    await alice.client.groups.invite(aliceGroup.id, bobKp!);
    await bob.client.invites.ingestEvents(relay.query([{ kinds: [1059], '#p': [bob.pubkey] }]));
    await bob.client.invites.decryptGiftWraps();
    const [invite] = await bob.client.invites.getUnread();
    const { group: bobGroup } = await bob.client.joinGroupFromWelcome({ welcomeRumor: invite! });

    // Alice sends the group record, an expense and a settlement.
    const members = [
      { pubkey: alice.pubkey, displayName: 'Alice', joinedAt: now },
      { pubkey: bob.pubkey, displayName: 'Bob', joinedAt: now },
    ];
    const send = (type: Parameters<typeof groupEventIntent>[1], payload: object) =>
      alice.client.groups.send(aliceGroup.id, groupEventIntent(alice.pubkey, type, payload as never).intent);
    await send('GROUP_CREATED', { groupId: GROUP_ID, name: 'Goa, December', currency: 'INR', members, createdAt: now });
    await send('EXPENSE_CREATED', {
      id: 'exp_villa',
      groupId: GROUP_ID,
      title: 'Villa, 3 nights',
      amountCents: 2_400_000,
      currency: 'INR',
      paidBy: [{ pubkey: alice.pubkey, amountCents: 2_400_000 }],
      splits: [
        { pubkey: alice.pubkey, amountCents: 1_200_000 },
        { pubkey: bob.pubkey, amountCents: 1_200_000 },
      ],
      splitType: 'EQUAL',
      date: now,
      createdBy: alice.pubkey,
    });
    await send('SETTLEMENT_CREATED', {
      id: 'set_1',
      groupId: GROUP_ID,
      payer: bob.pubkey,
      payee: alice.pubkey,
      amountCents: 500_000,
      currency: 'INR',
      date: now,
      createdBy: alice.pubkey,
    });

    // Nothing readable on the relay.
    expect(JSON.stringify(relay.events)).not.toContain('Villa');

    // Bob decrypts and applies. Messages may come back in any order; the batch sorts it out.
    const received = await receive(bobGroup, relay);
    expect(received.map((e) => e.type).sort()).toEqual(['EXPENSE_CREATED', 'GROUP_CREATED', 'SETTLEMENT_CREATED']);
    expect(await applyGroupEvents(received, GROUP_ID)).toEqual({ applied: 3, waiting: [], rejected: 0 });

    const group = await new DexieGroupRepository().getGroupById(GROUP_ID);
    expect(group?.name).toBe('Goa, December');
    expect(group?.members.map((m) => m.displayName).sort()).toEqual(['Alice', 'Bob']);

    const expense = await new DexieExpenseRepository().getExpenseById('exp_villa');
    expect(expense?.amount.amountCents).toBe(2_400_000);
    expect(expense?.splits.map((s) => [s.pubkey, s.amount.amountCents])).toEqual([
      [alice.pubkey, 1_200_000],
      [bob.pubkey, 1_200_000],
    ]);
    expect(expense?.createdBy).toBe(alice.pubkey);

    const settlement = await new DexieSettlementRepository().getSettlementById('set_1');
    expect(settlement?.amount.amountCents).toBe(500_000);

    // Applying the same events again changes nothing.
    for (const e of received) expect(await applyGroupEvent(e, GROUP_ID)).toBe('duplicate');
    expect(await db.expenses.count()).toBe(1);
  });

  it('refuses events for another group, and expenses from non-members', async () => {
    const now = Date.now();
    const alice = 'a'.repeat(64);
    const stranger = 'f'.repeat(64);
    const ev = (id: string, author: string, type: GroupEvent['type'], payload: object): GroupEvent =>
      ({ id, author, createdAt: 0, type, payload }) as GroupEvent;

    await applyGroupEvent(
      ev('e1', alice, 'GROUP_CREATED', {
        type: 'GROUP_CREATED', groupId: GROUP_ID, name: 'Flat', currency: 'INR', keyVersion: 1, parentEventIds: [],
        members: [{ pubkey: alice, displayName: 'Alice', joinedAt: now }], createdAt: now,
      }),
      GROUP_ID,
    );

    const expense = {
      type: 'EXPENSE_CREATED', id: 'exp_x', groupId: GROUP_ID, title: 'Rent', amountCents: 100, currency: 'INR',
      paidBy: [{ pubkey: stranger, amountCents: 100 }], splits: [{ pubkey: alice, amountCents: 100 }],
      splitType: 'EXACT', date: now, revision: 1, parentEventIds: [], isDeleted: false, createdBy: stranger,
    };
    // A non-member's expense is held back (their membership might still be on its way), never applied.
    expect(await applyGroupEvent(ev('e2', stranger, 'EXPENSE_CREATED', expense), GROUP_ID)).toBe('waiting');
    expect(await applyGroupEvents([ev('e2', stranger, 'EXPENSE_CREATED', expense)], GROUP_ID)).toMatchObject({ applied: 0, rejected: 0 });
    expect(await applyGroupEvent(ev('e3', alice, 'EXPENSE_CREATED', { ...expense, groupId: 'grp_other' }), GROUP_ID)).toBe('rejected');
    expect(await db.expenses.count()).toBe(0);

    // A second GROUP_CREATED cannot rename or take over the group.
    await applyGroupEvent(
      ev('e4', alice, 'GROUP_CREATED', {
        type: 'GROUP_CREATED', groupId: GROUP_ID, name: 'Hijacked', currency: 'USD', keyVersion: 1, parentEventIds: [],
        members: [{ pubkey: stranger, displayName: 'Mallory', joinedAt: now }], createdAt: now,
      }),
      GROUP_ID,
    );
    const group = await new DexieGroupRepository().getGroupById(GROUP_ID);
    expect(group?.name).toBe('Flat');
    expect(group?.members.map((m) => m.pubkey.value)).toEqual([alice]);
  });

  it('a deleted settlement stays deleted after reading it back', async () => {
    const now = Date.now();
    const alice = 'a'.repeat(64);
    const bob = 'b'.repeat(64);
    const ev = (id: string, type: GroupEvent['type'], payload: object): GroupEvent =>
      ({ id, author: alice, createdAt: 0, type, payload }) as GroupEvent;
    await applyGroupEvent(
      ev('g', 'GROUP_CREATED', {
        type: 'GROUP_CREATED', groupId: GROUP_ID, name: 'Flat', currency: 'INR', keyVersion: 1, parentEventIds: [],
        members: [{ pubkey: alice, displayName: 'Alice', joinedAt: now }, { pubkey: bob, displayName: 'Bob', joinedAt: now }],
        createdAt: now,
      }),
      GROUP_ID,
    );
    await applyGroupEvent(
      ev('s', 'SETTLEMENT_CREATED', {
        type: 'SETTLEMENT_CREATED', id: 'set_9', groupId: GROUP_ID, payer: bob, payee: alice, amountCents: 1000,
        currency: 'INR', date: now, parentEventIds: [], createdBy: bob,
      }),
      GROUP_ID,
    );
    await applyGroupEvent(
      ev('d', 'SETTLEMENT_DELETED', { type: 'SETTLEMENT_DELETED', id: 'set_9', groupId: GROUP_ID, parentEventIds: [], isDeleted: true }),
      GROUP_ID,
    );
    const back = await new DexieSettlementRepository().getSettlementsByGroupId(GROUP_ID);
    expect(back).toHaveLength(1);
    expect(back[0]!.isDeleted).toBe(true);
  });
});
