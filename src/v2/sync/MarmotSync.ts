/**
 * Runs SliceWyse groups on Marmot (MLS over Nostr).
 *
 * One instance per signed-in identity. It:
 * - creates encrypted groups and sends SliceWyse events into them;
 * - pulls new group messages and applies them to local storage;
 * - makes invite links, and handles join requests from people who use them.
 *
 * Joining works without the inviter being online: the invite's id and key are shared
 * inside the encrypted group, so ANY member who opens the app can let a newcomer in.
 * Every member is a Marmot admin so any of them can do that.
 */
import {
  MarmotClient,
  Proposals,
  createInviteIntent,
  getGroupMemberPubkeys,
  getKeyPackage,
  getPubkeyLeafNodes,
  type MarmotClientOptions,
  type MarmotGroup,
  type NostrNetworkInterface,
} from '@internet-privacy/marmot-ts';
import { nip44, verifyEvent, type Event as NostrEvent } from 'nostr-tools';
import { bytesToHex, hexToBytes, randomBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { z } from 'zod';
import type { AccountSigner } from './signers';
import { cryptoProvider } from './cryptoProvider';
import { AvatarSchema, type Avatar } from '../../domain/value-objects/Avatar';
import { plannedGroupRelays, type RelayHealth } from './relays';
import {
  decodeGroupEvent,
  groupEventIntent,
  resendIntent,
  type GroupEventRumor,
  type GroupEvent,
  type GroupEventInput,
  type GroupEventPayload,
  type GroupEventType,
} from './GroupEvents';
import {
  INVITE_DETAILS_KIND,
  INVITE_TTL_MS,
  decodeInviteDetails,
  encodeInviteDetails,
  inviteKeys,
  newShortSecret,
  shortInviteFragment,
  shortInviteKeys,
  type InviteDetails,
  type InviteLinkData,
} from './invites';
import type { GenericKeyValueStore } from '@internet-privacy/marmot-ts';
import { UserError } from '../userError';

/** Changes made on this phone, kept until a relay has accepted them. */
const OUTBOX_KEY = 'outbox';
interface OutboxItem {
  groupId: string;
  rumor: GroupEventRumor;
}

/** Join requests: addressable, so a person's latest request for an invite replaces older ones. */
export const JOIN_REQUEST_KIND = 30519;

/** Rejoin keys per group (see ensureRejoinKey). */
const REJOIN_KEYS_KEY = 'rejoinKeys';
/** How long a rejoin request stays up on the relays. */
const REJOIN_REQUEST_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Short links this phone made, so it can keep their details on the relays until they expire. */
const SHORT_INVITES_KEY = 'shortInvites';
interface OwnShortInvite {
  secret: string;
  groupId: string;
  expiresAt: number;
  /** When a relay last accepted the details; 0 if never (made offline). */
  sentAt: number;
}
/** How often open short links' details are sent again, in case a relay dropped them. */
const RESEND_DETAILS_MS = 6 * 60 * 60 * 1000;

/**
 * How long each member waits after the one before them in line to let a newcomer in.
 * Two members letting the same person in at once splits the group's encryption into two
 * versions, and whoever ends up on the losing one stops seeing the others' expenses. So
 * members take turns: the person who made the invite goes first, then everyone else in an
 * order every phone works out the same way, one turn apart.
 */
export const ADMIT_TURN_MS = 60_000;

/**
 * A group counts as fallen behind once messages have sat unopened this long: the one that
 * would unlock them never arrived, most likely because a relay deleted it. Short gaps (a
 * message arriving before the change it depends on) clear well within this.
 */
export const BEHIND_AFTER_MS = 30 * 60_000;

/**
 * How long `me` waits after a join request was made before letting that person in, or
 * null if `me` isn't a member. `members` are the group's current members, not the joiner.
 */
export function admitDelay(members: string[], me: string, inviter: string | undefined, requestId: string): number | null {
  if (!members.includes(me)) return null;
  const rank = (pk: string) => bytesToHex(sha256(utf8ToBytes(`${requestId}:${pk}`)));
  const order = [...members].sort((a, b) => (rank(a) < rank(b) ? -1 : rank(a) > rank(b) ? 1 : 0));
  if (inviter && order.includes(inviter)) {
    order.splice(order.indexOf(inviter), 1);
    order.unshift(inviter);
  }
  return order.indexOf(me) * ADMIT_TURN_MS;
}

/** Where SliceWyse records live. The app uses the browser database; tests use memory. */
export interface GroupStore {
  /** Apply events; return the ones that must wait for something else first. */
  apply(events: GroupEvent[], groupId: string): Promise<GroupEvent[]>;
  /** Everything a newcomer needs to catch up, or null if the group is unknown here. */
  snapshot(groupId: string): Promise<Omit<GroupEventPayload<'GROUP_SNAPSHOT'>, 'admitted'> | null>;
  /** Current member pubkeys in the SliceWyse record of the group. */
  memberPubkeys(groupId: string): Promise<string[]>;
  /** Removes a group's records from this phone (after it was rebuilt under a new id). */
  forget(groupId: string): Promise<void>;
}

/** Copies a value, replacing every string that is exactly `from` with `to` (ids, not text). */
function withId<T>(value: T, from: string, to: string): T {
  if (value === from) return to as T;
  if (Array.isArray(value)) return value.map((v) => withId(v, from, to)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withId(v, from, to)])) as T;
  }
  return value;
}

/** Small persistent state of this service (invites, pending joins, read positions). */
export type SyncStateStore = GenericKeyValueStore<unknown>;

export interface MarmotStores {
  groupStateStore: GenericKeyValueStore<Uint8Array>;
  keyPackageStore: GenericKeyValueStore<never>;
  inviteStore?: GenericKeyValueStore<never>;
  ingestStateStore?: GenericKeyValueStore<Uint8Array>;
  lifecycleStore?: GenericKeyValueStore<Uint8Array>;
  rewindStore?: GenericKeyValueStore<Uint8Array>;
  removedMarkerStore?: GenericKeyValueStore<boolean>;
}

