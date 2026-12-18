/**
 * Relays: which ones the app uses, adding and removing your own, telling working from failing
 * ones, and slowing retries down when none can be reached.
 */
import { describe, it, expect } from 'vitest';
import {
  DEFAULT_RELAYS,
  SPARE_RELAYS,
  MIN_RELAYS,
  normalizeRelayUrl,
  loadRelays,
  saveRelays,
  addRelay,
  removeRelay,
  RelayHealth,
  retryDelayMs,
  CANT_REACH_AFTER,
  plannedGroupRelays,
  REPLACE_AFTER_MS,
} from '../../src/v2/sync/relays';

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

describe('the relay list', () => {
  it('uses five tested relays from different operators, with a spare', () => {
    expect(DEFAULT_RELAYS).toEqual([
      'wss://nos.lol',
      'wss://relay.primal.net',
      'wss://offchain.pub',
      'wss://nostr.mom',
      'wss://relay.snort.social',
    ]);
    expect(SPARE_RELAYS).toEqual(['wss://nostr.bitcoiner.social']);
    expect(new Set(DEFAULT_RELAYS.map((u) => new URL(u).hostname)).size).toBe(5);
  });

  it('starts with the defaults and remembers your changes', () => {
    const s = memoryStorage();
    expect(loadRelays(s)).toEqual(DEFAULT_RELAYS);
    saveRelays(['wss://nos.lol', 'wss://my.relay.example'], s);
    expect(loadRelays(s)).toEqual(['wss://nos.lol', 'wss://my.relay.example']);
  });

  it('falls back to the defaults if what was saved is broken or too short', () => {
    const s = memoryStorage();
    s.setItem('slicewyse.relays.v1', 'not json');
    expect(loadRelays(s)).toEqual(DEFAULT_RELAYS);
    s.setItem('slicewyse.relays.v1', JSON.stringify(['wss://nos.lol']));
    expect(loadRelays(s)).toEqual(DEFAULT_RELAYS);
    s.setItem('slicewyse.relays.v1', JSON.stringify(['https://nos.lol', 'javascript:alert(1)']));
    expect(loadRelays(s)).toEqual(DEFAULT_RELAYS);
  });
});

describe('adding your own relay', () => {
  it('tidies what you type', () => {
    expect(normalizeRelayUrl('my.relay.example')).toEqual({ ok: true, url: 'wss://my.relay.example' });
    expect(normalizeRelayUrl('  WSS://My.Relay.Example/  ')).toEqual({ ok: true, url: 'wss://my.relay.example' });
    expect(normalizeRelayUrl('wss://relay.example/inbox/')).toEqual({ ok: true, url: 'wss://relay.example/inbox' });
  });

  it('refuses anything that is not a secure relay address', () => {
    for (const bad of ['', 'ws://insecure.example', 'https://site.example', 'javascript:alert(1)', 'wss://', 'wss://a b.example', 'wss://user:pw@relay.example']) {
      expect(normalizeRelayUrl(bad).ok, bad).toBe(false);
    }
  });

  it('adds a new one and refuses duplicates', () => {
    const r = addRelay(DEFAULT_RELAYS, 'my.relay.example');
    expect(r.ok && r.list.at(-1)).toBe('wss://my.relay.example');
    const dup = addRelay(DEFAULT_RELAYS, 'NOS.LOL');
    expect(dup).toMatchObject({ ok: false });
    if (!dup.ok) expect(dup.problem).toMatch(/already/i);
  });

  it('caps the list so the app stays fast', () => {
    let list = [...DEFAULT_RELAYS];
    for (let i = 0; i < 10; i++) {
      const r = addRelay(list, `wss://r${i}.example`);
      if (r.ok) list = r.list;
    }
    expect(list.length).toBe(10);
    expect(addRelay(list, 'wss://one-more.example').ok).toBe(false);
  });
});

describe('removing a relay', () => {
  it('removes one, but always keeps at least two', () => {
    const r = removeRelay(DEFAULT_RELAYS, 'wss://nostr.mom');
    expect(r.ok && r.list).toEqual(DEFAULT_RELAYS.filter((u) => u !== 'wss://nostr.mom'));
    const two = ['wss://nos.lol', 'wss://offchain.pub'];
    const refused = removeRelay(two, 'wss://nos.lol');
    expect(MIN_RELAYS).toBe(2);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.problem).toMatch(/at least 2/i);
  });
});

describe('relay health', () => {
  const url = 'wss://nos.lol';
  const t0 = 1_800_000_000_000;

  it('is unknown before the first try', () => {
    expect(new RelayHealth().status(url)).toBe('unknown');
  });

  it('is working when it answers quickly, slow when it takes a while', () => {
    const h = new RelayHealth();
    h.record(url, true, 400, t0);
    expect(h.status(url)).toBe('working');
    h.record(url, true, 4500, t0 + 1);
    expect(h.status(url)).toBe('slow');
  });

  it('is unreachable after three failures in a row, and recovers on the next success', () => {
    const h = new RelayHealth();
    h.record(url, true, 300, t0);
    h.record(url, false, 0, t0 + 1000);
    h.record(url, false, 0, t0 + 2000);
    expect(h.status(url)).toBe('working');
    h.record(url, false, 0, t0 + 3000);
    expect(h.status(url)).toBe('unreachable');
    expect(h.failingSince(url)).toBe(t0 + 1000);
    h.record(url, true, 300, t0 + 4000);
    expect(h.status(url)).toBe('working');
    expect(h.failingSince(url)).toBeNull();
  });

  it('keeps each relay separate', () => {
    const h = new RelayHealth();
    for (let i = 0; i < 3; i++) h.record('wss://a.example', false, 0, t0 + i);
    h.record('wss://b.example', true, 200, t0);
    expect(h.status('wss://a.example')).toBe('unreachable');
    expect(h.status('wss://b.example')).toBe('working');
  });
});

