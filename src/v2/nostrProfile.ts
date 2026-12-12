/**
 * Saves the person's name to their public Nostr profile (kind 0) so other Nostr apps show it too.
 *
 * A profile is one whole record and each save replaces the last one, so we always fetch the
 * newest copy first and change only the name. Anything else in it (bio, picture, website,
 * Lightning address, verified name…) is kept exactly as it was. If no relay can be reached we
 * don't save at all, rather than risk replacing a profile we couldn't see.
 */
import { SimplePool } from 'nostr-tools/pool';
import type { Event as NostrEvent, EventTemplate } from 'nostr-tools';

/** Relays that serve most people's profiles, plus the ones SliceWyse uses for groups. */
export const PROFILE_RELAYS = ['wss://purplepag.es', 'wss://relay.primal.net', 'wss://nos.lol', 'wss://offchain.pub'];

export interface ProfileSigner {
  signEvent(draft: EventTemplate): NostrEvent | Promise<NostrEvent>;
}

/** What the save needs from the network; swapped for a fake in tests. */
export interface ProfileNetwork {
  /** Newest profile event for this person, null if they have none, 'unreachable' if no relay answered. */
  fetchLatest(pubkey: string): Promise<NostrEvent | null | 'unreachable'>;
  /** True if at least one relay accepted the event. */
  publish(event: NostrEvent): Promise<boolean>;
}

export type ProfileSaveResult = 'saved' | 'unchanged';

/** The profile JSON with only the name changed. Unreadable or missing content starts empty. */
export function withName(content: string | null | undefined, name: string): Record<string, unknown> {
  let profile: Record<string, unknown> = {};
  if (content) {
    try {
      const parsed: unknown = JSON.parse(content);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) profile = parsed as Record<string, unknown>;
    } catch {
      /* not valid JSON: treat as empty */
    }
  }
  return { ...profile, name, display_name: name };
}

export async function saveNameToNostrProfile(
  pubkey: string,
  name: string,
  signer: ProfileSigner,
  network: ProfileNetwork = poolNetwork(),
  now: () => number = Date.now,
): Promise<ProfileSaveResult> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Name cannot be empty');

  const latest = await network.fetchLatest(pubkey);
  if (latest === 'unreachable') throw new Error('Couldn’t reach Nostr to update your public profile. Try again when you’re online.');

  if (latest) {
    try {
      const old = JSON.parse(latest.content) as Record<string, unknown>;
      if (old.name === trimmed && old.display_name === trimmed) return 'unchanged';
    } catch {
      /* unreadable profile: rewrite it with the name below */
    }
  }

  // A newer timestamp than the copy we read, so relays keep ours even if clocks disagree.
  const created_at = Math.max(Math.floor(now() / 1000), (latest?.created_at ?? 0) + 1);
  const event = await signer.signEvent({
    kind: 0,
    created_at,
    tags: latest?.tags ?? [],
    content: JSON.stringify(withName(latest?.content, trimmed)),
  });
  if (!(await network.publish(event))) throw new Error('No Nostr relay accepted your profile update. Try again later.');
  return 'saved';
}

/** The real network: asks every profile relay and keeps the newest copy any of them has. */
export function poolNetwork(relays: string[] = PROFILE_RELAYS): ProfileNetwork {
  return {
    async fetchLatest(pubkey) {
      const pool = new SimplePool();
      try {
        let reached = 0;
        await Promise.all(
          relays.map((r) =>
            pool.ensureRelay(r, { connectionTimeout: 4000 }).then(
              () => reached++,
              () => undefined,
            ),
          ),
        );
        if (reached === 0) return 'unreachable';
        const events = await pool.querySync(relays, { kinds: [0], authors: [pubkey] }, { maxWait: 4000 });
        return events.reduce<NostrEvent | null>((best, e) => (!best || e.created_at > best.created_at ? e : best), null);
      } finally {
        pool.close(relays);
      }
    },
    async publish(event) {
      const pool = new SimplePool();
      try {
        const results = await Promise.allSettled(pool.publish(relays, event, { maxWait: 6000 }));
        return results.some((r) => r.status === 'fulfilled');
      } finally {
        pool.close(relays);
      }
    },
  };
}