export interface MarmotSyncOptions {
  /** Signs and encrypts as the account: a key on this device, a browser extension, or a remote signer. */
  signer: AccountSigner;
  /** The account's public key (hex). Known up front so nothing waits on the signer to start. */
  pubkey: string;
  displayName: string;
  /** The avatar this person picked (null: initials). Shared only inside groups. */
  avatar?: Avatar | null;
  network: NostrNetworkInterface;
  relays: string[];
  /** How each relay has been answering; used to move groups off relays that stopped working. */
  health?: Pick<RelayHealth, 'failingSince'>;
  clientId: string;
  stores: MarmotStores;
  groupStore: GroupStore;
  state: SyncStateStore;
  now?: () => number;
}

const JoinRequestSchema = z.object({
  v: z.literal(1),
  displayName: z.string().min(1).max(60),
  /** Optional: older apps don't send it, and a bad one is ignored rather than refusing the request. */
  avatar: AvatarSchema.nullable().optional().catch(undefined),
  keyPackage: z.object({
    id: z.string(),
    pubkey: z.string(),
    kind: z.literal(30443),
    created_at: z.number(),
    tags: z.array(z.array(z.string())),
    content: z.string(),
    sig: z.string(),
  }),
});

export interface KnownInvite {
  groupId: string;
  hash: string;
  keyHex: string;
  expiresAt: number;
  /** Who made the invite; they get first turn at letting people in with it. */
  createdBy?: string;
}

export interface PendingJoin {
  hash: string;
  groupName: string;
  invitedBy: string;
  relays: string[];
  requestedAt: number;
  /** The joining details published for this request; only a welcome using them is accepted. */
  keyPackageEventId: string;
  /** Set once we are in: the group id we joined. */
  joinedGroupId?: string;
  /** For a rejoin after a restore: the group this phone is waiting to get back into. */
  rejoinGroupId?: string;
}

export interface TickResult {
  /** Groups whose records changed. */
  changedGroups: string[];
  /** Groups we joined this tick. */
  joined: string[];
  /** People we let in this tick (pubkey per group). */
  admitted: Array<{ groupId: string; pubkey: string }>;
  /** Groups this phone can no longer read: messages it missed are gone from the relays. */
  behind?: string[];
}

/** Why a group can't be read on this phone (shown on that group). */
export type GroupHealth = { state: 'ok' } | { state: 'behind'; since: number };

function asHexId(id: Uint8Array | string): string {
  return typeof id === 'string' ? id : Array.from(id, (b) => b.toString(16).padStart(2, '0')).join('');
}

export class MarmotSync {
  readonly pubkey: string;
  readonly client: MarmotClient;
  private readonly signer: AccountSigner;
  private readonly opts: MarmotSyncOptions;
  private readonly now: () => number;
  /** Events that arrived before what they depend on, per group. */
  private waiting = new Map<string, GroupEvent[]>();
  private ticking: Promise<TickResult> | null = null;

  constructor(opts: MarmotSyncOptions) {
    this.opts = opts;
    this.now = opts.now ?? Date.now;
    this.signer = opts.signer;
    this.pubkey = opts.pubkey;
    this.client = new MarmotClient({
      signer: opts.signer as never,
      network: opts.network,
      clientId: opts.clientId,
      cryptoProvider,
      ...opts.stores,
    } as unknown as MarmotClientOptions);
  }

  /** Uses a new relay list from now on (the Connection settings). Groups move over on their own. */
  setRelays(relays: string[]): void {
    if (relays.length) this.opts.relays = [...relays];
  }

  /**
   * After restoring on a new phone: a group that was just you can't be rejoined (nobody is there
   * to let you back in), so it's rebuilt as a fresh encrypted group with the same name, members
   * and records, under a new id. Its open invites move over, so links already shared still work.
   * Returns the new group id, or null if this phone is already in the group or has no copy of it.
   */
  async rebuildSoloGroup(r: { groupId: string; name: string; extras: { invites: Array<{ secret?: string; hash: string; keyHex: string; expiresAt: number }> } }): Promise<string | null> {
    if (await this.client.groups.has(r.groupId)) return null;
    const saved = await this.opts.groupStore.snapshot(r.groupId);
    if (!saved) return null;

    const group = await this.client.groups.create(r.name || saved.group.name, {
      description: 'SliceWyse',
      relays: this.opts.relays,
      adminPubkeys: [this.pubkey],
    });
    const newId = asHexId(group.id);
    const at = this.now();
    await this.send(newId, 'GROUP_CREATED', {
      groupId: newId,
      name: saved.group.name,
      currency: saved.group.currency,
      members: saved.group.members,
      createdAt: saved.group.createdAt ?? at,
      keyVersion: 1,
      parentEventIds: [],
    });
    // The old copy goes first: expenses and settle-ups keep their own ids, so while the old copy
    // is here the new group would skip them as already saved. Everything is in `saved` (and in
    // the backup), so nothing is lost.
    await this.opts.groupStore.forget(r.groupId);
    // Every expense, settle-up and payment detail, now under the new id.
    await this.send(newId, 'GROUP_SNAPSHOT', withId(saved, r.groupId, newId) as never);

    // Open invites keep working: members of the new group recognise them, and the details of
    // our own short links are published again for the new group on the next sync.
    const now = this.now();
    const shortLinks = await this.getList<OwnShortInvite>(SHORT_INVITES_KEY);
    for (const inv of r.extras.invites.filter((i) => i.expiresAt > now)) {
      await this.rememberInvite({ groupId: newId, hash: inv.hash, keyHex: inv.keyHex, expiresAt: inv.expiresAt, createdBy: this.pubkey });
      await this.send(newId, 'INVITE_CREATED', { groupId: newId, hash: inv.hash, keyHex: inv.keyHex, expiresAt: inv.expiresAt, createdBy: this.pubkey });
      if (inv.secret && !shortLinks.some((s) => s.secret === inv.secret)) {
        shortLinks.push({ secret: inv.secret, groupId: newId, expiresAt: inv.expiresAt, sentAt: 0 });
      }
    }
    await this.setList(SHORT_INVITES_KEY, shortLinks.map((s) => (s.groupId === r.groupId ? { ...s, groupId: newId, sentAt: 0 } : s)));
    return newId;
  }

