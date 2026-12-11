import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { MarmotClient } from '@internet-privacy/marmot-ts';
import { InMemoryKeyValueStore } from '@internet-privacy/marmot-ts/extra';
import { generateSecretKey, getPublicKey } from 'nostr-tools';
import { bytesToHex, randomBytes } from '@noble/hashes/utils.js';
import { IdbKeyValueStore, MarmotDatabase, marmotStores } from '../../src/v2/sync/IdbKeyValueStore';
import { LocalKeySigner } from '../../src/v2/sync/LocalKeySigner';
import {
  FakeRelay,
  TEST_RELAY as RELAY,
  expenseIntent,
  fakeNetwork,
  groupEvents,
  ingestExpenses,
} from '../helpers/marmotHarness';

function persistentClient(relay: FakeRelay, sk: Uint8Array, clientId: string, dbName: string) {
  const db = new MarmotDatabase(dbName);
  const client = new MarmotClient({
    signer: new LocalKeySigner(sk) as never,
    network: fakeNetwork(relay),
    clientId,
    ...marmotStores(db),
  });
  return { db, client };
}

describe('IdbKeyValueStore', () => {
  it('stores, lists and clears values per namespace, Uint8Array intact', async () => {
    const db = new MarmotDatabase(`kv-${Math.random()}`);
    const a = new IdbKeyValueStore<Uint8Array>(db, 'a');
    const b = new IdbKeyValueStore<Uint8Array>(db, 'b');
    await a.setItem('k1', new Uint8Array([1, 2, 3]));
    await a.setItem('k2', new Uint8Array([4]));
    await b.setItem('k1', new Uint8Array([9]));

    const got = await a.getItem('k1');
    expect(got).toBeInstanceOf(Uint8Array);
    expect(Array.from(got!)).toEqual([1, 2, 3]);
    expect((await a.keys()).sort()).toEqual(['k1', 'k2']);

    await a.removeItem('k2');
    expect(await a.getItem('k2')).toBeNull();
    await a.clear();
    expect(await a.keys()).toEqual([]);
    expect(Array.from((await b.getItem('k1'))!)).toEqual([9]);
    db.close();
  });
});

describe('Marmot groups survive an app reload', () => {
  it('a reloaded device still decrypts new messages and can send', async () => {
    const relay = new FakeRelay();
    const dbName = `alice-${Math.random()}`;
    const aliceSk = generateSecretKey();
    const alicePk = getPublicKey(aliceSk);
    const aliceClientId = bytesToHex(randomBytes(32));

    const bobSk = generateSecretKey();
    const bobPk = getPublicKey(bobSk);
    const bob = new MarmotClient({
      signer: new LocalKeySigner(bobSk) as never,
      network: fakeNetwork(relay),
      groupStateStore: new InMemoryKeyValueStore(),
      keyPackageStore: new InMemoryKeyValueStore(),
      ingestStateStore: new InMemoryKeyValueStore(),
      clientId: bytesToHex(randomBytes(32)),
    });

    // Session 1: Alice creates a group and invites Bob, then closes the app.
    const s1 = persistentClient(relay, aliceSk, aliceClientId, dbName);
    await bob.keyPackages.create({ relays: [RELAY] });
    const [bobKp] = relay.query([{ kinds: [30443], authors: [bobPk], limit: 1 }]);
    const created = await s1.client.groups.create('Indiranagar flat', { relays: [RELAY], adminPubkeys: [alicePk] });
    const groupId = created.id;
    await s1.client.groups.invite(groupId, bobKp!);
    s1.db.close();

    await bob.invites.ingestEvents(relay.query([{ kinds: [1059], '#p': [bobPk] }]));
    await bob.invites.decryptGiftWraps();
    const [invite] = await bob.invites.getUnread();
    const { group: bobGroup } = await bob.joinGroupFromWelcome({ welcomeRumor: invite! });

    // Bob records an expense while Alice's app is closed.
    const rent = { id: 'exp-rent', title: 'December rent', amountMinor: 4800000, currency: 'INR', paidBy: bobPk };
    await bob.groups.send(bobGroup.id, expenseIntent(bobPk, rent));

    // Session 2: Alice reopens the app on the same device (new client, same database).
    const s2 = persistentClient(relay, aliceSk, aliceClientId, dbName);
    const ids = (await s2.client.groups.listIds()).map((id) => bytesToHex(id));
    expect(ids).toContain(bytesToHex(groupId));
    const reloaded = await s2.client.groups.get(groupId);
    expect(await ingestExpenses(reloaded, groupEvents(relay, reloaded))).toContainEqual(rent);

    // …and can still send to the group.
    const wifi = { id: 'exp-wifi', title: 'Wi-Fi bill', amountMinor: 99900, currency: 'INR', paidBy: alicePk };
    await s2.client.groups.send(groupId, expenseIntent(alicePk, wifi));
    expect(await ingestExpenses(bobGroup, groupEvents(relay, bobGroup))).toContainEqual(wifi);

    // Control: a device with a fresh, empty database has no such group.
    const other = persistentClient(relay, aliceSk, bytesToHex(randomBytes(32)), `empty-${Math.random()}`);
    expect(await other.client.groups.has(groupId)).toBe(false);
    s2.db.close();
    other.db.close();
  }, 60_000);
});
