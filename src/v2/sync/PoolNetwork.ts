import { SimplePool, type Event as NostrEvent, type Filter } from 'nostr-tools';
import type { NostrNetworkInterface, PublishResponse } from '@internet-privacy/marmot-ts';

/**
 * Public relays used when a user has not published their own relay list.
 * Each was checked to accept and give back every kind SliceWyse uses (join requests,
 * invites, group messages, joining details) without signing in. relay.damus.io was dropped
 * because it doesn't return invites to readers who haven't signed in.
 */
export const DEFAULT_RELAYS = ['wss://nos.lol', 'wss://relay.primal.net', 'wss://offchain.pub'];

/** Marmot (kind 10050 DM inbox / kind 10051 key-package) and general (kind 10002) relay lists. */
const INBOX_LIST_KINDS = [10050, 10051, 10002];

export interface PoolNetworkOptions {
  pool?: SimplePool;
  /** WebSocket class for non-browser runtimes (tests, Node). Browsers use the global one. */
  websocketImplementation?: typeof WebSocket;
  fallbackRelays?: string[];
  /** How long a one-off request waits for relays before returning what it has. */
  requestTimeoutMs?: number;
  publishTimeoutMs?: number;
}

function asArray(filters: Filter | Filter[]): Filter[] {
  return Array.isArray(filters) ? filters : [filters];
}

function dedupe(events: NostrEvent[]): NostrEvent[] {
  const seen = new Map<string, NostrEvent>();
  for (const e of events) if (!seen.has(e.id)) seen.set(e.id, e);
  return [...seen.values()];
}

/** Picks inbox relays from a user's relay-list events, preferring the most specific list kind. */
export function inboxRelaysFrom(events: NostrEvent[]): string[] {
  for (const kind of INBOX_LIST_KINDS) {
    const latest = events.filter((e) => e.kind === kind).sort((a, b) => b.created_at - a.created_at)[0];
    if (!latest) continue;
    const urls = latest.tags
      .filter((t) => (t[0] === 'relay' || t[0] === 'r') && t[1]?.startsWith('wss://'))
      .filter((t) => kind !== 10002 || t[2] === undefined || t[2] === 'read')
      .map((t) => t[1]!);
    if (urls.length) return [...new Set(urls)];
  }
  return [];
}

/** {@link NostrNetworkInterface} for Marmot on real relays, via nostr-tools' SimplePool. */
export class PoolNetwork implements NostrNetworkInterface {
  readonly pool: SimplePool;
  private readonly fallbackRelays: string[];
  private readonly requestTimeoutMs: number;
  private readonly publishTimeoutMs: number;

  constructor(opts: PoolNetworkOptions = {}) {
    this.pool =
      opts.pool ??
      new SimplePool({
        enablePing: true,
        enableReconnect: true,
        ...(opts.websocketImplementation ? { websocketImplementation: opts.websocketImplementation } : {}),
      });
    this.fallbackRelays = opts.fallbackRelays ?? DEFAULT_RELAYS;
    this.requestTimeoutMs = opts.requestTimeoutMs ?? 6000;
    this.publishTimeoutMs = opts.publishTimeoutMs ?? 8000;
  }

  async publish(relays: string[], event: NostrEvent): Promise<Record<string, PublishResponse>> {
    const targets = relays.length ? relays : this.fallbackRelays;
    const attempts = this.pool.publish(targets, event, { maxWait: this.publishTimeoutMs });
    const settled = await Promise.allSettled(attempts);
    const out: Record<string, PublishResponse> = {};
    settled.forEach((r, i) => {
      const from = targets[i]!;
      out[from] =
        r.status === 'fulfilled'
          ? { from, ok: true, message: r.value }
          : { from, ok: false, message: String((r.reason as Error)?.message ?? r.reason) };
    });
    return out;
  }

  async request(relays: string[], filters: Filter | Filter[]): Promise<NostrEvent[]> {
    const targets = relays.length ? relays : this.fallbackRelays;
    const results = await Promise.all(
      asArray(filters).map((f) => this.pool.querySync(targets, f, { maxWait: this.requestTimeoutMs })),
    );
    return dedupe(results.flat());
  }

  subscription(relays: string[], filters: Filter | Filter[]) {
    const targets = relays.length ? relays : this.fallbackRelays;
    const pool = this.pool;
    return {
      subscribe(observer: { next?: (e: NostrEvent) => void; error?: (err: unknown) => void }) {
        const seen = new Set<string>();
        const closers = asArray(filters).map((f) =>
          pool.subscribeMany(targets, f, {
            onevent(e) {
              if (seen.has(e.id)) return;
              seen.add(e.id);
              observer.next?.(e);
            },
          }),
        );
        return { unsubscribe: () => closers.forEach((c) => c.close()) };
      },
    };
  }

  async getUserInboxRelays(pubkey: string): Promise<string[]> {
    try {
      const lists = await this.request(this.fallbackRelays, { kinds: INBOX_LIST_KINDS, authors: [pubkey] });
      const found = inboxRelaysFrom(lists);
      return found.length ? found : this.fallbackRelays;
    } catch {
      return this.fallbackRelays;
    }
  }

  close(): void {
    this.pool.destroy();
  }
}
