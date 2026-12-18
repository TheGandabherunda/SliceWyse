/**
 * Which relays the app uses, and how it tells working ones from failing ones.
 *
 * The defaults were each checked to accept and give back every kind SliceWyse uses (join
 * requests, invites, group messages, joining details, short-link invite details) without
 * signing in. Dropped: relay.damus.io and relay.nostr.net (won't hand invites to readers who
 * haven't signed in), nostr.oxtr.dev (refused everything).
 */

export const DEFAULT_RELAYS = [
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://offchain.pub',
  'wss://nostr.mom',
  'wss://relay.snort.social',
];

/** Checked the same way; used to replace a default that stops working. */
export const SPARE_RELAYS = ['wss://nostr.bitcoiner.social'];

export const MIN_RELAYS = 2;
export const MAX_RELAYS = 10;

const STORAGE_KEY = 'slicewyse.relays.v1';

export type RelayUrlResult = { ok: true; url: string } | { ok: false; problem: string };
export type RelayListResult = { ok: true; list: string[] } | { ok: false; problem: string };

/** Tidies what someone typed into a relay address: adds wss://, lower-cases the host, drops a trailing slash. */
export function normalizeRelayUrl(input: string): RelayUrlResult {
  let text = input.trim();
  if (!text) return { ok: false, problem: 'Enter a relay address, like relay.example.com' };
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `wss://${text}`;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, problem: 'That isn’t a relay address. It looks like wss://relay.example.com' };
  }
  if (url.protocol !== 'wss:') return { ok: false, problem: 'Only secure relays (wss://) can be used.' };
  if (!url.hostname || /\s/.test(input.trim()) || url.username || url.password || url.search || url.hash) {
    return { ok: false, problem: 'That isn’t a relay address. It looks like wss://relay.example.com' };
  }
  const path = url.pathname.replace(/\/+$/, '');
  const port = url.port ? `:${url.port}` : '';
  return { ok: true, url: `wss://${url.hostname.toLowerCase()}${port}${path}` };
}

function validList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const list: string[] = [];
  for (const v of value) {
    if (typeof v !== 'string') return null;
    const n = normalizeRelayUrl(v);
    if (!n.ok || !v.startsWith('wss://')) return null;
    if (!list.includes(n.url)) list.push(n.url);
  }
  return list.length >= MIN_RELAYS && list.length <= MAX_RELAYS ? list : null;
}

/** The relays this phone uses: what you saved, or the defaults. */
export function loadRelays(storage: Storage = localStorage): string[] {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (raw) return validList(JSON.parse(raw)) ?? [...DEFAULT_RELAYS];
  } catch {
    /* broken: use the defaults */
  }
  return [...DEFAULT_RELAYS];
}

export function saveRelays(list: string[], storage: Storage = localStorage): void {
  const checked = validList(list);
  if (!checked) throw new Error('Invalid relay list');
  storage.setItem(STORAGE_KEY, JSON.stringify(checked));
}

export function resetRelays(storage: Storage = localStorage): void {
  storage.removeItem(STORAGE_KEY);
}

export function addRelay(list: readonly string[], input: string): RelayListResult {
  const n = normalizeRelayUrl(input);
  if (!n.ok) return n;
  if (list.includes(n.url)) return { ok: false, problem: 'That relay is already in the list.' };
  if (list.length >= MAX_RELAYS) return { ok: false, problem: `You can use up to ${MAX_RELAYS} relays.` };
  return { ok: true, list: [...list, n.url] };
}

export function removeRelay(list: readonly string[], url: string): RelayListResult {
  if (!list.includes(url)) return { ok: true, list: [...list] };
  if (list.length <= MIN_RELAYS) return { ok: false, problem: `Keep at least ${MIN_RELAYS} relays so your groups stay reachable.` };
  return { ok: true, list: list.filter((u) => u !== url) };
}

// ---------- health ----------

export type RelayStatus = 'unknown' | 'working' | 'slow' | 'unreachable';

/** Slower than this counts as slow. */
export const SLOW_MS = 3000;
/** This many failures in a row counts as unreachable. */
export const FAILURES_FOR_UNREACHABLE = 3;

interface Entry {
  lastOk: boolean;
  lastMs: number;
  failuresInRow: number;
  failingSince: number | null;
  checkedAt: number;
}

const FAILING_KEY = 'slicewyse.relayFailingSince.v1';

/**
 * One spelling per relay, so 'wss://nos.lol' (our lists) and 'wss://nos.lol/' (the encryption
 * library tidies addresses with the browser's URL rules, which add a slash) count as the same.
 */
export function relayKey(url: string): string {
  const n = normalizeRelayUrl(url);
  return n.ok ? n.url : url.trim().toLowerCase().replace(/\/+$/, '');
}

