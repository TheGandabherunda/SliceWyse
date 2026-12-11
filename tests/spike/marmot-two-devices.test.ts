/**
 * Spike: prove two independent devices can share an encrypted SliceWyse group
 * over a Nostr relay using Marmot (MLS). No mocks inside the library — only the
 * relay is simulated in memory.
 */
import { describe, it, expect } from 'vitest';
import {
  MarmotClient,
  createApplicationMessageIntent,
  deserializeApplicationData,
  type NostrNetworkInterface,
  type MarmotGroup,
} from '@internet-privacy/marmot-ts';
import { InMemoryKeyValueStore } from '@internet-privacy/marmot-ts/extra';
import {
  finalizeEvent,
  generateSecretKey,
  getEventHash,
  getPublicKey,
  matchFilters,
  nip44,
  type Event as NostrEvent,
  type Filter,
} from 'nostr-tools';
import { bytesToHex, randomBytes } from '@noble/hashes/utils.js';

const RELAY = 'wss://relay.test';
const EXPENSE_KIND = 31500;

class FakeRelay {
  events: NostrEvent[] = [];
  private subs = new Set<{ filters: Filter[]; next: (e: NostrEvent) => void }>();

  publish(event: NostrEvent) {
    if (!this.events.some((e) => e.id === event.id)) this.events.push(event);
    for (const sub of this.subs) {
      if (matchFilters(sub.filters, event)) queueMicrotask(() => sub.next(event));
    }
  }

  query(filters: Filter[]): NostrEvent[] {
    const out: NostrEvent[] = [];
    for (const f of filters) {
      let hits = this.events.filter((e) => matchFilters([f], e));
      hits.sort((a, b) => b.created_at - a.created_at);
      if (f.limit !== undefined) hits = hits.slice(0, f.limit);
      for (const h of hits) if (!out.includes(h)) out.push(h);
    }
    return out;
  }

  subscribe(filters: Filter[], next: (e: NostrEvent) => void) {
    const sub = { filters, next };
    this.subs.add(sub);
    for (const e of this.query(filters.map((f) => ({ ...f, limit: undefined })))) {
      queueMicrotask(() => next(e));
    }
    return () => this.subs.delete(sub);
  }
}

function networkFor(relay: FakeRelay): NostrNetworkInterface {
  const asArray = (f: Filter | Filter[]) => (Array.isArray(f) ? f : [f]);
  return {
    async publish(relays, event) {
      relay.publish(event as NostrEvent);
      return Object.fromEntries(relays.map((r) => [r, { from: r, ok: true }]));
    },
    async request(_relays, filters) {
      return relay.query(asArray(filters as Filter | Filter[]));
    },
    subscription(_relays, filters) {
      return {
        subscribe(observer) {
          const stop = relay.subscribe(asArray(filters as Filter | Filter[]), (e) => observer.next?.(e));
          return { unsubscribe: () => void stop() };
        },
      };
    },
    async getUserInboxRelays() {
      return [RELAY];
    },
  } as NostrNetworkInterface;
}

function signerFor(sk: Uint8Array) {
  const pk = getPublicKey(sk);
  const ck = (peer: string) => nip44.v2.utils.getConversationKey(sk, peer);
  return {
    getPublicKey: () => pk,
    signEvent: (draft: { kind: number; tags: string[][]; content: string; created_at: number }) =>
      finalizeEvent(draft, sk),
    nip44: {
      encrypt: (peer: string, plaintext: string) => nip44.v2.encrypt(plaintext, ck(peer)),
      decrypt: (peer: string, ciphertext: string) => nip44.v2.decrypt(ciphertext, ck(peer)),
    },
  };
}

function makeDevice(relay: FakeRelay) {
  const sk = generateSecretKey();
  const pubkey = getPublicKey(sk);
  const client = new MarmotClient({
    signer: signerFor(sk) as never,
    network: networkFor(relay),
    groupStateStore: new InMemoryKeyValueStore(),
    keyPackageStore: new InMemoryKeyValueStore(),
    ingestStateStore: new InMemoryKeyValueStore(),
    clientId: bytesToHex(randomBytes(32)),
  });
  return { pubkey, client };
}