describe('retrying when nothing can be reached', () => {
  it('starts every 15 seconds and slows to every 15 minutes', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 20].map(retryDelayMs)).toEqual([
      15_000, 30_000, 60_000, 120_000, 240_000, 480_000, 900_000, 900_000, 900_000,
    ]);
  });

  it("says it can't reach the servers after three failed rounds", () => {
    expect(CANT_REACH_AFTER).toBe(3);
  });
});

describe('moving a group to working relays', () => {
  const now = 1_800_000_000_000;
  const health = (failing: Record<string, number>) => ({ failingSince: (u: string) => failing[u] ?? null });
  const old = ['wss://nos.lol', 'wss://relay.primal.net', 'wss://offchain.pub'];

  it('adds the new defaults to groups made with the old three', () => {
    expect(plannedGroupRelays(old, DEFAULT_RELAYS, health({}), now)).toEqual(DEFAULT_RELAYS);
  });

  it('leaves a group alone when nothing has changed', () => {
    expect(plannedGroupRelays(DEFAULT_RELAYS, DEFAULT_RELAYS, health({}), now)).toBeNull();
  });

  it('replaces a relay that has failed for 3 days, not one that failed for a day', () => {
    const day = 24 * 60 * 60 * 1000;
    expect(plannedGroupRelays(DEFAULT_RELAYS, DEFAULT_RELAYS, health({ 'wss://nostr.mom': now - day }), now)).toBeNull();
    const moved = plannedGroupRelays(DEFAULT_RELAYS, DEFAULT_RELAYS, health({ 'wss://nostr.mom': now - REPLACE_AFTER_MS }), now);
    expect(moved).not.toContain('wss://nostr.mom');
    expect(moved).toContain('wss://nostr.bitcoiner.social');
    expect(moved).toHaveLength(5);
  });

  it('never leaves a group with fewer than two relays', () => {
    const allDead = Object.fromEntries(old.map((u) => [u, now - REPLACE_AFTER_MS]));
    const moved = plannedGroupRelays(old, old, health(allDead), now);
    expect(moved!.length).toBeGreaterThanOrEqual(2);
  });
});

describe('remembering failing relays across restarts', () => {
  it('keeps when a relay started failing, and forgets it once it works', () => {
    const s = memoryStorage();
    const t0 = 1_800_000_000_000;
    const a = new RelayHealth(s);
    a.record('wss://nostr.mom', false, 0, t0);
    a.record('wss://nostr.mom', false, 0, t0 + 1000);

    const afterRestart = new RelayHealth(s);
    expect(afterRestart.failingSince('wss://nostr.mom')).toBe(t0);
    afterRestart.record('wss://nostr.mom', false, 0, t0 + 2000);
    expect(afterRestart.failingSince('wss://nostr.mom')).toBe(t0);

    afterRestart.record('wss://nostr.mom', true, 300, t0 + 3000);
    expect(new RelayHealth(s).failingSince('wss://nostr.mom')).toBeNull();
  });
});

describe('relay addresses written two ways', () => {
  // The encryption library tidies addresses with the browser's URL rules, which add a
  // trailing slash: the app records 'wss://nos.lol/' but the settings list says 'wss://nos.lol'.
  it('treats wss://nos.lol and wss://nos.lol/ as the same relay', () => {
    const h = new RelayHealth();
    const t0 = 1_800_000_000_000;
    h.record('wss://nos.lol/', true, 300, t0);
    expect(h.status('wss://nos.lol')).toBe('working');
    expect(h.lastOk('wss://nos.lol')).toBe(true);

    for (let i = 1; i <= 3; i++) h.record('wss://nostr.mom', false, 0, t0 + i);
    expect(h.status('wss://nostr.mom/')).toBe('unreachable');
    expect(h.failingSince('wss://nostr.mom/')).toBe(t0 + 1);
  });

  it('also when the address has a path or capital letters', () => {
    const h = new RelayHealth();
    h.record('WSS://Relay.Example/inbox/', true, 200, 1);
    expect(h.status('wss://relay.example/inbox')).toBe('working');
  });
});

describe('moving groups when addresses are written with a slash', () => {
  it("doesn't move a group whose relays only differ by a trailing slash", () => {
    const slashed = DEFAULT_RELAYS.map((u) => `${u}/`);
    expect(plannedGroupRelays(slashed, DEFAULT_RELAYS, { failingSince: () => null }, 1)).toBeNull();
  });

  it('still replaces a dead relay written with a slash', () => {
    const now = 1_800_000_000_000;
    const slashed = DEFAULT_RELAYS.map((u) => `${u}/`);
    const health = { failingSince: (u: string) => (u.startsWith('wss://nostr.mom') ? now - REPLACE_AFTER_MS : null) };
    const moved = plannedGroupRelays(slashed, DEFAULT_RELAYS, health, now)!;
    expect(moved.some((u) => u.startsWith('wss://nostr.mom'))).toBe(false);
    expect(moved).toContain('wss://nostr.bitcoiner.social');
    expect(moved).toHaveLength(5);
  });
});