/**
 * What the app has seen from each relay lately. When a relay started failing is kept on the
 * phone (if given storage), so "failing for 3 days" survives the app being closed.
 */
export class RelayHealth {
  private entries = new Map<string, Entry>();
  private listeners = new Set<() => void>();
  private failing: Record<string, number> = {};

  constructor(private readonly storage?: Storage) {
    try {
      const raw = storage?.getItem(FAILING_KEY);
      const parsed = raw ? (JSON.parse(raw) as unknown) : null;
      if (parsed && typeof parsed === 'object') {
        for (const [url, at] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof at === 'number') this.failing[relayKey(url)] = at;
        }
      }
    } catch {
      /* start fresh */
    }
  }

  record(address: string, ok: boolean, ms: number, at: number = Date.now()): void {
    const url = relayKey(address);
    const prev = this.entries.get(url);
    const failuresInRow = ok ? 0 : (prev?.failuresInRow ?? 0) + 1;
    const failingSince = ok ? null : (prev?.failingSince ?? this.failing[url] ?? at);
    this.entries.set(url, { lastOk: ok, lastMs: ms, failuresInRow, failingSince, checkedAt: at });
    const before = this.failing[url];
    if (failingSince === null) delete this.failing[url];
    else this.failing[url] = failingSince;
    if (before !== this.failing[url]) {
      try {
        this.storage?.setItem(FAILING_KEY, JSON.stringify(this.failing));
      } catch {
        /* storage full or unavailable: keep it in memory */
      }
    }
    for (const l of this.listeners) l();
  }

  status(url: string): RelayStatus {
    const e = this.entries.get(relayKey(url));
    if (!e) return 'unknown';
    if (e.failuresInRow >= FAILURES_FOR_UNREACHABLE) return 'unreachable';
    // A recent failure or two, after working: still counts as working until it fails 3 times.
    if (!e.lastOk) return 'working';
    return e.lastMs > SLOW_MS ? 'slow' : 'working';
  }

  /** When it started failing (this run of failures), or null if its last try worked. */
  failingSince(url: string): number | null {
    const key = relayKey(url);
    const e = this.entries.get(key);
    if (e) return e.failingSince;
    return this.failing[key] ?? null;
  }

  lastMs(url: string): number | null {
    const e = this.entries.get(relayKey(url));
    return e && e.lastOk ? e.lastMs : null;
  }

  /** Whether its last try worked; null before the first try. */
  lastOk(url: string): boolean | null {
    return this.entries.get(relayKey(url))?.lastOk ?? null;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

/** One record for the whole app. */
export const relayHealth = new RelayHealth(typeof localStorage !== 'undefined' ? localStorage : undefined);

// ---------- retrying ----------

/** After this many failed rounds in a row, the app says it can't reach the servers. */
export const CANT_REACH_AFTER = 3;

const BASE_RETRY_MS = 15_000;
const MAX_RETRY_MS = 15 * 60_000;

/** How long to wait before the next round, after `failedRounds` failed rounds in a row. */
export function retryDelayMs(failedRounds: number): number {
  return Math.min(BASE_RETRY_MS * 2 ** Math.max(0, failedRounds), MAX_RETRY_MS);
}

// ---------- moving groups ----------

/** A relay a group uses that has been failing this long gets replaced. */
export const REPLACE_AFTER_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * The relays a group should use: drops ones failing for 3 days or more (keeping at least
 * MIN_RELAYS), then tops up from this phone's working list up to its size. Returns null
 * when nothing needs to change.
 */
export function plannedGroupRelays(
  current: readonly string[],
  mine: readonly string[],
  health: Pick<RelayHealth, 'failingSince'>,
  now: number = Date.now(),
): string[] | null {
  const dead = (u: string) => {
    const since = health.failingSince(u);
    return since !== null && now - since >= REPLACE_AFTER_MS;
  };
  // Compare by one spelling per relay ('wss://nos.lol' and 'wss://nos.lol/' are the same).
  const has = (list: readonly string[], u: string) => list.some((x) => relayKey(x) === relayKey(u));
  let keep = current.filter((u) => !dead(u));
  if (keep.length < MIN_RELAYS) keep = [...current].sort((a, b) => Number(dead(a)) - Number(dead(b))).slice(0, MIN_RELAYS);
  const target = Math.max(current.length, Math.min(mine.length, DEFAULT_RELAYS.length));
  const extras: string[] = [];
  for (const u of [...mine, ...SPARE_RELAYS]) {
    if (!has(keep, u) && !has(extras, u) && !dead(u)) extras.push(u);
  }
  const next = [...keep, ...extras].slice(0, Math.max(target, keep.length));
  const same = next.length === current.length && next.every((u) => has(current, u));
  return same ? null : next;
}