  /** Name, relays and admins of a Marmot group. Throws if the group has no metadata yet. */
  private view(group: MarmotGroup) {
    const data = group.groupData;
    if (!data) throw new UserError('This group is still being set up on this device. Try again in a moment.');
    return { ...data, relays: data.relays.length ? data.relays : this.opts.relays };
  }

  // ---------------------------------------------------------------- small state helpers

  private async getList<T>(key: string): Promise<T[]> {
    return ((await this.opts.state.getItem(key)) as T[] | null) ?? [];
  }

  private async setList<T>(key: string, list: T[]): Promise<void> {
    await this.opts.state.setItem(key, list);
  }

  async invites(): Promise<KnownInvite[]> {
    return this.getList<KnownInvite>('invites');
  }

  async pendingJoins(): Promise<PendingJoin[]> {
    return this.getList<PendingJoin>('pendingJoins');
  }

  /** The encrypted groups this phone is in (the same ids as the app's groups). */
  async groupIds(): Promise<string[]> {
    return (await this.client.groups.listIds()).map(asHexId);
  }

  /**
   * Groups this phone is waiting to be let back into after signing in (shown as "Reconnecting…").
   * Their records are already here; another member's phone lets this one back in.
   */
  async reconnectingGroupIds(): Promise<string[]> {
    const mine = new Set(await this.groupIds());
    const waiting = (await this.pendingJoins())
      .filter((p) => p.rejoinGroupId && !p.joinedGroupId && !mine.has(p.rejoinGroupId))
      .map((p) => p.rejoinGroupId!);
    return [...new Set(waiting)];
  }

  /**
   * What a backup keeps for a group besides its records: its open invites, with the link secret
   * for ones this phone made, so links already shared keep working after a restore.
   */
  async backupExtras(groupId: string): Promise<{
    marmotGroupId: string;
    invites: Array<{ secret?: string; hash: string; keyHex: string; expiresAt: number }>;
    rejoinKey?: string;
  }> {
    const now = this.now();
    const secrets = new Map(
      (await this.getList<OwnShortInvite>(SHORT_INVITES_KEY)).map((i) => [inviteKeys(i.secret).hash, i.secret]),
    );
    const invites = (await this.invites())
      .filter((i) => i.groupId === groupId && i.expiresAt > now)
      .map((i) => ({ hash: i.hash, keyHex: i.keyHex, expiresAt: i.expiresAt, ...(secrets.has(i.hash) ? { secret: secrets.get(i.hash) } : {}) }));
    const rejoinKey = await this.rejoinKey(groupId);
    return { marmotGroupId: groupId, invites, ...(rejoinKey ? { rejoinKey } : {}) };
  }

  private async rememberInvite(invite: KnownInvite): Promise<void> {
    const list = (await this.invites()).filter((i) => i.hash !== invite.hash && i.expiresAt > this.now());
    list.push(invite);
    await this.setList('invites', list);
  }

  // ---------------------------------------------------------------- rejoin keys

  /** Every rejoin key seen per group. Phones may briefly make different ones; all are honoured. */
  private async rejoinKeys(): Promise<Record<string, string[]>> {
    return ((await this.opts.state.getItem(REJOIN_KEYS_KEY)) as Record<string, string[]> | null) ?? {};
  }

  private isStrongRejoinKey(keyHex: string): boolean {
    if (!/^[0-9a-f]{64}$/.test(keyHex)) return false;
    // Reject trivial low-entropy keys (e.g. all zeros or single repeated byte) that could win sort order.
    if (/^(..)\1{31}$/.test(keyHex)) return false;
    return new Set(keyHex).size >= 4;
  }

  private async rememberRejoinKey(groupId: string, keyHex: string): Promise<void> {
    if (!this.isStrongRejoinKey(keyHex)) return;
    const all = await this.rejoinKeys();
    const list = (all[groupId] ?? []).filter((k) => this.isStrongRejoinKey(k));
    if (list.includes(keyHex)) return;
    all[groupId] = [...list, keyHex].sort();
    await this.opts.state.setItem(REJOIN_KEYS_KEY, all);
  }

  /**
   * The group's rejoin key (every member converges on the same one: the lowest seen), or null
   * before this phone has one. Kept in backups so a restored phone can get back in.
   */
  async rejoinKey(groupId: string): Promise<string | null> {
    return (await this.rejoinKeys())[groupId]?.[0] ?? null;
  }

  /** Gives a group a rejoin key if it has none yet (groups made before rejoin keys existed). */
  private async ensureRejoinKey(groupId: string): Promise<void> {
    if (await this.rejoinKey(groupId)) return;
    const keyHex = bytesToHex(randomBytes(32));
    await this.rememberRejoinKey(groupId, keyHex);
    await this.send(groupId, 'REJOIN_KEY_SET', { groupId, keyHex });
  }

  /**
   * Rejoin keys as admissions: like invites that never expire, but only for people who are
   * already members of the group (someone restoring their account on a new phone).
   */
  private async rejoinAdmissions(): Promise<Array<KnownInvite & { membersOnly: true }>> {
    const out: Array<KnownInvite & { membersOnly: true }> = [];
    for (const [groupId, keys] of Object.entries(await this.rejoinKeys())) {
      for (const k of keys) {
        const derived = inviteKeys(k);
        out.push({ groupId, hash: derived.hash, keyHex: derived.keyHex, expiresAt: Number.MAX_SAFE_INTEGER, membersOnly: true });
      }
    }
    return out;
  }

  /**
   * After restoring on a new phone: asks to get back into a group, using the rejoin key from the
   * backup. Any member who is online lets us back in (only because we're already a member).
   * Returns the group id if this phone is already in it, otherwise null (finishes on a later tick).
   */
  async requestRejoin(r: { groupId: string; groupName: string; rejoinKey: string }): Promise<string | null> {
    // Keep the key from the backup. Otherwise this phone's own backup, if saved before someone
    // lets it back in, would leave it out, and the next new phone couldn't rejoin the group.
    // (Only used to admit others once this phone is actually in the group.)
    await this.rememberRejoinKey(r.groupId, r.rejoinKey);
    if (await this.client.groups.has(r.groupId)) return r.groupId;
    const inAlready = await this.requestJoin({
      secret: r.rejoinKey,
      groupName: r.groupName,
      invitedBy: '',
      relays: this.opts.relays,
      expiresAt: this.now() + REJOIN_REQUEST_TTL_MS,
    });
    if (inAlready) return inAlready;
    // Remember which group this is for, so the app can show it as reconnecting.
    const hash = inviteKeys(r.rejoinKey).hash;
    const pending = await this.pendingJoins();
    await this.setList(
      'pendingJoins',
      pending.map((p) => (p.hash === hash ? { ...p, rejoinGroupId: r.groupId } : p)),
    );
    return null;
  }

