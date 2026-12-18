import { SimplePool, type Event as NostrEvent, type Filter } from 'nostr-tools';
import type { NostrNetworkInterface, PublishResponse } from '@internet-privacy/marmot-ts';
import { DEFAULT_RELAYS, type RelayHealth } from './relays';

/** The tested relays (see relays.ts); re-exported for older imports. */
export { DEFAULT_RELAYS };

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
  /** Records how each relay answered, for the Connection settings and moving groups. */
  health?: RelayHealth;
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
  private fallbackRelays: string[];
  private readonly requestTimeoutMs: number;
  private readonly publishTimeoutMs: number;
  private readonly health?: RelayHealth;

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
    this.health = opts.health;
  }

  /** Changes which relays are used when a caller doesn't name any (the Connection settings). */
  setFallbackRelays(relays: string[]): void {
    if (relays.length) this.fallbackRelays = [...relays];
  }

  async publish(relays: string[], event: NostrEvent): Promise<Record<string, PublishResponse>> {
    const targets = relays.length ? relays : this.fallbackRelays;
    const started = Date.now();
    const attempts = targets.map((url) =>
      this.pool.publish([url], event, { maxWait: this.publishTimeoutMs })[0]!.then(
        (value) => {
          this.health?.record(url, true, Date.now() - started);
          return value;
        },
        (reason) => {
          this.health?.record(url, false, Date.now() - started);
          throw reason;
        },
      ),
    );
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
    const results = await Promise.all(asArray(filters).map((f) => this.queryEach(targets, f)));
    return dedupe(results.flat());
  }

  /**
   * Asks each relay on its own, so one slow or dead relay is recorded as such without holding
   * up the others. A relay that doesn't finish answering in time still counts as reached if it
   * connected; one that can't be connected to at all counts as failed.
   */
  private async queryEach(targets: string[], filter: Filter): Promise<NostrEvent[]> {
    const perRelay = await Promise.all(
      targets.map(async (url) => {
        const started = Date.now();
        let connected = false;
        try {
          await this.pool.ensureRelay(url, { connectionTimeout: this.requestTimeoutMs });
          connected = true;
        } catch {
          this.health?.record(url, false, Date.now() - started);
          return [] as NostrEvent[];
        }
        try {
          const events = await this.pool.querySync([url], filter, { maxWait: this.requestTimeoutMs });
          this.health?.record(url, true, Date.now() - started);
          return events;
        } catch {
          this.health?.record(url, connected, Date.now() - started);
          return [] as NostrEvent[];
        }
      }),
    );
    return perRelay.flat();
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
