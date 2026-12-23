/**
 * Group backup: an encrypted copy of your groups on the relays, so a new phone gets every group,
 * expense and payment back after you restore your account.
 *
 * Everything is encrypted to your own key (NIP-44, through the account's signer, so it works for
 * a key on this phone, a remote signer app and a browser extension). Relays only see that your
 * account stores some app data, roughly how much and when it changes.
 *
 * Layout, all addressable app-data events (kind 30078) signed by you:
 * - one index, `d` = "slicewyse-backup": the list of groups and a random label key;
 * - per group, one or more parts, `d` = a label made from that key and the group id, so relays
 *   can't tell which part belongs to which group or link them across backups.
 * Saving again replaces each event, so the backup never grows old copies.
 */
import { gzipSync, Gunzip, strToU8, strFromU8 } from 'fflate';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, randomBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { verifyEvent, type Event as NostrEvent, type EventTemplate } from 'nostr-tools';
import type { NostrNetworkInterface } from '@internet-privacy/marmot-ts';
import { z } from 'zod';
import type { AccountSigner } from './signers';
import { GroupSnapshotPayloadSchema, type GroupEvent, type GroupEventPayload } from './GroupEvents';
import { applyGroupEvent } from './applyGroupEvent';

export const BACKUP_KIND = 30078;
const INDEX_LABEL = 'slicewyse-backup';
const VERSION = 1;
/**
 * Encrypted text per part. NIP-44 handles up to 64 KB of plain text, and the busiest default
 * relays accept messages of 128 KB; parts stay well under both.
 */
export const MAX_PART_CHARS = 40_000;

/** What the backup keeps besides the group's records, needed to get back into the group. */
export interface BackupGroupExtras {
  /** The encrypted (Marmot) group this SliceWyse group lives in. */
  marmotGroupId: string;
  /** Open invites this phone made, so links already shared keep working after a restore. */
  invites: Array<{ secret?: string; hash: string; keyHex: string; expiresAt: number }>;
  /** The group's rejoin key, once groups have one. */
  rejoinKey?: string;
}

const ExtrasSchema = z.object({
  marmotGroupId: z.string().min(1),
  invites: z
    .array(
      z.object({
        secret: z.string().regex(/^[0-9a-f]+$/).optional(),
        hash: z.string().regex(/^[0-9a-f]{64}$/),
        keyHex: z.string().regex(/^[0-9a-f]{64}$/),
        expiresAt: z.number(),
      }),
    )
    .default([]),
  rejoinKey: z.string().regex(/^[0-9a-f]{64}$/).optional(),
});

const IndexSchema = z.object({
  v: z.literal(VERSION),
  savedAt: z.number(),
  labelKey: z.string().regex(/^[0-9a-f]{64}$/),
  groups: z.array(z.object({ groupId: z.string().min(1), parts: z.number().int().min(1).max(200), hash: z.string() })),
});
type BackupIndex = z.infer<typeof IndexSchema>;

const GroupBackupSchema = z.object({
  v: z.literal(VERSION),
  snapshot: GroupSnapshotPayloadSchema,
  extras: ExtrasSchema,
});

interface Common {
  pubkey: string;
  signer: AccountSigner;
  network: NostrNetworkInterface;
  relays: string[];
}

export interface SaveOptions extends Common {
  store: { snapshot(groupId: string): Promise<Omit<GroupEventPayload<'GROUP_SNAPSHOT'>, 'admitted'> | null> };
  groupIds: string[];
  extras: (groupId: string) => BackupGroupExtras | Promise<BackupGroupExtras>;
  now?: number;
}

export interface SaveResult {
  groups: number;
  /** False when no relay took the backup (offline, say): try again later. */
  stored: boolean;
}