  // ---------------------------------------------------------------- groups

  /** Makes sure people can invite us (publishes a key package if we have no usable one). */
  async ensureReachable(): Promise<void> {
    await this.client.keyPackages.ensurePublished({ relays: this.opts.relays });
  }

  private async group(groupId: string): Promise<MarmotGroup> {
    return this.client.groups.get(groupId);
  }

  /** Creates an encrypted group with just us in it, and its SliceWyse record. */
  async createGroup(name: string, currency: string): Promise<string> {
    const group = await this.client.groups.create(name, {
      description: 'SliceWyse',
      relays: this.opts.relays,
      adminPubkeys: [this.pubkey],
    });
    const groupId = asHexId(group.id);
    const at = this.now();
    await this.send(groupId, 'GROUP_CREATED', {
      groupId,
      name,
      currency,
      members: [{ pubkey: this.pubkey, displayName: this.opts.displayName, joinedAt: at, ...(this.opts.avatar ? { avatar: this.opts.avatar } : {}) }],
      createdAt: at,
      keyVersion: 1,
      parentEventIds: [],
    });
    return groupId;
  }

  /**
   * Saves the change on this phone first, then sends it. If it can't be sent now (offline, or
   * no relay answered) it is kept in the outbox and sent again on a later sync, unchanged, so
   * other phones apply it once even if an earlier try did reach them.
   */
  async send<T extends GroupEventType>(groupId: string, type: T, payload: GroupEventInput<T>): Promise<string> {
    if (!(await this.client.groups.has(groupId))) throw new UserError('This group is no longer on this phone');
    const { id, event, rumor } = groupEventIntent(this.pubkey, type, payload);
    const stillWaiting = await this.opts.groupStore.apply([event as GroupEvent], groupId);
    if (stillWaiting.length) this.waiting.set(groupId, [...(this.waiting.get(groupId) ?? []), ...stillWaiting]);

    const outbox = await this.getList<OutboxItem>(OUTBOX_KEY);
    outbox.push({ groupId, rumor });
    await this.setList(OUTBOX_KEY, outbox);
    // Earlier changes for this group go first, so the others receive them in order.
    await this.flushOutbox(groupId);
    return id;
  }

  /** Changes made on this phone that haven't reached the group yet. */
  async unsentCount(groupId?: string): Promise<number> {
    const outbox = await this.getList<OutboxItem>(OUTBOX_KEY);
    return groupId ? outbox.filter((o) => o.groupId === groupId).length : outbox.length;
  }

  /** Sends queued changes oldest first; stops at the first failure for a group to keep order. */
  private async flushOutbox(onlyGroup?: string): Promise<void> {
    const stuck = new Set<string>();
    for (const item of await this.getList<OutboxItem>(OUTBOX_KEY)) {
      if ((onlyGroup && item.groupId !== onlyGroup) || stuck.has(item.groupId)) continue;
      let done = false;
      try {
        if (!(await this.client.groups.has(item.groupId))) done = true; // left or removed: nothing to send to
        else {
          await this.client.groups.send(item.groupId, resendIntent(item.rumor));
          done = true;
        }
      } catch {
        stuck.add(item.groupId);
      }
      if (done) {
        const rest = (await this.getList<OutboxItem>(OUTBOX_KEY)).filter((o) => o.rumor.id !== item.rumor.id);
        await this.setList(OUTBOX_KEY, rest);
      }
    }
  }

  /**
   * Shares how we want to be paid back (UPI ID and/or a payment link) with every group
   * we're in. Empty values stop sharing. Returns how many groups were updated.
   */
  async sharePaymentDetails(details: { upiId: string; paymentLink: string }): Promise<number> {
    const updatedAt = this.now();
    let count = 0;
    for (const groupId of (await this.client.groups.listIds()).map(asHexId)) {
      await this.send(groupId, 'MEMBER_PAYMENT_DETAILS', {
        groupId,
        pubkey: this.pubkey,
        upiId: details.upiId,
        paymentLink: details.paymentLink,
        updatedAt,
      });
      count++;
    }
    return count;
  }

  /**
   * Tells every group we're in that our name changed. Also used for new join requests from
   * now on. Changes that can't be sent yet wait in the outbox. Returns how many groups.
   */
  async shareDisplayName(displayName: string): Promise<number> {
    return this.shareProfile(displayName, this.opts.avatar ?? null);
  }

  /**
   * Tells every group we're in our name and avatar as they are now (null avatar: initials). Each
   * update carries the whole profile, so the newest one wins outright. Also used for new join
   * requests from now on. Returns how many groups.
   */
  async shareProfile(displayName: string, avatar: Avatar | null): Promise<number> {
    this.opts.displayName = displayName;
    this.opts.avatar = avatar;
    const updatedAt = this.now();
    let count = 0;
    for (const groupId of (await this.client.groups.listIds()).map(asHexId)) {
      await this.send(groupId, 'MEMBER_PROFILE_UPDATED', { groupId, pubkey: this.pubkey, displayName, updatedAt, avatar });
      count++;
    }
    return count;
  }

  // ---------------------------------------------------------------- invites

