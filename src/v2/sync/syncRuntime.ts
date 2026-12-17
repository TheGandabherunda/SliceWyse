/**
 * Starts the encrypted sync for the signed-in person and keeps it running while the app
 * is open: catches up every few seconds and whenever the app comes back to the screen.
 */
import { InMemoryKeyValueStore } from '@internet-privacy/marmot-ts/extra';
import { bytesToHex, randomBytes } from '@noble/hashes/utils.js';
import { db } from '../../infrastructure/db/SliceWyseDatabase';
import { DEFAULT_RELAYS, PoolNetwork } from './PoolNetwork';
import { IdbKeyValueStore, MarmotDatabase, marmotStores } from './IdbKeyValueStore';
import { DexieGroupStore } from './DexieGroupStore';
import { MarmotSync, type MarmotStores, type TickResult } from './MarmotSync';
import { signerFor } from './accountSigner';

export type SyncStatus = 'off' | 'starting' | 'up-to-date' | 'syncing' | 'offline';

type Listener = (status: SyncStatus, last?: TickResult) => void;

let sync: MarmotSync | null = null;
/** Shared while starting, so two callers at once never create two sync engines. */
let starting: Promise<MarmotSync | null> | null = null;
let status: SyncStatus = 'off';
let timer: ReturnType<typeof setInterval> | null = null;
let openDb: MarmotDatabase | null = null;
const listeners = new Set<Listener>();
const onVisible = () => {
  if (document.visibilityState === 'visible') void syncNow();
};
const onOnline = () => void syncNow();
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

/** Runs one catch-up round now. Never throws; reports trouble through the status. */
export async function syncNow(): Promise<TickResult | null> {
  if (!sync) return null;
  setStatus('syncing');
  try {
    const result = await sync.tick();
    setStatus('up-to-date', result);
    return result;
  } catch (e) {
    console.warn('SliceWyse: sync round failed', e);
    setStatus(navigator.onLine ? 'up-to-date' : 'offline');
    return null;
  }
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
  return DEFAULT_RELAYS;
}

async function start(): Promise<MarmotSync | null> {
  const identity = await db.identities.where({ isCurrent: 1 }).first();
  if (!identity) return null;
  const signer = signerFor(identity);
  if (!signer) return null;

  setStatus('starting');
  const relays = relaysToUse();
  const marmotDb = new MarmotDatabase(`slicewyse-marmot-${identity.pubkey}`);
  openDb = marmotDb;
  sync = new MarmotSync({
    signer,
    pubkey: identity.pubkey,
    displayName: identity.displayName,
    avatar: identity.avatar ?? null,
    network: new PoolNetwork({ fallbackRelays: relays }),
    relays,
    clientId: clientIdFor(identity.pubkey),
    stores: marmotStores(marmotDb) as unknown as MarmotStores,
    groupStore: new DexieGroupStore(),
    state: navigator.storage ? new IdbKeyValueStore<unknown>(marmotDb, 'syncState') : new InMemoryKeyValueStore<unknown>(),
  });

  sync.ensureReachable().catch((e) => console.warn('SliceWyse: could not publish joining details yet', e));
  void syncNow();
  timer = setInterval(() => void syncNow(), 15_000);
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  return sync;
}

/** Stops syncing and closes this account's encrypted store (so it can be deleted on sign-out). */
export function stopSync(): void {
  if (timer) clearInterval(timer);
  timer = null;
  document.removeEventListener('visibilitychange', onVisible);
  window.removeEventListener('online', onOnline);
  window.removeEventListener('offline', onOffline);
  sync = null;
  starting = null;
  openDb?.close();
  openDb = null;
  setStatus('off');
}
