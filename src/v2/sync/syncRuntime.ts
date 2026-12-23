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
import type { AccountSigner } from './signers';
import { accountGroupIds, restoreAccountGroups, saveBackup, type AccountGroupsRestored } from './backup';
import { BackupRunner, type BackupStatus } from './backupRunner';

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
    if (result.changedGroups.length || result.joined.length || result.admitted.length) backupRunner?.changed();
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

// ---------------------------------------------------------------- groups saved with the account

let backupRunner: BackupRunner | null = null;
let backupAccount: { pubkey: string; signer: AccountSigner } | null = null;
const backupListeners = new Set<(s: BackupStatus) => void>();
const restoreListeners = new Set<(r: AccountGroupsRestored) => void>();

/**
 * Set once this phone has brought the account's groups back (or found there were none). Until
 * then nothing is saved: a new phone saving its empty list first would overwrite the copy.
 */
const restoredKey = (pubkey: string) => `slicewyse.groups.restored.${pubkey}`;
function groupsRestoredHere(pubkey: string): boolean {
  return localStorage.getItem(restoredKey(pubkey)) === '1';
}

async function saveAccountGroups(): Promise<{ groups: number; stored: boolean }> {
  if (!sync || !network || !backupAccount) return { groups: 0, stored: false };
  const s = sync;
  return saveBackup({
    ...backupAccount,
    network,
    relays,
    store: new DexieGroupStore(),
    groupIds: await accountGroupIds(s),
    extras: (groupId) => s.backupExtras(groupId),
  });
}

/** Something changed on this phone: save the account's groups a little later. */
export function noteGroupChange(): void {
  backupRunner?.changed();
}

/** When the account's groups were last saved (for one quiet line in Settings). */
export function backupStatus(): BackupStatus {
  return backupRunner?.status() ?? { state: 'idle' };
}

export function onBackupChange(listener: (s: BackupStatus) => void): () => void {
  backupListeners.add(listener);
  return () => backupListeners.delete(listener);
}

/** Told once groups come back after signing in, so screens can say so and reload. */
export function onGroupsRestored(listener: (r: AccountGroupsRestored) => void): () => void {
  restoreListeners.add(listener);
  return () => restoreListeners.delete(listener);
}

/**
 * The first time an account starts on this phone: brings its groups back, with nothing for the
 * person to do. Runs again on later starts until it has worked once (it needs the relays).
 */
async function restoreOnFirstStart(s: MarmotSync): Promise<void> {
  if (!network || !backupAccount || groupsRestoredHere(backupAccount.pubkey)) return;
  const account = backupAccount;
  try {
    const r = await restoreAccountGroups({ ...account, network, relays, sync: s });
    // Only mark done if we heard back: "nothing found" while every relay is down isn't an answer.
    const heard = relays.some((u) => relayHealth.lastOk(u) === true);
    if (r.found || heard) localStorage.setItem(restoredKey(account.pubkey), '1');
    if (r.restored) {
      for (const l of restoreListeners) l(r);
      // Save again: rebuilt groups have new ids.
      backupRunner?.changed();
    }
  } catch (e) {
    console.warn('SliceWyse: could not bring groups back yet', e);
  }
}

/** Groups this phone is waiting to be let back into, for the "Reconnecting…" label. */
export async function reconnectingGroups(): Promise<Set<string>> {
  return new Set(sync ? await sync.reconnectingGroupIds() : []);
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
  network = new PoolNetwork({
    fallbackRelays: relays,
    health: relayHealth,
    // Relays that ask for a sign-in (NIP-42) get one, signed with the account key.
    signAuth: async (draft) => signer.signEvent(draft),
  });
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
  backupAccount = { pubkey: identity.pubkey, signer };
  backupRunner = new BackupRunner({
    // Always on; only held back until this phone has brought the account's groups back.
    isOn: () => groupsRestoredHere(identity.pubkey),
    save: () => saveAccountGroups(),
    onStatus: (s) => {
      for (const l of backupListeners) l(s);
    },
  });
  // Groups come back before the first round, so the two never work on a group at once.
  const started = sync;
  void restoreOnFirstStart(started).finally(() => {
    if (sync === started) void syncNow();
  });
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  return sync;
}

/** Stops syncing and closes this account's encrypted store (so it can be deleted on sign-out). */
export function stopSync(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  network?.close();
  network = null;
  failedRounds = 0;
  backupRunner?.stop();
  backupRunner = null;
  backupAccount = null;
  document.removeEventListener('visibilitychange', onVisible);
  window.removeEventListener('online', onOnline);
  window.removeEventListener('offline', onOffline);
  sync = null;
  starting = null;
  openDb?.close();
  openDb = null;
  setStatus('off');
}