  /**
   * Makes a short invite link for a group (about 70 characters). The secret goes only into the
   * link; the group learns the invite's id and key (inside the encryption) so any member can
   * admit people with it. The group's name, our name and its relays are published on the relays,
   * encrypted, for the joiner to look up. `published` is false when no relay took them yet (for
   * example offline); this phone keeps trying, and the link works once they're out.
   */
  async createInvite(
    groupId: string,
    appUrl: string,
  ): Promise<{ link: string; data: InviteLinkData; published: boolean }> {
    const group = await this.group(groupId);
    const secret = newShortSecret();
    const keys = inviteKeys(secret);
    const expiresAt = this.now() + INVITE_TTL_MS;
    await this.send(groupId, 'INVITE_CREATED', { groupId, hash: keys.hash, keyHex: keys.keyHex, expiresAt, createdBy: this.pubkey });
    await this.rememberInvite({ groupId, hash: keys.hash, keyHex: keys.keyHex, expiresAt, createdBy: this.pubkey });
    const view = this.view(group);
    const data: InviteLinkData = { secret, groupName: view.name, invitedBy: this.opts.displayName, relays: view.relays, expiresAt };

    const mine = (await this.getList<OwnShortInvite>(SHORT_INVITES_KEY)).filter((i) => i.expiresAt > this.now());
    mine.push({ secret, groupId, expiresAt, sentAt: 0 });
    await this.setList(SHORT_INVITES_KEY, mine);
    const published = await this.publishInviteDetails(secret, groupId, expiresAt).catch(() => false);
    return { link: `${appUrl.replace(/#.*$/, '')}${shortInviteFragment(secret)}`, data, published };
  }

  /** Publishes a short link's details to the group's relays and this phone's relays. */
  private async publishInviteDetails(secret: string, groupId: string, expiresAt: number): Promise<boolean> {
    const view = this.view(await this.group(groupId));
    const details = { groupName: view.name, invitedBy: this.opts.displayName, relays: view.relays, expiresAt };
    const event = encodeInviteDetails(secret, details, Math.floor(this.now() / 1000));
    const to = [...new Set([...this.opts.relays, ...view.relays])];
    const results = await this.opts.network.publish(to, event as never);
    const ok = Object.values(results).some((r) => r.ok);
    if (ok) {
      const list = await this.getList<OwnShortInvite>(SHORT_INVITES_KEY);
      await this.setList(
        SHORT_INVITES_KEY,
        list.map((i) => (i.secret === secret ? { ...i, sentAt: this.now() } : i)),
      );
    }
    return ok;
  }

  /**
   * Re-sends the details of this phone's open short links: ones not out yet (made offline), and
   * every few hours otherwise, in case a relay dropped them. Forgets expired ones.
   */
  private async resendInviteDetails(): Promise<void> {
    const all = await this.getList<OwnShortInvite>(SHORT_INVITES_KEY);
    const open = all.filter((i) => i.expiresAt > this.now());
    if (open.length !== all.length) await this.setList(SHORT_INVITES_KEY, open);
    const mine = new Set((await this.client.groups.listIds()).map(asHexId));
    for (const i of open) {
      if (!mine.has(i.groupId)) continue;
      if (i.sentAt && this.now() - i.sentAt < RESEND_DETAILS_MS) continue;
      await this.publishInviteDetails(i.secret, i.groupId, i.expiresAt).catch(() => false);
    }
  }

  /**
   * Finds a short link's details on the relays and checks them. 'not-found' covers a link whose
   * details never went out, were dropped by every relay, or expired.
   */
  async lookUpInvite(
    secret: string,
  ): Promise<{ ok: true; invite: InviteLinkData } | { ok: false; reason: 'not-found' | 'expired' }> {
    const k = shortInviteKeys(secret);
    const events = await this.opts.network.request(this.opts.relays, [{ kinds: [INVITE_DETAILS_KIND], '#d': [k.lookup] }] as never);
    let best: InviteDetails | null = null;
    let bestAt = -1;
    for (const ev of events as unknown as NostrEvent[]) {
      const d = decodeInviteDetails(secret, ev);
      if (d.ok && ev.created_at > bestAt) {
        best = d.details;
        bestAt = ev.created_at;
      }
    }
    if (!best) return { ok: false, reason: 'not-found' };
    if (best.expiresAt <= this.now()) return { ok: false, reason: 'expired' };
    return { ok: true, invite: { secret, ...best } };
  }

  /**
   * The group this phone is already in that an invite belongs to, if any. Invites carry the
   * group's name, not its id, so this looks for one of our groups with that invite on record.
   */
  async groupForInvite(invite: InviteLinkData): Promise<string | null> {
    const hash = inviteKeys(invite.secret).hash;
    const known = (await this.invites()).find((i) => i.hash === hash);
    if (!known) return null;
    const mine = (await this.client.groups.listIds()).map(asHexId);
    return mine.includes(known.groupId) ? known.groupId : null;
  }

  /**
   * Asks to join with an invite link. Publishes a fresh key package and an encrypted join
   * request; any member who is online lets us in, and we finish joining on a later tick.
   * If this phone is already in that group it does nothing and returns the group id, so
   * opening a link twice never re-adds anyone.
   */
  async requestJoin(invite: InviteLinkData): Promise<string | null> {
    const already = await this.groupForInvite(invite);
    if (already) return already;
    const keys = inviteKeys(invite.secret);
    const relays = [...new Set([...invite.relays, ...this.opts.relays])];
    // A fresh publication slot per request, so it can't be linked to our other key packages.
    const slot = bytesToHex(randomBytes(32));
    const created = await this.client.keyPackages.create({ relays, identifier: slot });
    const kpEvent = await this.publishedKeyPackage(slot, relays, created.published);
    if (!kpEvent) throw new UserError('Could not publish your joining details. Check your connection and try again.');

    const body = JSON.stringify({
      v: 1,
      displayName: this.opts.displayName,
      ...(this.opts.avatar ? { avatar: this.opts.avatar } : {}),
      keyPackage: kpEvent,
    });
    const content = nip44.v2.encrypt(body, hexToBytes(keys.keyHex));
    const request = await this.signer.signEvent({
      kind: JOIN_REQUEST_KIND,
      created_at: Math.floor(this.now() / 1000),
      tags: [
        ['d', keys.hash],
        ['h', keys.hash],
        ['expiration', String(Math.floor(invite.expiresAt / 1000))],
      ],
      content,
    });
    if (request.pubkey !== this.pubkey) throw new UserError('Your signer signed as a different account. Check which account it is using.');
    const results = await this.opts.network.publish(relays, request as never);
    if (!Object.values(results).some((r) => r.ok)) {
      throw new UserError('No relay accepted your request to join. Check your connection and try again.');
    }

    const pending = (await this.pendingJoins()).filter((p) => p.hash !== keys.hash);
    pending.push({
      hash: keys.hash,
      groupName: invite.groupName,
      invitedBy: invite.invitedBy,
      relays,
      requestedAt: this.now(),
      keyPackageEventId: kpEvent.id,
    });
    await this.setList('pendingJoins', pending);
    return null;
  }

