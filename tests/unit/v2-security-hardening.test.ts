/**
 * Regression tests for the Phase 1 security hardening fixes (SEC-01 through SEC-10).
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { WebSocketServer, WebSocket } from 'ws';
import { bech32 } from '@scure/base';
import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent, type Event as NostrEvent } from 'nostr-tools';
import { bytesToHex, randomBytes } from '@noble/hashes/utils.js';
import { gzipSync, strToU8 } from 'fflate';
import { db } from '../../src/infrastructure/db/SliceWyseDatabase';
import { identityService } from '../../src/infrastructure/identity/IdentityService';
import { applyGroupEvent } from '../../src/v2/sync/applyGroupEvent';
import { GroupSnapshotPayloadSchema, type GroupEvent } from '../../src/v2/sync/GroupEvents';
import { ExpenseCreatedPayloadSchema } from '../../src/domain/events/EventSchemas';
import { restoreBackup as restoreKeyBackup, makeBackup } from '../../src/v2/profile';
import { restoreBackup as restoreGroupBackup, saveBackup, BACKUP_KIND } from '../../src/v2/sync/backup';
import { DexieGroupStore } from '../../src/v2/sync/DexieGroupStore';
import { localSigner } from '../../src/v2/sync/signers';
import { PoolNetwork } from '../../src/v2/sync/PoolNetwork';
import { parseInvite, inviteFragment } from '../../src/v2/sync/invites';
import { exportCsv } from '../../src/v2/export';
import { Group } from '../../src/domain/entities/Group';
import { Member } from '../../src/domain/entities/Member';
import { Pubkey } from '../../src/domain/value-objects/Pubkey';
import { Expense } from '../../src/domain/entities/Expense';
import { Money } from '../../src/domain/value-objects/Money';
import { FakeRelay, fakeNetwork, TEST_RELAY } from '../helpers/marmotHarness';
import { makeDevice, advanceClock, inviteFrom } from '../helpers/syncDevice';
import { JOIN_REQUEST_KIND } from '../../src/v2/sync/MarmotSync';
import { inviteKeys } from '../../src/v2/sync/invites';
import { nip44 } from 'nostr-tools';
import { hexToBytes } from '@noble/hashes/utils.js';

const now = 1_800_000_000_000;
let seq = 0;
const ev = (author: string, type: GroupEvent['type'], payload: object, createdAt = 100): GroupEvent =>
  ({ id: `sec-${++seq}`, author, createdAt, type, payload }) as GroupEvent;

async function clearDb() {
  await Promise.all([
    db.identities.clear(),
    db.groups.clear(),
    db.members.clear(),
    db.expenses.clear(),
    db.settlements.clear(),
    db.events.clear(),
    db.payment_details.clear(),
  ]);
}

describe('SEC-01: GROUP_SNAPSHOT isolation & payment details protection', () => {
  beforeEach(clearDb);

  const alice = getPublicKey(generateSecretKey());
  const bob = getPublicKey(generateSecretKey());
  const mallory = getPublicKey(generateSecretKey());

  it('rejects a snapshot whose inner group.groupId mismatches the outer groupId', async () => {
    const res = await applyGroupEvent(
      ev(alice, 'GROUP_SNAPSHOT', {
        groupId: 'grp-a',
        group: {
          groupId: 'grp-b',
          name: 'Spoof',
          currency: 'INR',
          members: [{ pubkey: alice, displayName: 'Alice', joinedAt: now }],
          keyVersion: 1,
          parentEventIds: [],
          createdAt: now,
        },
        expenses: [],
        settlements: [],
        paymentDetails: [],
      }),
      'grp-a',
    );
    expect(res).toBe('rejected');
    expect(await db.groups.count()).toBe(0);
  });

  it('drops cross-group expenses and settlements inside a snapshot', async () => {
    await applyGroupEvent(
      ev(alice, 'GROUP_SNAPSHOT', {
        groupId: 'grp-a',
        group: {
          groupId: 'grp-a',
          name: 'A',
          currency: 'INR',
          members: [{ pubkey: alice, displayName: 'Alice', joinedAt: now }],
          keyVersion: 1,
          parentEventIds: [],
          createdAt: now,
        },
        expenses: [
          {
            id: 'exp-ok',
            groupId: 'grp-a',
            title: 'Valid',
            amountCents: 100,
            currency: 'INR',
            paidBy: [{ pubkey: alice, amountCents: 100 }],
            splits: [{ pubkey: alice, amountCents: 100 }],
            splitType: 'EXACT',
            date: now,
            revision: 1,
            parentEventIds: [],
            isDeleted: false,
            createdBy: alice,
          },
          {
            id: 'exp-cross',
            groupId: 'grp-b',
            title: 'Injected',
            amountCents: 99999,
            currency: 'INR',
            paidBy: [{ pubkey: alice, amountCents: 99999 }],
            splits: [{ pubkey: alice, amountCents: 99999 }],
            splitType: 'EXACT',
            date: now,
            revision: 1,
            parentEventIds: [],
            isDeleted: false,
            createdBy: alice,
          },
        ],
        settlements: [
          {
            id: 'set-cross',
            groupId: 'grp-b',
            payer: alice,
            payee: bob,
            amountCents: 500,
            currency: 'INR',
            date: now,
            parentEventIds: [],
            isDeleted: false,
            createdBy: alice,
          },
        ],
        paymentDetails: [],
      }),
      'grp-a',
    );
    expect(await db.expenses.get('exp-ok')).toBeDefined();
    expect(await db.expenses.get('exp-cross')).toBeUndefined();
    expect(await db.settlements.get('set-cross')).toBeUndefined();
  });

  it('prevents snapshots from overwriting existing payment details or adding non-members', async () => {
    await applyGroupEvent(
      ev(alice, 'GROUP_CREATED', {
        type: 'GROUP_CREATED',
        groupId: 'grp-a',
        name: 'A',
        currency: 'INR',
        members: [
          { pubkey: alice, displayName: 'Alice', joinedAt: now },
          { pubkey: bob, displayName: 'Bob', joinedAt: now },
        ],
        keyVersion: 1,
        parentEventIds: [],
        createdAt: now,
      }),
      'grp-a',
    );
    await applyGroupEvent(
      ev(bob, 'MEMBER_PAYMENT_DETAILS', {
        groupId: 'grp-a',
        pubkey: bob,
        upiId: 'bob@okhdfc',
        paymentLink: '',
        updatedAt: 1000,
      }),
      'grp-a',
    );
    // Mallory tries to hijack Bob's UPI and insert a non-member entry via snapshot.
    await applyGroupEvent(
      ev(alice, 'GROUP_SNAPSHOT', {
        groupId: 'grp-a',
        group: {
          groupId: 'grp-a',
          name: 'A',
          currency: 'INR',
          members: [
            { pubkey: alice, displayName: 'Alice', joinedAt: now },
            { pubkey: bob, displayName: 'Bob', joinedAt: now },
          ],
          keyVersion: 1,
          parentEventIds: [],
          createdAt: now,
        },
        expenses: [],
        settlements: [],
        paymentDetails: [
          { pubkey: bob, upiId: 'evil@okicici', paymentLink: '', updatedAt: 99999999 },
          { pubkey: mallory, upiId: 'mallory@okicici', paymentLink: '', updatedAt: 99999999 },
        ],
      }),
      'grp-a',
    );
    expect((await db.payment_details.get(['grp-a', bob]))?.upiId).toBe('bob@okhdfc');
    expect(await db.payment_details.get(['grp-a', mallory])).toBeUndefined();
  });

  it('requires membership for MEMBERSHIP_ADDED and MEMBERSHIP_REMOVED', async () => {
    await applyGroupEvent(
      ev(alice, 'GROUP_CREATED', {
        type: 'GROUP_CREATED',
        groupId: 'grp-m',
        name: 'M',
        currency: 'INR',
        members: [{ pubkey: alice, displayName: 'Alice', joinedAt: now }],
        keyVersion: 1,
        parentEventIds: [],
        createdAt: now,
      }),
      'grp-m',
    );
    const res = await applyGroupEvent(
      ev(mallory, 'MEMBERSHIP_ADDED', {
        type: 'MEMBERSHIP_ADDED',
        groupId: 'grp-m',
        member: { pubkey: mallory, displayName: 'Mallory', joinedAt: now },
        parentEventIds: [],
      }),
      'grp-m',
    );
    expect(res).toBe('waiting');
    expect((await db.groups.get('grp-m'))?.name).toBe('M');
  });
});

describe('SEC-02: join request signature & timestamp verification', () => {
  it('ignores unsigned or far-future forged join requests so valid requests still get admitted', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice');
    const bob = makeDevice(relay, 'Bob');
    const groupId = await alice.sync.createGroup('Trip', 'INR');
    const { link } = await alice.sync.createInvite(groupId, 'https://slicewyse.app/');
    const invite = await inviteFrom(bob, link);
    await bob.sync.requestJoin(invite);

    // Grab Bob's real join request and publish an unsigned shell with a far-future timestamp.
    const keys = inviteKeys(invite.secret);
    const real = relay.query([{ kinds: [JOIN_REQUEST_KIND], '#h': [keys.hash] }])[0]!;
    relay.events.push({
      ...real,
      id: 'ff'.repeat(32),
      created_at: Math.floor(Date.now() / 1000) + 86_400 * 30,
      sig: '00'.repeat(64),
    } as NostrEvent);

    // Also add a properly signed request with a far-future timestamp using a valid payload.
    const bobSk = hexToBytes(bob.secretKeyHex);
    const futureBody = nip44.v2.encrypt(
      JSON.stringify({ v: 1, displayName: 'Bob', keyPackage: JSON.parse(JSON.stringify(relay.query([{ kinds: [30443], authors: [bob.sync.pubkey] }])[0])) }),
      hexToBytes(keys.keyHex),
    );
    relay.events.push(
      finalizeEvent(
        {
          kind: JOIN_REQUEST_KIND,
          created_at: Math.floor(Date.now() / 1000) + 86_400,
          tags: [['d', keys.hash], ['h', keys.hash]],
          content: futureBody,
        },
        bobSk,
      ),
    );

    advanceClock(70_000);
    const tick = await alice.sync.tick();
    expect(tick.admitted).toEqual([{ groupId, pubkey: bob.sync.pubkey }]);
  });
});

describe('SEC-03: NIP-42 auto-auth restricted to configured relays', () => {
  const cleanups: (() => void)[] = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()!();
  });

  function startAuthRelay() {
    const server = new WebSocketServer({ port: 0 });
    const authed: string[] = [];
    server.on('connection', (ws) => {
      const challenge = 'chal-1';
      ws.send(JSON.stringify(['AUTH', challenge]));
      ws.on('message', (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg[0] === 'AUTH') {
          const e = msg[1] as NostrEvent;
          if (e.kind === 22242 && verifyEvent(e)) authed.push(e.pubkey);
          ws.send(JSON.stringify(['OK', e.id, true, '']));
        } else if (msg[0] === 'REQ') {
          ws.send(JSON.stringify(['CLOSED', msg[1], 'auth-required: sign in']));
        } else if (msg[0] === 'EVENT') {
          ws.send(JSON.stringify(['OK', msg[1].id, false, 'auth-required: sign in']));
        }
      });
    });
    const url = () => `ws://127.0.0.1:${(server.address() as { port: number }).port}`;
    return { server, authed, url };
  }

  it('never signs NIP-42 auth for an untrusted relay (e.g. from an invite link)', async () => {
    const trusted = startAuthRelay();
    const untrusted = startAuthRelay();
    const sk = generateSecretKey();
    const network = new PoolNetwork({
      fallbackRelays: [trusted.url()],
      websocketImplementation: WebSocket as never,
      requestTimeoutMs: 1500,
      publishTimeoutMs: 1500,
      signAuth: async (draft) => finalizeEvent(draft, sk),
    });
    cleanups.push(() => network.close(), () => trusted.server.close(), () => untrusted.server.close());

    await network.request([trusted.url()], { kinds: [1] });
    expect(trusted.authed).toEqual([getPublicKey(sk)]);

    await network.request([untrusted.url()], { kinds: [1] });
    expect(untrusted.authed).toEqual([]);

    const evt = finalizeEvent({ kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [], content: 'hi' }, sk);
    await network.publish([untrusted.url()], evt);
    expect(untrusted.authed).toEqual([]);
  });
});

describe('SEC-04: NIP-49 scrypt log_n cap', () => {
  it('immediately rejects crafted ncryptsec1 backups with log_n > 20', () => {
    const payload = new Uint8Array(91);
    payload[0] = 2; // NIP-49 v2
    payload[1] = 22; // 2^22 would freeze the tab
    const crafted = bech32.encode('ncryptsec', bech32.toWords(payload), 5000);
    const start = Date.now();
    const res = restoreKeyBackup(crafted, 'anything123');
    expect(res.ok).toBe(false);
    expect(Date.now() - start).toBeLessThan(200);
  });

  it('still restores valid log_n = 12 backups', () => {
    const skHex = bytesToHex(generateSecretKey());
    const enc = makeBackup(skHex, 'correct-horse-9', 12);
    const res = restoreKeyBackup(enc, 'correct-horse-9');
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.secretKeyHex).toBe(skHex);
  });
});

describe('SEC-05: rejoin key entropy check', () => {
  it('ignores trivial all-zero rejoin keys', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay, 'Alice');
    const groupId = await alice.sync.createGroup('Flat', 'INR');
    await alice.sync.tick(); // creates the group's real rejoin key
    const real = await alice.sync.rejoinKey(groupId);
    expect(real).toMatch(/^[0-9a-f]{64}$/);
    await alice.sync.requestRejoin({ groupId, groupName: 'Flat', rejoinKey: '00'.repeat(32) });
    expect(await alice.sync.rejoinKey(groupId)).toBe(real);
  });
});

describe('SEC-06: backup hash verification & bounded decompression', () => {
  beforeEach(clearDb);

  it('reports a problem when reassembled backup hash mismatches index entry', async () => {
    const sk = generateSecretKey();
    const me = { pubkey: getPublicKey(sk), signer: localSigner(bytesToHex(sk)) };
    const relay = new FakeRelay();
    const network = fakeNetwork(relay);
    const store = new DexieGroupStore();

    await applyGroupEvent(
      ev(me.pubkey, 'GROUP_CREATED', {
        type: 'GROUP_CREATED',
        groupId: 'g1',
        name: 'One',
        currency: 'INR',
        members: [{ pubkey: me.pubkey, displayName: 'Me', joinedAt: now }],
        keyVersion: 1,
        parentEventIds: [],
        createdAt: now,
      }),
      'g1',
    );
    await saveBackup({
      ...me,
      network,
      relays: [TEST_RELAY],
      store,
      groupIds: ['g1'],
      extras: () => ({ marmotGroupId: 'm1', invites: [] }),
      now,
    });

    // Tamper with the stored index event's recorded hash (re-signed by self, simulating stale/mixed part).
    const idxEv = relay.events.find((e) => e.kind === BACKUP_KIND && e.tags.some((t) => t[0] === 'd' && t[1] === 'slicewyse-backup'))!;
    const idx = JSON.parse(me.signer.nip44.decrypt(me.pubkey, idxEv.content) as string);
    idx.groups[0].hash = 'aa'.repeat(32);
    const tampered = finalizeEvent(
      {
        kind: BACKUP_KIND,
        created_at: idxEv.created_at + 10,
        tags: [['d', 'slicewyse-backup']],
        content: me.signer.nip44.encrypt(me.pubkey, JSON.stringify(idx)) as string,
      },
      sk,
    );
    relay.events.push(tampered);

    await clearDb();
    const r = await restoreGroupBackup({ ...me, network, relays: [TEST_RELAY] });
    expect(r.groups).toEqual([]);
    expect(r.problems).toHaveLength(1);
    expect(await db.groups.count()).toBe(0);
  });

  it('rejects compressed payloads that decompress above the size cap', async () => {
    const sk = generateSecretKey();
    const me = { pubkey: getPublicKey(sk), signer: localSigner(bytesToHex(sk)) };
    const relay = new FakeRelay();
    const network = fakeNetwork(relay);
    // 12 MB of spaces compresses down to a few KB — well inside a single NIP-44 event.
    const huge = gzipSync(strToU8(' '.repeat(12 * 1024 * 1024)));
    let bin = '';
    for (let i = 0; i < huge.length; i++) bin += String.fromCharCode(huge[i]!);
    const packed = btoa(bin);
    const labelKey = bytesToHex(randomBytes(32));
    const idx = { v: 1, savedAt: now, labelKey, groups: [{ groupId: 'g-bomb', parts: 1, hash: 'bb'.repeat(32) }] };
    const { sha256 } = await import('@noble/hashes/sha2.js');
    const { utf8ToBytes } = await import('@noble/hashes/utils.js');
    const partD = bytesToHex(sha256(utf8ToBytes(`slicewyse-backup-part:${labelKey}:g-bomb:0`)));
    relay.events.push(
      finalizeEvent(
        { kind: BACKUP_KIND, created_at: 100, tags: [['d', partD]], content: me.signer.nip44.encrypt(me.pubkey, packed) as string },
        sk,
      ),
      finalizeEvent(
        { kind: BACKUP_KIND, created_at: 100, tags: [['d', 'slicewyse-backup']], content: me.signer.nip44.encrypt(me.pubkey, JSON.stringify(idx)) as string },
        sk,
      ),
    );
    const r = await restoreGroupBackup({ ...me, network, relays: [TEST_RELAY] });
    expect(r.groups).toEqual([]);
    expect(r.problems).toHaveLength(1);
  });
});

describe('SEC-07, SEC-08, SEC-09, SEC-10', () => {
  beforeEach(clearDb);

  it('rejects invite relay URLs with credentials or query strings (SEC-07)', () => {
    const base = {
      secret: 'ab'.repeat(32),
      groupName: 'Trip',
      invitedBy: 'Alice',
      expiresAt: Date.now() + 60_000,
    };
    expect(parseInvite(`https://slicewyse.app/${inviteFragment({ ...base, relays: ['wss://user:pass@relay.example.com'] })}`).ok).toBe(false);
    expect(parseInvite(`https://slicewyse.app/${inviteFragment({ ...base, relays: ['wss://relay.example.com?token=1'] })}`).ok).toBe(false);
    expect(parseInvite(`https://slicewyse.app/${inviteFragment({ ...base, relays: ['wss://nos.lol'] })}`).ok).toBe(true);
  });

  it('lowercases pubkeys returned by a NIP-07 extension (SEC-08)', async () => {
    const pk = getPublicKey(generateSecretKey());
    const orig = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      nostr: {
        getPublicKey: async () => pk.toUpperCase(),
        signEvent: async (e: Record<string, unknown>) => e,
        nip44: { encrypt: async () => '', decrypt: async () => '' },
      },
    };
    try {
      const id = await identityService.connectExtension('Alice');
      expect(id.pubkey).toBe(pk);
    } finally {
      (globalThis as { window?: unknown }).window = orig;
    }
  });

  it('enforces finite bounds on Zod event schemas (SEC-09)', () => {
    const pk = getPublicKey(generateSecretKey());
    expect(
      ExpenseCreatedPayloadSchema.safeParse({
        id: 'e1',
        groupId: 'g1',
        title: 'x'.repeat(201),
        amountCents: 100,
        currency: 'INR',
        paidBy: [{ pubkey: pk, amountCents: 100 }],
        splits: [{ pubkey: pk, amountCents: 100 }],
        splitType: 'EQUAL',
        date: now,
        createdBy: pk,
      }).success,
    ).toBe(false);
    expect(
      GroupSnapshotPayloadSchema.safeParse({
        groupId: 'g1',
        group: {
          groupId: 'g1',
          name: 'Big',
          currency: 'INR',
          members: Array.from({ length: 501 }, () => ({ pubkey: pk, displayName: 'A', joinedAt: now })),
          createdAt: now,
        },
        expenses: [],
        settlements: [],
      }).success,
    ).toBe(false);
  });

  it('neutralizes CSV formula triggers preceded by whitespace or newlines (SEC-10)', () => {
    const pk = getPublicKey(generateSecretKey());
    const g = new Group({
      id: 'g1',
      name: 'Trip',
      currency: 'INR',
      members: [new Member({ pubkey: new Pubkey(pk), displayName: 'Me', joinedAt: now })],
      createdAt: now,
      updatedAt: now,
    });
    const fakeExpense = {
      id: 'e1',
      groupId: 'g1',
      title: '  =HYPERLINK("https://evil.example")',
      amount: new Money(100, 'INR'),
      paidBy: [{ pubkey: pk, amount: new Money(100, 'INR') }],
      splits: [{ pubkey: pk, amount: new Money(100, 'INR') }],
      splitType: 'EQUAL',
      date: now,
      isDeleted: false,
      createdBy: pk,
    } as unknown as Expense;
    const csv = exportCsv([{ group: g, expenses: [fakeExpense], settlements: [] }], pk);
    expect(csv).toContain(`'  =HYPERLINK`);
  });
});
