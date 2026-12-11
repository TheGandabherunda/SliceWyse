/**
 * Two-device Marmot flow over REAL public relays. Opt-in (network + public relays):
 *   RUN_RELAY_TESTS=1 npx vitest run tests/integration/v2-real-relay.test.ts
 */
import { describe, it, expect, afterAll } from 'vitest';
import WebSocket from 'ws';
import { MarmotClient } from '@internet-privacy/marmot-ts';
import { InMemoryKeyValueStore } from '@internet-privacy/marmot-ts/extra';
import { generateSecretKey, getPublicKey } from 'nostr-tools';
import { bytesToHex, randomBytes } from '@noble/hashes/utils.js';
import { LocalKeySigner } from '../../src/v2/sync/LocalKeySigner';
import { DEFAULT_RELAYS, PoolNetwork } from '../../src/v2/sync/PoolNetwork';
import { expenseIntent, ingestExpenses } from '../helpers/marmotHarness';

const enabled = process.env.RUN_RELAY_TESTS === '1';
const RELAYS = process.env.RELAYS ? process.env.RELAYS.split(',') : DEFAULT_RELAYS;

async function retry<T>(what: string, fn: () => Promise<T | undefined>, tries = 10, waitMs = 1500): Promise<T> {
  for (let i = 0; i < tries; i++) {
    const v = await fn();
    if (v !== undefined && !(Array.isArray(v) && v.length === 0)) return v;
    await new Promise((r) => setTimeout(r, waitMs));
  }
  throw new Error(`timed out waiting for ${what} on ${RELAYS.join(', ')}`);
}

describe.skipIf(!enabled)('Marmot over real public relays', () => {
  const networks: PoolNetwork[] = [];
  afterAll(() => networks.forEach((n) => n.close()));

  function device() {
    const sk = generateSecretKey();
    const network = new PoolNetwork({ fallbackRelays: RELAYS, websocketImplementation: WebSocket as never });
    networks.push(network);
    const client = new MarmotClient({
      signer: new LocalKeySigner(sk) as never,
      network,
      groupStateStore: new InMemoryKeyValueStore(),
      keyPackageStore: new InMemoryKeyValueStore(),
      ingestStateStore: new InMemoryKeyValueStore(),
      clientId: bytesToHex(randomBytes(32)),
    });
    return { pubkey: getPublicKey(sk), client, network };
  }

  it('invite, join and exchange an expense between two devices', async () => {
    const alice = device();
    const bob = device();

    await bob.client.keyPackages.create({ relays: RELAYS });
    const bobKp = await retry('Bob key package', async () =>
      (await alice.network.request(RELAYS, { kinds: [30443], authors: [bob.pubkey], limit: 1 }))[0],
    );

    const group = await alice.client.groups.create('SliceWyse relay test', { relays: RELAYS, adminPubkeys: [alice.pubkey] });
    await alice.client.groups.invite(group.id, bobKp);

    const wraps = await retry('gift-wrapped welcome', () =>
      bob.network.request(RELAYS, { kinds: [1059], '#p': [bob.pubkey] }),
    );
    await bob.client.invites.ingestEvents(wraps);
    await bob.client.invites.decryptGiftWraps();
    const [invite] = await bob.client.invites.getUnread();
    expect(invite, 'Bob decrypted his invite').toBeTruthy();
    const { group: bobGroup } = await bob.client.joinGroupFromWelcome({ welcomeRumor: invite! });

    const expense = { id: `exp-${bytesToHex(randomBytes(4))}`, title: 'Relay test dinner', amountMinor: 123400, currency: 'INR', paidBy: alice.pubkey };
    await alice.client.groups.send(group.id, expenseIntent(alice.pubkey, expense));

    const h = bytesToHex(group.groupData.nostrGroupId);
    const received = await retry('expense on Bob device', async () => {
      const events = await bob.network.request(RELAYS, { kinds: [445], '#h': [h] });
      events.sort((a, b) => a.created_at - b.created_at);
      const got = await ingestExpenses(bobGroup, events);
      return got.length ? got : undefined;
    });
    expect(received).toContainEqual(expense);
  }, 120_000);
});