  /**
   * The signed kind-30443 event for one of our key-package slots. `create()` can return
   * before the publish is recorded locally, so fall back to our list, then to the relays.
   */
  private async publishedKeyPackage(slot: string, relays: string[], fromCreate?: NostrEvent[]): Promise<NostrEvent | null> {
    const pick = (events?: readonly NostrEvent[]) =>
      [...(events ?? [])].filter((e) => e.kind === 30443).sort((a, b) => b.created_at - a.created_at)[0] ?? null;
    const direct = pick(fromCreate);
    if (direct) return direct;
    const listed = (await this.client.keyPackages.list()).find((k) => k.identifier === slot);
    const local = pick(listed?.published as NostrEvent[] | undefined);
    if (local) return local;
    const remote = (await this.opts.network.request(relays, {
      kinds: [30443],
      authors: [this.pubkey],
      '#d': [slot],
    } as never)) as NostrEvent[];
    return pick(remote);
  }

  // ---------------------------------------------------------------- the sync loop

  /** One round of catching up. Safe to call often; overlapping calls share one run. */
  tick(): Promise<TickResult> {
    if (!this.ticking) {
      this.ticking = this.runTick().finally(() => {
        this.ticking = null;
      });
    }
    return this.ticking;
  }

  private async runTick(): Promise<TickResult> {
    const result: TickResult = { changedGroups: [], joined: [], admitted: [], behind: [] };
    await this.flushOutbox();
    await this.resendInviteDetails().catch((e) => console.warn('SliceWyse: could not re-send invite details yet', e));
    await this.acceptWelcomes(result);
    for (const groupId of (await this.client.groups.listIds()).map(asHexId)) {
      if (await this.syncGroup(groupId)) result.changedGroups.push(groupId);
      if ((await this.groupHealth(groupId)).state === 'behind') result.behind!.push(groupId);
      else {
        await this.moveRelaysIfNeeded(groupId).catch((e) => console.warn('SliceWyse: could not move group relays yet', e));
        await this.ensureRejoinKey(groupId).catch((e) => console.warn('SliceWyse: could not share a rejoin key yet', e));
      }
    }
    await this.admitJoiners(result);
    return result;
  }

  // ---------------------------------------------------------------- falling behind

  /** Whether this phone can still read a group. */
  async groupHealth(groupId: string): Promise<GroupHealth> {
    const since = (await this.opts.state.getItem(`behind:${groupId}`)) as number | null;
    return since ? { state: 'behind', since } : { state: 'ok' };
  }

  /**
   * Records what one round of reading a group showed. A group counts as behind when the library
   * says the history it needs is gone, when it's blocked, when messages newer than anything this
   * phone has read won't open, or when messages have waited unopened for BEHIND_AFTER_MS (the
   * one that would unlock them was most likely deleted). It clears once nothing is waiting and
   * something new was read. Messages from before this phone joined are older than the first one
   * it read, so they never count.
   */
  private async noteReadHealth(
    groupId: string,
    group: MarmotGroup,
    newestRead: number,
    unreadableAt: number[],
    lostHistory: boolean,
    stuck: number,
  ): Promise<void> {
    const readKey = `readAt:${groupId}`;
    const behindKey = `behind:${groupId}`;
    const stuckKey = `stuckSince:${groupId}`;
    const readBefore = (await this.opts.state.getItem(readKey)) as number | null;
    const readNow = Math.max(readBefore ?? 0, newestRead);
    if (readNow > (readBefore ?? 0)) await this.opts.state.setItem(readKey, readNow);

    // How long messages have sat unopened (reset whenever the waiting pool empties).
    let stuckFor = 0;
    if (stuck > 0) {
      const since = (await this.opts.state.getItem(stuckKey)) as number | null;
      if (since === null) await this.opts.state.setItem(stuckKey, this.now());
      else stuckFor = this.now() - since;
    } else {
      await this.opts.state.removeItem(stuckKey);
    }

    const blocked = (group as unknown as { convergenceStatus?: string }).convergenceStatus === 'Blocked';
    const stuckAfterRead = readNow > 0 && unreadableAt.some((t) => t > readNow);
    if (lostHistory || blocked || stuckAfterRead || stuckFor >= BEHIND_AFTER_MS) {
      if (!(await this.opts.state.getItem(behindKey))) await this.opts.state.setItem(behindKey, this.now());
    } else if (stuck === 0 && newestRead > (readBefore ?? 0)) {
      await this.opts.state.removeItem(behindKey);
    }
  }

  // ---------------------------------------------------------------- moving relays

  /**
   * Moves a group off relays that have been failing for 3 days, and onto this phone's list
   * (groups made before the 5-relay update get the two new ones). Members take turns, in the
   * same order every phone works out, so normally only one of them makes the change.
   */
  private async moveRelaysIfNeeded(groupId: string): Promise<void> {
    const group = await this.group(groupId);
    if (!group.groupData) return;
    if ((group as unknown as { convergenceStatus?: string }).convergenceStatus !== 'Settled') return;
    const { relays: current } = this.view(group);
    const health = this.opts.health ?? { failingSince: () => null };
    const planned = plannedGroupRelays(current, this.opts.relays, health, this.now());
    const planKey = `relayMove:${groupId}`;
    if (!planned) {
      await this.opts.state.removeItem(planKey);
      return;
    }
    const id = `relays:${groupId}:${[...planned].sort().join(',')}`;
    const noted = (await this.opts.state.getItem(planKey)) as { id: string; since: number } | null;
    const since = noted?.id === id ? noted.since : this.now();
    if (noted?.id !== id) await this.opts.state.setItem(planKey, { id, since });

    const members = getGroupMemberPubkeys(group.state);
    const wait = admitDelay(members, this.pubkey, undefined, id);
    if (wait === null || this.now() < since + wait) return;
    await this.client.groups.commit(groupId, { extraProposals: [Proposals.proposeUpdateMetadata({ relays: planned })] });
    await this.opts.state.removeItem(planKey);
  }

