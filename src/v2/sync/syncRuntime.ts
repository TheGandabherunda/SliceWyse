/**
 * Starts the encrypted sync for the signed-in person and keeps it running while the app
 * is open: catches up every few seconds and whenever the app comes back to the screen.
 */
import { InMemoryKeyValueStore } from '@internet-privacy/marmot-ts/extra';
import { bytesToHex, randomBytes } from '@noble/hashes/utils.js';
import { db } from '../../infrastructure/db/SliceWyseDatabase';
import { PoolNetwork } from './PoolNetwork';
import { CANT_REACH_AFTER, loadRelays, relayHealth, retryDelayMs, saveRelays } from './relays';
import { IdbKeyValueStore, MarmotDatabase, marmotStores } from './IdbKeyValueStore';
import { DexieGroupStore } from './DexieGroupStore';
import { MarmotSync, type MarmotStores, type TickResult } from './MarmotSync';
import { signerFor } from './accountSigner';

/** 'unreachable': online, but no relay has answered for a few rounds. */
export type SyncStatus = 'off' | 'starting' | 'up-to-date' | 'syncing' | 'offline' | 'unreachable';

type Listener = (status: SyncStatus, last?: TickResult) => void;

let sync: MarmotSync | null = null;
/** Shared while starting, so two callers at once never create two sync engines. */
let starting: Promise<MarmotSync | null> | null = null;
let status: SyncStatus = 'off';
let timer: ReturnType<typeof setTimeout> | null = null;
let openDb: MarmotDatabase | null = null;
let network: PoolNetwork | null = null;
let relays: string[] = [];
/** Rounds in a row where no relay answered; retries slow down as this grows. */
let failedRounds = 0;
const listeners = new Set<Listener>();
const onVisible = () => {
  if (document.visibilityState === 'visible') void syncNow();
};
const onOnline = () => retryNow();
const onOffline = () => setStatus('offline');

function setStatus(next: SyncStatus, last?: TickResult) {
  status = next;
  for (const l of listeners) l(next, last);
}

export function onSyncChange(listener: Listener): () => void {
  listeners.add(listener);
  listener(status);
  return () => listeners.delete(listener);
}

export function currentSync(): MarmotSync | null {
  return sync;
}

/** A stable id for this browser, kept across reloads (Marmot needs one per device). */
function clientIdFor(pubkey: string): string {
  const key = `slicewyse.clientId.${pubkey}`;
  let id = localStorage.getItem(key);
  if (!id) {
    id = bytesToHex(randomBytes(32));
    localStorage.setItem(key, id);
  }
  return id;
}

/** Runs the next round after a wait that grows while relays can't be reached. */
function scheduleNext() {
  if (timer) clearTimeout(timer);
  timer = sync ? setTimeout(() => void syncNow(), retryDelayMs(failedRounds)) : null;
}

/** Runs one catch-up round now. Never throws; reports trouble through the status. */
export async function syncNow(): Promise<TickResult | null> {
  if (!sync) return null;
  setStatus('syncing');
  let result: TickResult | null = null;
  try {
    result = await sync.tick();
  } catch (e) {
    console.warn('SliceWyse: sync round failed', e);
  }
  // A round counts as failed when it threw or when not one relay answered.
  const reached = relays.some((u) => relayHealth.lastOk(u) === true);
  if (result && reached) {
    failedRounds = 0;
    setStatus('up-to-date', result);
  } else {
    failedRounds++;
    if (!navigator.onLine) setStatus('offline');
    else setStatus(failedRounds >= CANT_REACH_AFTER ? 'unreachable' : 'up-to-date', result ?? undefined);
  }
  scheduleNext();
  return result;
}

/** Tries again straight away and goes back to quick retries (the Retry button, coming back online). */
export function retryNow(): void {
  failedRounds = 0;
  void syncNow();
}

/** The relays this phone uses. */
export function currentRelays(): string[] {
  return relays.length ? [...relays] : loadRelays();
}

/** Saves a new relay list and starts using it straight away. */
export function setRelays(list: string[]): void {
  saveRelays(list);
  relays = loadRelays();
  network?.setFallbackRelays(relays);
  sync?.setRelays(relays);
  retryNow();
}

/**
 * Starts sync for the current identity. Only identities whose key lives on this device can
 * use encrypted groups for now; browser-extension sign-ins get them in a later update.
 */
export function startSync(): Promise<MarmotSync | null> {
  if (sync) return Promise.resolve(sync);
  if (!starting) {
    starting = start().finally(() => {
      starting = null;
    });
  }
  return starting;
}

/** Dev only: ?relay=ws://localhost:7777 uses that relay instead of the public ones. */
function relaysToUse(): string[] {
  if (import.meta.env.DEV) {
    const override = new URLSearchParams(location.search).get('relay');
    if (override) return [override];
  }
  return loadRelays();
}

async function start(): Promise<MarmotSync | null> {
  const identity = await db.identities.where({ isCurrent: 1 }).first();
  if (!identity) return null;
  const signer = signerFor(identity);
  if (!signer) return null;

  setStatus('starting');
  relays = relaysToUse();
  failedRounds = 0;
  const marmotDb = new MarmotDatabase(`slicewyse-marmot-${identity.pubkey}`);
  openDb = marmotDb;
  network = new PoolNetwork({ fallbackRelays: relays, health: relayHealth });
  sync = new MarmotSync({
    signer,
    pubkey: identity.pubkey,
    displayName: identity.displayName,
    avatar: identity.avatar ?? null,
    network,
    relays,
    health: relayHealth,
    clientId: clientIdFor(identity.pubkey),
    stores: marmotStores(marmotDb) as unknown as MarmotStores,
    groupStore: new DexieGroupStore(),
    state: navigator.storage ? new IdbKeyValueStore<unknown>(marmotDb, 'syncState') : new InMemoryKeyValueStore<unknown>(),
  });

  sync.ensureReachable().catch((e) => console.warn('SliceWyse: could not publish joining details yet', e));
  void syncNow();
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  return sync;
}

/** Stops syncing and closes this account's encrypted store (so it can be deleted on sign-out). */
export function stopSync(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  network = null;
  failedRounds = 0;
  document.removeEventListener('visibilitychange', onVisible);
  window.removeEventListener('online', onOnline);
  window.removeEventListener('offline', onOffline);
  sync = null;
  starting = null;
  openDb?.close();
  openDb = null;
  setStatus('off');
}