function partLabel(labelKey: string, groupId: string, part: number): string {
  return bytesToHex(sha256(utf8ToBytes(`slicewyse-backup-part:${labelKey}:${groupId}:${part}`)));
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
/** Maximum decompressed size allowed for a single group backup (defense against zip bombs). */
const MAX_DECOMPRESSED_BYTES = 10 * 1024 * 1024;

function gunzipBounded(compressed: Uint8Array, maxBytes: number = MAX_DECOMPRESSED_BYTES): Uint8Array {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const stream = new Gunzip((chunk) => {
    total += chunk.length;
    if (total > maxBytes) throw new Error('backup too large');
    chunks.push(chunk);
  });
  stream.push(compressed, true);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function fromBase64(text: string): Uint8Array {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function sign(signer: AccountSigner, draft: EventTemplate): Promise<NostrEvent> {
  return await signer.signEvent(draft);
}

async function publishAll(opts: Common, events: NostrEvent[]): Promise<boolean> {
  let all = true;
  for (const e of events) {
    const results = await opts.network.publish(opts.relays, e as never);
    if (!Object.values(results).some((r) => r.ok)) all = false;
  }
  return all;
}

async function fetchIndex(opts: Common): Promise<BackupIndex | null> {
  const found = (await opts.network.request(opts.relays, {
    kinds: [BACKUP_KIND],
    authors: [opts.pubkey],
    '#d': [INDEX_LABEL],
  } as never)) as unknown as NostrEvent[];
  const newest = found
    .filter((e) => e.pubkey === opts.pubkey && verifyEvent(e))
    .sort((a, b) => b.created_at - a.created_at);
  for (const e of newest) {
    try {
      const parsed = IndexSchema.safeParse(JSON.parse(await opts.signer.nip44.decrypt(opts.pubkey, e.content)));
      if (parsed.success) return parsed.data;
    } catch {
      /* try an older copy */
    }
  }
  return null;
}

/**
 * Saves an encrypted copy of these groups. Groups whose content hasn't changed since the last
 * save are skipped, so frequent saves stay cheap. Throws only if encryption itself fails.
 */
export async function saveBackup(opts: SaveOptions): Promise<SaveResult> {
  const now = opts.now ?? Date.now();
  const createdAt = Math.floor(now / 1000);
  const previous = await fetchIndex(opts).catch(() => null);
  const labelKey = previous?.labelKey ?? bytesToHex(randomBytes(32));

  const entries: BackupIndex['groups'] = [];
  const toPublish: NostrEvent[] = [];
  for (const groupId of opts.groupIds) {
    const snapshot = await opts.store.snapshot(groupId);
    if (!snapshot) continue;
    const body = JSON.stringify({ v: VERSION, snapshot, extras: await opts.extras(groupId) });
    const hash = bytesToHex(sha256(utf8ToBytes(body)));
    const before = previous?.groups.find((g) => g.groupId === groupId);
    if (before && before.hash === hash) {
      entries.push(before);
      continue;
    }
    // Compress, then split so each encrypted part stays under relay limits.
    const packed = toBase64(gzipSync(strToU8(body)));
    const chunk = Math.floor(MAX_PART_CHARS * 0.7);
    const chunks: string[] = [];
    for (let i = 0; i < packed.length; i += chunk) chunks.push(packed.slice(i, i + chunk));
    for (let part = 0; part < chunks.length; part++) {
      const content = await opts.signer.nip44.encrypt(opts.pubkey, chunks[part]!);
      toPublish.push(
        await sign(opts.signer, {
          kind: BACKUP_KIND,
          created_at: createdAt,
          tags: [['d', partLabel(labelKey, groupId, part)]],
          content,
        }),
      );
    }
    entries.push({ groupId, parts: chunks.length, hash });
  }

  const index: BackupIndex = { v: VERSION, savedAt: now, labelKey, groups: entries };
  toPublish.push(
    await sign(opts.signer, {
      kind: BACKUP_KIND,
      created_at: createdAt,
      tags: [['d', INDEX_LABEL]],
      content: await opts.signer.nip44.encrypt(opts.pubkey, JSON.stringify(index)),
    }),
  );
  // Parts first, the index last: a backup is only listed once its parts are out.
  const stored = await publishAll(opts, toPublish);
  return { groups: entries.length, stored };
}

export interface RestoredGroup {
  groupId: string;
  name: string;
  /** True when you were the only member (the group is rebuilt rather than rejoined). */
  solo: boolean;
  extras: BackupGroupExtras;
}

export interface RestoreResult {
  /** False when this account has no backup on these relays. */
  found: boolean;
  groups: RestoredGroup[];
  /** One line per group that couldn't be restored. The rest still are. */
  problems: string[];
}

/**
 * Finds this account's backup and puts every group into this phone's records. Groups already on
 * the phone are merged (nothing is lost: missing expenses are added, newer payment details win).
 */
export async function restoreBackup(
  opts: Common & {
    /** Where restored groups go (default: this phone's records). */
    apply?: (event: GroupEvent, groupId: string) => Promise<unknown>;
  },
): Promise<RestoreResult> {
  const apply = opts.apply ?? applyGroupEvent;
  const index = await fetchIndex(opts);
  if (!index) return { found: false, groups: [], problems: [] };

  const labels = index.groups.flatMap((g) => Array.from({ length: g.parts }, (_, i) => partLabel(index.labelKey, g.groupId, i)));
  const events = labels.length
    ? ((await opts.network.request(opts.relays, {
        kinds: [BACKUP_KIND],
        authors: [opts.pubkey],
        '#d': labels,
      } as never)) as unknown as NostrEvent[])
    : [];
  const byLabel = new Map<string, NostrEvent>();
  for (const e of events) {
    if (e.pubkey !== opts.pubkey || !verifyEvent(e)) continue;
    const d = e.tags.find((t) => t[0] === 'd')?.[1];
    if (!d) continue;
    const have = byLabel.get(d);
    if (!have || have.created_at < e.created_at) byLabel.set(d, e);
  }

  const groups: RestoredGroup[] = [];
  const problems: string[] = [];
  for (const entry of index.groups) {
    try {
      let packed = '';
      for (let part = 0; part < entry.parts; part++) {
        const e = byLabel.get(partLabel(index.labelKey, entry.groupId, part));
        if (!e) throw new Error('missing part');
        packed += await opts.signer.nip44.decrypt(opts.pubkey, e.content);
      }
      const body = strFromU8(gunzipBounded(fromBase64(packed)));
      if (bytesToHex(sha256(utf8ToBytes(body))) !== entry.hash) throw new Error('hash mismatch');
      const parsed = GroupBackupSchema.parse(JSON.parse(body));
      const snapshot = parsed.snapshot;
      if (snapshot.groupId !== entry.groupId) throw new Error('wrong group');
      // Restoring is like receiving a full copy from the group: the same safe merge rules.
      await apply(
        {
          id: `backup:${entry.groupId}:${entry.hash}`,
          author: opts.pubkey,
          createdAt: Math.floor(index.savedAt / 1000),
          type: 'GROUP_SNAPSHOT',
          payload: snapshot,
        } as never,
        entry.groupId,
      );
      groups.push({
        groupId: entry.groupId,
        name: snapshot.group.name,
        solo: snapshot.group.members.every((m) => m.pubkey === opts.pubkey),
        extras: parsed.extras,
      });
    } catch {
      problems.push(`One group couldn’t be restored: part of its backup is missing or damaged.`);
    }
  }
  return { found: true, groups, problems };
}

// ---------------------------------------------------------------- groups come with your account

/** What bringing an account's groups back needs from the sync engine (MarmotSync). */
export interface AccountGroupsSync {
  groupIds(): Promise<string[]>;
  reconnectingGroupIds(): Promise<string[]>;
  rebuildSoloGroup(r: { groupId: string; name: string; extras: BackupGroupExtras }): Promise<string | null>;
  requestRejoin(r: { groupId: string; groupName: string; rejoinKey: string }): Promise<string | null>;
}

/**
 * The groups to save with the account: the ones this phone is in, plus ones it is still waiting
 * to be let back into after signing in. Leaving those out would drop them from the saved copy.
 */
export async function accountGroupIds(sync: Pick<AccountGroupsSync, 'groupIds' | 'reconnectingGroupIds'>): Promise<string[]> {
  return [...new Set([...(await sync.groupIds()), ...(await sync.reconnectingGroupIds())])];
}

export interface AccountGroupsRestored {
  /** False when this account has no saved groups on these relays (a new account, say). */
  found: boolean;
  /** Groups back on this phone. */
  restored: number;
  /** Shared groups waiting for another member to let this phone back in. */
  reconnecting: number;
  /** One line per group that couldn't be brought back fully. */
  problems: string[];
}

/**
 * Brings an account's groups onto this phone after signing in, with nothing for the person to
 * do: every group's records come back at once; groups that were just them are rebuilt; shared
 * groups ask to be let back in with their rejoin key and reconnect when another member's phone
 * does it. Safe to run again: groups this phone is already in are left alone.
 */
export async function restoreAccountGroups(
  opts: Common & { sync: AccountGroupsSync; apply?: (event: GroupEvent, groupId: string) => Promise<unknown> },
): Promise<AccountGroupsRestored> {
  const result = await restoreBackup(opts);
  const problems = [...result.problems];
  let reconnecting = 0;
  for (const g of result.groups) {
    try {
      if (g.solo) {
        await opts.sync.rebuildSoloGroup({ groupId: g.groupId, name: g.name, extras: g.extras });
      } else if (g.extras.rejoinKey) {
        if ((await opts.sync.requestRejoin({ groupId: g.groupId, groupName: g.name, rejoinKey: g.extras.rejoinKey })) === null) {
          reconnecting++;
        }
      } else {
        problems.push(`“${g.name}” is back on this phone, but to get its updates again, ask someone in it for a new invite.`);
      }
    } catch {
      problems.push(`“${g.name}” is back on this phone, but couldn’t reconnect yet. It will keep trying.`);
    }
  }
  return { found: result.found, restored: result.groups.length, reconnecting, problems };
}
