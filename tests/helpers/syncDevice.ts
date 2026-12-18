/** A simulated phone running MarmotSync against a shared in-memory relay. */
import 'fake-indexeddb/auto';
import { InMemoryKeyValueStore } from '@internet-privacy/marmot-ts/extra';
import { generateSecretKey, getPublicKey } from 'nostr-tools';
import { bytesToHex, hexToBytes, randomBytes } from '@noble/hashes/utils.js';
import { MarmotSync, type MarmotStores } from '../../src/v2/sync/MarmotSync';
import { localSigner } from '../../src/v2/sync/signers';
import { MarmotDatabase, marmotStores } from '../../src/v2/sync/IdbKeyValueStore';
import { MemoryGroupStore } from './memoryGroupStore';
import type { Avatar } from '../../src/domain/value-objects/Avatar';
import type { RelayHealth } from '../../src/v2/sync/relays';
import { parseInvite, type InviteLinkData } from '../../src/v2/sync/invites';
import { FakeRelay, TEST_RELAY, fakeNetwork } from './marmotHarness';

export interface Device {
  name: string;
  sync: MarmotSync;
  records: MemoryGroupStore;
  /** The account key, so a test can restore the same account on another "phone". */
  secretKeyHex: string;
  /** Same identity and storage, fresh app session (as after closing and reopening). */
  reopen(): Device;
}

/**
 * The shared relay as one phone sees it while some events (ids in `hidden`) haven't reached
 * it yet — how two phones end up acting on the group at the same moment without seeing
 * each other's change.
 */
function hidingNetwork(relay: FakeRelay, hidden: Set<string>) {
  const base = fakeNetwork(relay);
  return {
    ...base,
    async request(relays: string[], filters: unknown) {
      const events = (await base.request(relays, filters as never)) as { id: string }[];
      return events.filter((e) => !hidden.has(e.id));
    },
  } as typeof base;
}

/** The shared relay as a phone sees it, with a switch that cuts it off (airplane mode). */
function switchableNetwork(base: ReturnType<typeof fakeNetwork>, offline: { value: boolean }) {
  return {
    ...base,
    async publish(relays: string[], event: unknown) {
      if (offline.value) return Object.fromEntries(relays.map((r) => [r, { from: r, ok: false, message: 'offline' }]));
      return base.publish(relays, event as never);
    },
    async request(relays: string[], filters: unknown) {
      if (offline.value) return [];
      return base.request(relays, filters as never);
    },
  } as typeof base;
}

/**
 * Shared test clock for every simulated phone. Move it forward to let members whose turn to
 * let a newcomer in comes later (see ADMIT_TURN_MS) act. Only ever moves forward.
 */
export const testClock = { offsetMs: 0 };
export function advanceClock(ms: number): void {
  testClock.offsetMs += ms;
}

/**
 * The invite behind a link, as a joining phone gets it: a long link carries it, a short link's
 * details are looked up on the relays. Throws with the reason if it can't be read.
 */
export async function inviteFrom(joiner: Device, link: string): Promise<InviteLinkData> {
  const parsed = parseInvite(link);
  if (!parsed.ok) throw new Error(parsed.problem);
  if (parsed.kind === 'full') return parsed.invite;
  const found = await joiner.sync.lookUpInvite(parsed.secret);
  if (!found.ok) throw new Error(`invite details ${found.reason}`);
  return found.invite;
}

export function makeDevice(
  relay: FakeRelay,
  name: string,
  opts: {
    persistent?: boolean;
    secretKeyHex?: string;
    hidden?: Set<string>;
    offline?: { value: boolean };
    avatar?: Avatar | null;
    /** The relays this phone uses (default: the one test relay). The fake relay ignores names. */
    relays?: string[];
    health?: Pick<RelayHealth, 'failingSince'>;
  } = {},
): Device {
  const secretKeyHex = opts.secretKeyHex ?? bytesToHex(generateSecretKey());
  const pubkey = getPublicKey(hexToBytes(secretKeyHex));
  const clientId = bytesToHex(randomBytes(32));
  const records = new MemoryGroupStore();
  const state = new InMemoryKeyValueStore<unknown>();
  const db = opts.persistent ? new MarmotDatabase(`dev-${name}-${Math.random()}`) : null;
  const memoryStores: MarmotStores = {
    groupStateStore: new InMemoryKeyValueStore(),
    keyPackageStore: new InMemoryKeyValueStore(),
    inviteStore: new InMemoryKeyValueStore(),
    ingestStateStore: new InMemoryKeyValueStore(),
  };

  const build = (): Device => {
    const sync = new MarmotSync({
      signer: localSigner(secretKeyHex),
      pubkey,
      displayName: name,
      avatar: opts.avatar ?? null,
      network: opts.offline
        ? switchableNetwork(fakeNetwork(relay), opts.offline)
        : opts.hidden
          ? hidingNetwork(relay, opts.hidden)
          : fakeNetwork(relay),
      relays: opts.relays ?? [TEST_RELAY],
      health: opts.health,
      clientId,
      stores: db ? (marmotStores(db) as unknown as MarmotStores) : memoryStores,
      groupStore: records,
      state,
      now: () => Date.now() + testClock.offsetMs,
    });
    return { name, sync, records, secretKeyHex, reopen: build };
  };
  return build();
}
