/**
 * Account actions from the You and Settings screens: changing your name everywhere, and
 * signing out of this phone.
 */
import { db } from '../infrastructure/db/SliceWyseDatabase';
import { identityService } from '../infrastructure/identity/IdentityService';
import { signerFor } from './sync/accountSigner';
import { currentSync, startSync, stopSync } from './sync/syncRuntime';
import { saveNameToNostrProfile } from './nostrProfile';

export interface NameChangeResult {
  /** Groups told about the new name (or queued to be, if offline). */
  groups: number;
  /** Whether the public Nostr profile now has the name; a reason when it couldn't be updated. */
  nostr: 'saved' | 'unchanged' | { failed: string };
}

/**
 * Saves the new name on this phone, tells every group (they update on their next sync), and
 * updates the name on the person's public Nostr profile, keeping the rest of that profile.
 */
export async function changeMyName(name: string): Promise<NameChangeResult> {
  await identityService.updateDisplayName(name);
  const identity = await identityService.getCurrentIdentity();
  if (!identity) throw new Error('Not signed in');

  const sync = currentSync() ?? (await startSync());
  const groups = sync ? await sync.shareDisplayName(name) : 0;

  let nostr: NameChangeResult['nostr'];
  const signer = signerFor(identity);
  if (!signer) nostr = { failed: 'Your signer isn’t available right now.' };
  else {
    try {
      nostr = await saveNameToNostrProfile(identity.pubkey, name, signer);
    } catch (e) {
      nostr = { failed: e instanceof Error ? e.message : 'Couldn’t update your Nostr profile.' };
    }
  }
  return { groups, nostr };
}

/** Things signing out would lose for good, so the screen can warn about them first. */
export async function signOutRisks(pubkey: string): Promise<{ keyOnlyHere: boolean; unsent: number }> {
  const identity = await db.identities.get(pubkey);
  const sync = currentSync();
  return { keyOnlyHere: !!identity?.secretKey, unsent: sync ? await sync.unsentCount() : 0 };
}

/**
 * Removes this account and everything it synced from this phone. Groups and their history stay
 * with the other members; signing back in later needs a backup (or the signer app) and a new
 * invite from someone in each group.
 */
export async function signOut(pubkey: string): Promise<void> {
  stopSync();
  await db.transaction('rw', [db.identities, db.groups, db.members, db.expenses, db.settlements, db.events, db.payment_details], async () => {
    await Promise.all([
      db.identities.clear(),
      db.groups.clear(),
      db.members.clear(),
      db.expenses.clear(),
      db.settlements.clear(),
      db.events.clear(),
      db.payment_details.clear(),
    ]);
  });
  // The encrypted groups' keys and sync state live in their own database per account.
  await deleteDatabase(`slicewyse-marmot-${pubkey}`);
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith('slicewyse.') && key !== 'slicewyse.appearance' && key !== 'slicewyse.installCardDismissed') {
      localStorage.removeItem(key);
    }
  }
}

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(name);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}
