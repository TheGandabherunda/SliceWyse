import { SimplePool, type Event as NostrEvent, type EventTemplate, type Filter, type VerifiedEvent } from 'nostr-tools';
import type { NostrNetworkInterface, PublishResponse } from '@internet-privacy/marmot-ts';
import { DEFAULT_RELAYS, relayKey, type RelayHealth } from './relays';

/** The tested relays (see relays.ts); re-exported for older imports. */
export { DEFAULT_RELAYS };

/** How a relay says it wants a sign-in first (NIP-42), in CLOSED and OK messages. */
const AUTH_REQUIRED = 'auth-required:';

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
  /**
   * Signs the relay sign-in event (NIP-42, kind 22242) with the account key. Only used when a
   * relay refuses with "auth-required", never up front: signing in tells the relay which account
   * is connected, and with a signer app each sign-in may need approving.
   */
  signAuth?: (draft: EventTemplate) => Promise<NostrEvent>;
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
  private readonly onauth?: (draft: EventTemplate) => Promise<VerifiedEvent>;
  private trustedRelays: Set<string>;

  constructor(opts: PoolNetworkOptions = {}) {
    const sign = opts.signAuth;
    if (sign) this.onauth = async (draft) => (await sign(draft)) as VerifiedEvent;
    this.pool =
      opts.pool ??
      new SimplePool({
        enablePing: true,
        enableReconnect: true,
        ...(opts.websocketImplementation ? { websocketImplementation: opts.websocketImplementation } : {}),
      });
    this.fallbackRelays = opts.fallbackRelays ?? DEFAULT_RELAYS;
    this.trustedRelays = new Set(this.fallbackRelays.map(relayKey));
    this.requestTimeoutMs = opts.requestTimeoutMs ?? 6000;
    this.publishTimeoutMs = opts.publishTimeoutMs ?? 8000;
    this.health = opts.health;
  }

  /** Only auto-sign NIP-42 challenges for relays the user explicitly configured. */
  private authFor(url: string): ((draft: EventTemplate) => Promise<VerifiedEvent>) | undefined {
    return this.onauth && this.trustedRelays.has(relayKey(url)) ? this.onauth : undefined;
  }

  /** Changes which relays are used when a caller doesn't name any (the Connection settings). */
  setFallbackRelays(relays: string[]): void {
    if (relays.length) {
      this.fallbackRelays = [...relays];
      this.trustedRelays = new Set(relays.map(relayKey));
    }
  }

  async publish(relays: string[], event: NostrEvent): Promise<Record<string, PublishResponse>> {
    const targets = relays.length ? relays : this.fallbackRelays;
    const started = Date.now();
    // With onauth, a trusted relay that refuses with "auth-required" is signed in to and asked again.
    const attempts = targets.map((url) => {
      const auth = this.authFor(url);
      const params = { maxWait: this.publishTimeoutMs, ...(auth ? { onauth: auth } : {}) };
      return this.pool.publish([url], event, params)[0]!.then(
        (value) => {
          this.health?.record(url, true, Date.now() - started);
          return value;
        },
        (reason) => {
          this.health?.record(url, false, Date.now() - started);
          throw reason;
        },
      );
    });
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
          const { events, refused } = await this.queryRelay(url, filter);
          // A relay that wants a sign-in we couldn't give it isn't serving us.
          this.health?.record(url, !refused?.startsWith(AUTH_REQUIRED), Date.now() - started);
          return events;
        } catch {
          this.health?.record(url, connected, Date.now() - started);
          return [] as NostrEvent[];
        }
      }),
    );
    return perRelay.flat();
  }

  /**
   * Asks one relay for everything matching the filter, up to "end of stored events". If the relay
   * refuses because it wants a sign-in (NIP-42), signs in with the account and asks once more.
   */
  private async queryRelay(url: string, filter: Filter): Promise<{ events: NostrEvent[]; refused?: string }> {
    const relay = await this.pool.ensureRelay(url, { connectionTimeout: this.requestTimeoutMs });
    const once = () =>
      new Promise<{ events: NostrEvent[]; refused?: string }>((resolve) => {
        const events: NostrEvent[] = [];
        let done = false;
        const sub = relay.subscribe([filter], {
          eoseTimeout: this.requestTimeoutMs,
          onevent: (e) => events.push(e),
          oneose: () => {
            if (done) return;
            done = true;
            sub.close();
            resolve({ events });
          },
          onclose: (reason) => {
            if (done) return;
            done = true;
            resolve({ events, refused: reason });
          },
        });
      });
    const first = await once();
    const auth = this.authFor(url);
    if (!first.refused?.startsWith(AUTH_REQUIRED) || !auth) return first;
    try {
      await relay.auth(auth);
    } catch {
      return first;
    }
    return once();
  }

  subscription(relays: string[], filters: Filter | Filter[]) {
    const targets = relays.length ? relays : this.fallbackRelays;
    const live = (url: string, filter: Filter, onevent: (e: NostrEvent) => void) => this.liveRelay(url, filter, onevent);
    return {
      subscribe(observer: { next?: (e: NostrEvent) => void; error?: (err: unknown) => void }) {
        const seen = new Set<string>();
        const onevent = (e: NostrEvent) => {
          if (seen.has(e.id)) return;
          seen.add(e.id);
          observer.next?.(e);
        };
        const closers = asArray(filters).flatMap((f) => targets.map((url) => live(url, f, onevent)));
        return { unsubscribe: () => closers.forEach((close) => close()) };
      },
    };
  }

  /**
   * Keeps one live subscription open on one relay. If the relay refuses because it wants a
   * sign-in, signs in and opens it again. The returned function closes whichever one is open.
   */
  private liveRelay(url: string, filter: Filter, onevent: (e: NostrEvent) => void): () => void {
    let stopped = false;
    let current: { close(): void } | undefined;
    void (async () => {
      let relay;
      try {
        relay = await this.pool.ensureRelay(url, { connectionTimeout: this.requestTimeoutMs });
      } catch {
        return;
      }
      const open = (retry: boolean) => {
        if (stopped) return;
        const auth = this.authFor(url);
        current = relay.subscribe([filter], {
          onevent,
          onclose: (reason) => {
            if (stopped || retry || !auth || !reason.startsWith(AUTH_REQUIRED)) return;
            relay.auth(auth).then(
              () => open(true),
              () => undefined,
            );
          },
        });
      };
      open(false);
    })();
    return () => {
      stopped = true;
      current?.close();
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
