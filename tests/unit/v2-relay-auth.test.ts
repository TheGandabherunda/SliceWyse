import { describe, it, expect, afterEach } from 'vitest';
import { WebSocketServer, WebSocket } from 'ws';
import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent, type Event as NostrEvent } from 'nostr-tools';
import { PoolNetwork } from '../../src/v2/sync/PoolNetwork';

/**
 * A tiny relay that, like relay.nostr.net, refuses reads and writes with "auth-required" until
 * the client signs in (NIP-42): it sends a challenge, and accepts a signed kind 22242 event that
 * names this relay and the challenge.
 */
function authRelay() {
  const server = new WebSocketServer({ port: 0 });
  const stored: NostrEvent[] = [];
  const authed: string[] = [];
  server.on('connection', (ws) => {
    const challenge = Math.random().toString(36).slice(2);
    let who: string | undefined;
    ws.send(JSON.stringify(['AUTH', challenge]));
    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg[0] === 'AUTH') {
        const e = msg[1] as NostrEvent;
        const ok =
          e.kind === 22242 &&
          verifyEvent(e) &&
          e.tags.some((t) => t[0] === 'challenge' && t[1] === challenge) &&
          e.tags.some((t) => t[0] === 'relay');
        if (ok) {
          who = e.pubkey;
          authed.push(e.pubkey);
        }
        ws.send(JSON.stringify(['OK', e.id, ok, ok ? '' : 'invalid: bad auth']));
      } else if (msg[0] === 'REQ') {
        const [, id, filter] = msg;
        if (!who) return ws.send(JSON.stringify(['CLOSED', id, 'auth-required: please sign in']));
        for (const e of stored) if (!filter.kinds || filter.kinds.includes(e.kind)) ws.send(JSON.stringify(['EVENT', id, e]));
        ws.send(JSON.stringify(['EOSE', id]));
      } else if (msg[0] === 'EVENT') {
        const e = msg[1] as NostrEvent;
        if (!who) return ws.send(JSON.stringify(['OK', e.id, false, 'auth-required: please sign in']));
        stored.push(e);
        ws.send(JSON.stringify(['OK', e.id, true, '']));
      }
    });
  });
  const url = () => `ws://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { server, stored, authed, url };
}

const sk = generateSecretKey();
const signAuth = async (draft: Parameters<typeof finalizeEvent>[0]) => finalizeEvent(draft, sk);
const note = (content: string) => finalizeEvent({ kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [], content }, sk);

let cleanup: (() => void)[] = [];
afterEach(() => {
  cleanup.forEach((c) => c());
  cleanup = [];
});

function setup(withSigner: boolean) {
  const relay = authRelay();
  const network = new PoolNetwork({
    fallbackRelays: [relay.url()],
    websocketImplementation: WebSocket as never,
    requestTimeoutMs: 3000,
    publishTimeoutMs: 3000,
    ...(withSigner ? { signAuth } : {}),
  });
  cleanup.push(() => network.close(), () => relay.server.close());
  return { relay, network };
}

describe('relays that ask for a sign-in (NIP-42)', () => {
  it('signs in with the account key, then saves and reads', async () => {
    const { relay, network } = setup(true);
    const sent = note('hello');
    const res = await network.publish([], sent);
    expect(Object.values(res)[0]!.ok).toBe(true);
    expect(relay.stored.map((e) => e.id)).toEqual([sent.id]);
    expect(relay.authed).toEqual([getPublicKey(sk)]);

    const got = await network.request([], { kinds: [1] });
    expect(got.map((e) => e.id)).toEqual([sent.id]);
  });

  it('reads after signing in even when the first thing it does is read', async () => {
    const { relay, network } = setup(true);
    relay.stored.push(note('already there'));
    const got = await network.request([], { kinds: [1] });
    expect(got.map((e) => e.content)).toEqual(['already there']);
  });

  it('keeps a live subscription open after signing in', async () => {
    const { relay, network } = setup(true);
    const seen: string[] = [];
    const sub = network.subscription([], { kinds: [1] }).subscribe({ next: (e) => seen.push(e.content) });
    relay.stored.push(note('stored before'));
    await new Promise((r) => setTimeout(r, 800));
    sub.unsubscribe();
    // Signed in and re-opened: the stored note came through on the second try.
    expect(relay.authed.length).toBeGreaterThan(0);
    expect(seen).toContain('stored before');
  });

  it('without a signer, the relay just refuses and nothing breaks', async () => {
    const { relay, network } = setup(false);
    const res = await network.publish([], note('nope'));
    expect(Object.values(res)[0]!.ok).toBe(false);
    expect(await network.request([], { kinds: [1] })).toEqual([]);
    expect(relay.authed).toEqual([]);
  });
});