  /**
   * Joins groups we were let into — only ones we asked to join with an invite link.
   * A welcome is matched to our request by the joining details it used, so nobody can
   * pull us into a group just by knowing our public key.
   */
  private async acceptWelcomes(result: TickResult): Promise<void> {
    const pending = await this.pendingJoins();
    const waitingFor = pending.filter((p) => !p.joinedGroupId);
    if (waitingFor.length === 0) return;

    const relays = [...new Set([...this.opts.relays, ...waitingFor.flatMap((p) => p.relays)])];
    const wraps = await this.opts.network.request(relays, { kinds: [1059], '#p': [this.pubkey] } as never);
    if (wraps.length) await this.client.invites.ingestEvents(wraps as never);
    await this.client.invites.decryptGiftWraps();

    for (const invite of await this.client.invites.getUnread()) {
      const preview = await this.client.previewWelcome(invite);
      const match = waitingFor.find(
        (p) => p.keyPackageEventId === preview.keyPackageEventId && preview.group?.name === p.groupName,
      );
      if (!match || !(await this.client.canJoinInvite(invite))) continue;
      // Two members can let us in at the same moment; the second welcome is for a group we
      // already joined from the first.
      if (match.joinedGroupId) {
        await this.client.invites.markAsRead(invite.id);
        continue;
      }

      let group: MarmotGroup;
      try {
        ({ group } = await this.client.joinGroupFromWelcome({ welcomeRumor: invite }));
      } catch (e) {
        if (!/already exists/i.test(String(e))) throw e;
        await this.client.invites.markAsRead(invite.id);
        continue;
      }
      await this.client.invites.markAsRead(invite.id);
      const groupId = asHexId(group.id);
      match.joinedGroupId = groupId;
      await this.setList('pendingJoins', pending);
      result.joined.push(groupId);
      await this.syncGroup(groupId);
    }
  }

  /** Pulls this group's messages, applies SliceWyse events, remembers invites. */
  private async syncGroup(groupId: string): Promise<boolean> {
    const group = await this.group(groupId);
    if (!group.groupData) return false;
    const { relays, nostrGroupId } = this.view(group);
    const h = nostrGroupId ? asHexId(nostrGroupId) : groupId;
    const sinceKey = `since:${groupId}`;
    const since = ((await this.opts.state.getItem(sinceKey)) as number | null) ?? 0;
    const events = (await this.opts.network.request(relays, { kinds: [445], '#h': [h], since } as never)) as NostrEvent[];

    const decoded: GroupEvent[] = [];
    const onMessage = (data: Uint8Array) => {
      const r = decodeGroupEvent(data);
      if (r.ok) decoded.push(r.event);
    };
    // Watch for signs this phone has fallen behind: messages newer than anything it could
    // read that it can't open, or the library saying the history it needs is gone.
    let newestRead = 0;
    const unreadableAt: number[] = [];
    let lostHistory = false;
    group.on('applicationMessage', onMessage);
    try {
      for await (const r of group.ingest([...events].sort((a, b) => a.created_at - b.created_at) as never)) {
        const res = r as unknown as { kind: string; event?: NostrEvent; reason?: string; disposition?: { kind: string; category?: string } };
        const at = res.event?.created_at ?? 0;
        if (res.kind === 'processed') newestRead = Math.max(newestRead, at);
        else if (res.kind === 'unreadable') unreadableAt.push(at);
        else if (res.reason === 'beyond-anchor' || res.reason === 'missing-retained-anchor') lostHistory = true;
        else if (res.disposition?.kind === 'stale' && res.disposition.category === 'missing_history') lostHistory = true;
      }
    } finally {
      group.off('applicationMessage', onMessage);
    }
    if (events.length) {
      // Re-read a little before the newest message next time, in case relays were slow.
      const newest = Math.max(...events.map((e) => e.created_at));
      await this.opts.state.setItem(sinceKey, Math.max(0, newest - 120));
    }
    // Messages the library is holding because it can't open them yet. Normally they clear
    // within a round or two (the message that unlocks them arrives); ones that linger mean the
    // unlocking message is gone.
    const stuck = (group as unknown as { pendingEvents?: () => NostrEvent[] }).pendingEvents?.().length ?? 0;
    await this.noteReadHealth(groupId, group, newestRead, unreadableAt, lostHistory, stuck);

    for (const e of decoded) {
      if (e.type === 'INVITE_CREATED') {
        const p = e.payload as GroupEventPayload<'INVITE_CREATED'>;
        if (p.groupId === groupId && p.expiresAt > this.now()) {
          await this.rememberInvite({ groupId, hash: p.hash, keyHex: p.keyHex, expiresAt: p.expiresAt, createdBy: p.createdBy });
        }
      }
      if (e.type === 'REJOIN_KEY_SET') {
        const p = e.payload as GroupEventPayload<'REJOIN_KEY_SET'>;
        if (p.groupId === groupId) await this.rememberRejoinKey(groupId, p.keyHex);
      }
      if (e.type === 'GROUP_SNAPSHOT') {
        const p = e.payload as GroupEventPayload<'GROUP_SNAPSHOT'>;
        if (p.admitted?.pubkey === this.pubkey) {
          const pending = await this.pendingJoins();
          const match = pending.find((x) => x.hash === p.admitted!.inviteHash);
          if (match) {
            match.joinedGroupId = groupId;
            await this.setList('pendingJoins', pending);
          }
        }
      }
    }

    const toApply = [...(this.waiting.get(groupId) ?? []), ...decoded];
    if (toApply.length === 0) return false;
    const stillWaiting = await this.opts.groupStore.apply(toApply, groupId);
    this.waiting.set(groupId, stillWaiting);
    return decoded.length > 0;
  }