function expenseRumor(pubkey: string, expense: Record<string, unknown>) {
  const rumor = {
    kind: EXPENSE_KIND,
    pubkey,
    created_at: Math.floor(Date.now() / 1000),
    tags: [['t', 'expense']],
    content: JSON.stringify(expense),
  };
  return { ...rumor, id: getEventHash(rumor) };
}

/** Pull this group's kind-445 events from the relay into the group and collect decrypted expenses. */
async function receive(group: MarmotGroup, relay: FakeRelay) {
  const received: Record<string, unknown>[] = [];
  const onMessage = (data: Uint8Array) => {
    const rumor = deserializeApplicationData(data);
    if (rumor.kind === EXPENSE_KIND) received.push(JSON.parse(rumor.content));
  };
  group.on('applicationMessage', onMessage);
  const h = bytesToHex(group.groupData.nostrGroupId);
  const events = relay.query([{ kinds: [445], '#h': [h] }]).reverse();
  for await (const _ of group.ingest(events)) {
    /* drain dispositions */
  }
  group.off('applicationMessage', onMessage);
  return received;
}

describe('Marmot spike: two devices share an encrypted group', () => {
  it('creates a group, invites, joins and exchanges expenses both ways', async () => {
    const relay = new FakeRelay();
    const alice = makeDevice(relay);
    const bob = makeDevice(relay);

    // Bob publishes a key package so others can invite him (works while Alice is offline).
    await bob.client.keyPackages.create({ relays: [RELAY] });
    const [bobKp] = relay.query([{ kinds: [30443], authors: [bob.pubkey], limit: 1 }]);
    expect(bobKp, 'Bob key package on relay').toBeTruthy();

    // Alice creates the group and invites Bob.
    const aliceGroup = await alice.client.groups.create('Goa, December', {
      description: 'SliceWyse spike',
      relays: [RELAY],
      adminPubkeys: [alice.pubkey],
    });
    await alice.client.groups.invite(aliceGroup.id, bobKp!);

    // Bob later fetches his gift-wrapped Welcome from the relay and joins.
    const wraps = relay.query([{ kinds: [1059], '#p': [bob.pubkey] }]);
    expect(wraps.length, 'gift-wrapped welcome for Bob').toBeGreaterThan(0);
    await bob.client.invites.ingestEvents(wraps);
    await bob.client.invites.decryptGiftWraps();
    const [invite] = await bob.client.invites.getUnread();
    expect(invite, 'Bob has an unread invite').toBeTruthy();
    const { group: bobGroup } = await bob.client.joinGroupFromWelcome({ welcomeRumor: invite! });
    expect(bytesToHex(bobGroup.groupData.nostrGroupId)).toBe(bytesToHex(aliceGroup.groupData.nostrGroupId));

    // Alice records an expense; Bob decrypts it.
    const dinner = { id: 'exp-1', title: 'Seafood at Britto’s', amountMinor: 486000, currency: 'INR', paidBy: alice.pubkey };
    await alice.client.groups.send(aliceGroup.id, createApplicationMessageIntent(expenseRumor(alice.pubkey, dinner)));
    const bobSaw = await receive(bobGroup, relay);
    expect(bobSaw).toContainEqual(dinner);

    // Bob records one back; Alice decrypts it.
    const scooters = { id: 'exp-2', title: 'Scooter rentals', amountMinor: 240000, currency: 'INR', paidBy: bob.pubkey };
    await bob.client.groups.send(bobGroup.id, createApplicationMessageIntent(expenseRumor(bob.pubkey, scooters)));
    const aliceSaw = await receive(aliceGroup, relay);
    expect(aliceSaw).toContainEqual(scooters);

    // Nothing on the relay reveals the expense in plain text.
    const raw = JSON.stringify(relay.events);
    expect(raw).not.toContain('Britto');
    expect(raw).not.toContain('Scooter');
  }, 60_000);
});
