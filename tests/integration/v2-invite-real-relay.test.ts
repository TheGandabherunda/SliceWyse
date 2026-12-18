/**
 * Invite → join → expense through MarmotSync over a REAL public relay, no browser.
 * Opt-in (network): RUN_RELAY_TESTS=1 RELAYS=wss://nos.lol npx vitest run tests/integration/v2-invite-real-relay.test.ts
 * Prints what each side does every round, so a stall shows where it happens.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, afterAll } from 'vitest';
import WebSocket from 'ws';
import { InMemoryKeyValueStore } from '@internet-privacy/marmot-ts/extra';
import { generateSecretKey, getPublicKey } from 'nostr-tools';
import { bytesToHex, randomBytes } from '@noble/hashes/utils.js';
import { MarmotSync } from '../../src/v2/sync/MarmotSync';
import { PoolNetwork } from '../../src/v2/sync/PoolNetwork';
import { localSigner } from '../../src/v2/sync/signers';
import { parseInvite } from '../../src/v2/sync/invites';
import { MemoryGroupStore } from '../helpers/memoryGroupStore';

const enabled = process.env.RUN_RELAY_TESTS === '1';
const RELAYS = (process.env.RELAYS ?? 'wss://nos.lol').split(',');

describe.skipIf(!enabled)('invite and join over a real relay', () => {
  const networks: PoolNetwork[] = [];
  afterAll(() => networks.forEach((n) => n.close()));

  function device(name: string) {
    const sk = bytesToHex(generateSecretKey());
    const network = new PoolNetwork({ fallbackRelays: RELAYS, websocketImplementation: WebSocket as never });
    networks.push(network);
    const records = new MemoryGroupStore();
    const sync = new MarmotSync({
      signer: localSigner(sk),
      pubkey: getPublicKey(Buffer.from(sk, 'hex')),
      displayName: name,
      network,
      relays: RELAYS,
      clientId: bytesToHex(randomBytes(32)),
      stores: {
        groupStateStore: new InMemoryKeyValueStore(),
        keyPackageStore: new InMemoryKeyValueStore(),
        inviteStore: new InMemoryKeyValueStore(),
        ingestStateStore: new InMemoryKeyValueStore(),
      },
      groupStore: records,
      state: new InMemoryKeyValueStore<unknown>(),
    });
    return { name, sync, records };
  }

  it('Bob joins Alice’s group and sees her expense', async () => {
    const alice = device('Alice');
    const bob = device('Bob');
    const log = (who: string, what: unknown) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${who}: ${JSON.stringify(what)}`);

    const groupId = await alice.sync.createGroup('Relay trip', 'INR');
    await alice.sync.send(groupId, 'EXPENSE_CREATED', {
      id: `exp_${bytesToHex(randomBytes(4))}`,
      groupId,
      title: 'Villa deposit',
      amountCents: 240000,
      currency: 'INR',
      paidBy: [{ pubkey: alice.sync.pubkey, amountCents: 240000 }],
      splits: [{ pubkey: alice.sync.pubkey, amountCents: 240000 }],
      splitType: 'EXACT',
      date: Date.now(),
      createdBy: alice.sync.pubkey,
      parentEventIds: [],
    });
    const { link, published } = await alice.sync.createInvite(groupId, 'https://slicewyse.app/');
    const parsed = parseInvite(link);
    if (!parsed.ok) throw new Error(parsed.problem);
    log('Alice', { created: groupId.slice(0, 12), link: link.length, published, invites: (await alice.sync.invites()).length });

    // A short link: Bob looks its details up on the real relay, as the join screen does.
    let invite = parsed.kind === 'full' ? parsed.invite : null;
    if (parsed.kind === 'short') {
      const found = await bob.sync.lookUpInvite(parsed.secret);
      log('Bob', { lookedUp: found.ok ? found.invite.groupName : found.reason });
      if (!found.ok) throw new Error(`invite details ${found.reason}`);
      invite = found.invite;
    }
    await bob.sync.requestJoin(invite!);
    log('Bob', { asked: (await bob.sync.pendingJoins()).map((p) => p.hash.slice(0, 8)) });

    let joined = false;
    for (let round = 1; round <= 8 && !joined; round++) {
      await new Promise((r) => setTimeout(r, 3000));
      log('Alice tick', await alice.sync.tick());
      log('Bob tick', await bob.sync.tick());
      joined = bob.records.groups.has(groupId);
    }
    expect(joined, 'Bob got into the group').toBe(true);
    expect(bob.records.expenseTitles(groupId)).toContain('Villa deposit');
  }, 180_000);
});