  /** Lets in anyone who asked to join with an invite of a group we're in. */
  private async admitJoiners(result: TickResult): Promise<void> {
    const invites: Array<KnownInvite & { membersOnly?: boolean }> = [
      ...(await this.invites()).filter((i) => i.expiresAt > this.now()),
      ...(await this.rejoinAdmissions()),
    ];
    if (invites.length === 0) return;
    const myGroups = new Set((await this.client.groups.listIds()).map(asHexId));

    // Every request this round, across all invites and rejoin keys of each group.
    const found = [];
    for (const invite of invites) {
      if (!myGroups.has(invite.groupId)) continue;
      const group = await this.group(invite.groupId);
      if (!group.groupData) continue;
      const { relays } = this.view(group);
      // A restored phone doesn't know the group's relays yet; it asks on its own list too.
      const from = invite.membersOnly ? [...new Set([...relays, ...this.opts.relays])] : relays;
      const requests = (await this.opts.network.request(from, { kinds: [JOIN_REQUEST_KIND], '#h': [invite.hash] } as never)) as NostrEvent[];
      for (const req of requests) {
        const joiner = await this.readJoinRequest(req, invite);
        if (joiner) found.push({ invite, req, joiner });
      }
    }

    // Someone may have asked more than once: from their old phone, then from a new one after
    // restoring their account (with the same invite or a rejoin key). Only their newest request
    // counts; an older one would put back the phone they replaced and push the new one out.
    // Every member sees the same requests, so they all pick the same one.
    const order = (r: NostrEvent) => `${String(r.created_at).padStart(12, '0')}:${r.id}`;
    const newest = new Map<string, string>();
    for (const { invite, req } of found) {
      const k = `${invite.groupId}:${req.pubkey}`;
      const best = newest.get(k);
      if (!best || order(req) > best) newest.set(k, order(req));
    }

    for (const { invite, req, joiner } of found) {
      if (newest.get(`${invite.groupId}:${req.pubkey}`) !== order(req)) continue;
      // Skip if this exact phone is already in (someone else let it in, or it never left).
      // Compare the phone's own key, not the person: a person restoring their account on a
      // new phone is already a member but that phone isn't, and must be let in.
      const fresh = await this.group(invite.groupId);
      if (this.deviceAlreadyIn(fresh, req.pubkey, joiner.keyPackage as unknown as NostrEvent)) continue;
      // A rejoin key only ever lets an existing member back in, never someone new.
      if (invite.membersOnly && !getGroupMemberPubkeys(fresh.state).includes(req.pubkey)) continue;
      const others = getGroupMemberPubkeys(fresh.state).filter((p) => p !== req.pubkey);
      const wait = admitDelay(others, this.pubkey, invite.createdBy, req.id);
      if (wait === null || this.now() < req.created_at * 1000 + wait) continue;
      try {
        await this.admit(invite, req.pubkey, joiner.displayName, joiner.keyPackage as unknown as NostrEvent, joiner.avatar ?? null);
        result.admitted.push({ groupId: invite.groupId, pubkey: req.pubkey });
      } catch (e) {
        // Another member may have admitted them at the same moment; the next tick will see it.
        console.warn('SliceWyse: could not admit a joiner yet', e);
      }
    }
  }

  /** True when the phone that made this join request is already one of the group's devices. */
  private deviceAlreadyIn(group: MarmotGroup, pubkey: string, keyPackage: NostrEvent): boolean {
    let requested: Uint8Array;
    try {
      requested = getKeyPackage(keyPackage as never).leafNode.signaturePublicKey;
    } catch {
      return false;
    }
    const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
    return getPubkeyLeafNodes(group.state, pubkey).some((leaf) => same(leaf.signaturePublicKey, requested));
  }

  private async readJoinRequest(req: NostrEvent, invite: KnownInvite) {
    try {
      if (req.kind !== JOIN_REQUEST_KIND || !verifyEvent(req)) return null;
      // Reject timestamps far in the future so a forged or replayed shell cannot win deduplication.
      if (req.created_at * 1000 > this.now() + 10 * 60 * 1000) return null;
      const body = JoinRequestSchema.parse(JSON.parse(nip44.v2.decrypt(req.content, hexToBytes(invite.keyHex))));
      // The key package must belong to the person who signed the request.
      if (body.keyPackage.pubkey !== req.pubkey) return null;
      return body;
    } catch {
      return null;
    }
  }

  private async admit(
    invite: KnownInvite,
    pubkey: string,
    displayName: string,
    keyPackage: NostrEvent,
    avatar: Avatar | null = null,
  ): Promise<void> {
    const groupId = invite.groupId;
    const before = await this.group(groupId);
    if (getPubkeyLeafNodes(before.state, pubkey).length === 0) {
      await this.client.groups.invite(groupId, keyPackage as never);
    } else {
      // They restored their account on a new phone. The group allows one entry per person,
      // so in one step: drop their old phone (it can't read anything new) and add the new one.
      const add = createInviteIntent({ keyPackageEvent: keyPackage as never, actorPubkey: this.pubkey });
      await this.client.groups.commit(groupId, {
        extraProposals: [Proposals.proposeRemoveUser(pubkey), ...(add.extraProposals ?? [])],
        welcomeRecipients: add.welcomeRecipients,
      });
    }

    // Make the newcomer an admin too, so they can let others in later.
    const current = this.view(await this.group(groupId)).adminPubkeys;
    const admins = [...new Set([...current, pubkey])];
    if (admins.length !== current.length) {
      await this.client.groups.commit(groupId, { extraProposals: [Proposals.proposeUpdateMetadata({ adminPubkeys: admins })] });
    }

    const joinedAt = this.now();
    if (!(await this.opts.groupStore.memberPubkeys(groupId)).includes(pubkey)) {
      await this.send(groupId, 'MEMBERSHIP_ADDED', {
        groupId,
        member: { pubkey, displayName, joinedAt, ...(avatar ? { avatar } : {}) },
        parentEventIds: [],
      });
    }
    const snapshot = await this.opts.groupStore.snapshot(groupId);
    if (snapshot) await this.send(groupId, 'GROUP_SNAPSHOT', { ...snapshot, admitted: { pubkey, inviteHash: invite.hash } });
    // The newcomer can't read anything from before they joined, so tell them the rejoin key.
    const rejoinKey = await this.rejoinKey(groupId);
    if (rejoinKey) await this.send(groupId, 'REJOIN_KEY_SET', { groupId, keyHex: rejoinKey });
  }
}
