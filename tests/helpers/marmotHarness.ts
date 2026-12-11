/** Shared test helpers for Marmot: an in-memory relay, a network adapter for it, and expense messages. */
import {
  createApplicationMessageIntent,
  deserializeApplicationData,
  type MarmotGroup,
  type NostrNetworkInterface,
} from '@internet-privacy/marmot-ts';
import { getEventHash, matchFilters, type Event as NostrEvent, type Filter } from 'nostr-tools';
import { bytesToHex } from '@noble/hashes/utils.js';

export const TEST_RELAY = 'wss://relay.test';
export const EXPENSE_KIND = 31500;

export class FakeRelay {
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

export function fakeNetwork(relay: FakeRelay): NostrNetworkInterface {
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
      return [TEST_RELAY];
    },
  } as NostrNetworkInterface;
}

export function expenseIntent(pubkey: string, expense: Record<string, unknown>) {
  const rumor = {
    kind: EXPENSE_KIND,
    pubkey,
    created_at: Math.floor(Date.now() / 1000),
    tags: [['t', 'expense']],
    content: JSON.stringify(expense),
  };
  return createApplicationMessageIntent({ ...rumor, id: getEventHash(rumor) });
}

/** Feed a group the given kind-445 events (oldest first) and collect the expenses it decrypts. */
export async function ingestExpenses(group: MarmotGroup, events: NostrEvent[]) {
  const received: Record<string, unknown>[] = [];
  const onMessage = (data: Uint8Array) => {
    const rumor = deserializeApplicationData(data);
    if (rumor.kind === EXPENSE_KIND) received.push(JSON.parse(rumor.content));
  };
  group.on('applicationMessage', onMessage);
  for await (const _ of group.ingest(events)) {
    /* drain dispositions */
  }
  group.off('applicationMessage', onMessage);
  return received;
}

export function groupEvents(relay: FakeRelay, group: MarmotGroup) {
  const h = bytesToHex(group.groupData.nostrGroupId);
  return relay.query([{ kinds: [445], '#h': [h] }]).reverse();
}
