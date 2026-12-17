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
import { nip44, type Event as NostrEvent } from 'nostr-tools';
import { bytesToHex, hexToBytes, randomBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { z } from 'zod';
import type { AccountSigner } from './signers';
import { cryptoProvider } from './cryptoProvider';
import { AvatarSchema, type Avatar } from '../../domain/value-objects/Avatar';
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
import { INVITE_TTL_MS, inviteFragment, inviteKeys, newInviteSecret, type InviteLinkData } from './invites';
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

/**
 * How long each member waits after the one before them in line to let a newcomer in.
 * Two members letting the same person in at once splits the group's encryption into two
 * versions, and whoever ends up on the losing one stops seeing the others' expenses. So
 * members take turns: the person who made the invite goes first, then everyone else in an
 * order every phone works out the same way, one turn apart.
 */
export const ADMIT_TURN_MS = 60_000;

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
}

export interface TickResult {
  /** Groups whose records changed. */
  changedGroups: string[];
  /** Groups we joined this tick. */
  joined: string[];
  /** People we let in this tick (pubkey per group). */
  admitted: Array<{ groupId: string; pubkey: string }>;
}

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

  private async rememberInvite(invite: KnownInvite): Promise<void> {
    const list = (await this.invites()).filter((i) => i.hash !== invite.hash && i.expiresAt > this.now());
    list.push(invite);
    await this.setList('invites', list);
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
   * Makes an invite link for a group. The secret goes only into the link; the group learns
   * the invite's id and key (inside the encryption) so any member can admit people with it.
   */
  async createInvite(groupId: string, appUrl: string): Promise<{ link: string; data: InviteLinkData }> {
    const group = await this.group(groupId);
    const secret = newInviteSecret();
    const keys = inviteKeys(secret);
    const expiresAt = this.now() + INVITE_TTL_MS;
    await this.send(groupId, 'INVITE_CREATED', { groupId, hash: keys.hash, keyHex: keys.keyHex, expiresAt, createdBy: this.pubkey });
    await this.rememberInvite({ groupId, hash: keys.hash, keyHex: keys.keyHex, expiresAt, createdBy: this.pubkey });
    const view = this.view(group);
    const data: InviteLinkData = { secret, groupName: view.name, invitedBy: this.opts.displayName, relays: view.relays, expiresAt };
    return { link: `${appUrl.replace(/#.*$/, '')}${inviteFragment(data)}`, data };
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
    const result: TickResult = { changedGroups: [], joined: [], admitted: [] };
    await this.flushOutbox();
    await this.acceptWelcomes(result);
    for (const groupId of (await this.client.groups.listIds()).map(asHexId)) {
      if (await this.syncGroup(groupId)) result.changedGroups.push(groupId);
    }
    await this.admitJoiners(result);
    return result;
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
    group.on('applicationMessage', onMessage);
    try {
      for await (const _ of group.ingest([...events].sort((a, b) => a.created_at - b.created_at) as never)) {
        /* drain */
      }
    } finally {
      group.off('applicationMessage', onMessage);
    }
    if (events.length) {
      // Re-read a little before the newest message next time, in case relays were slow.
      const newest = Math.max(...events.map((e) => e.created_at));
      await this.opts.state.setItem(sinceKey, Math.max(0, newest - 120));
    }

    for (const e of decoded) {
      if (e.type === 'INVITE_CREATED') {
        const p = e.payload as GroupEventPayload<'INVITE_CREATED'>;
        if (p.groupId === groupId && p.expiresAt > this.now()) {
          await this.rememberInvite({ groupId, hash: p.hash, keyHex: p.keyHex, expiresAt: p.expiresAt, createdBy: p.createdBy });
        }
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
    const invites = (await this.invites()).filter((i) => i.expiresAt > this.now());
    if (invites.length === 0) return;
    const myGroups = new Set((await this.client.groups.listIds()).map(asHexId));

    for (const invite of invites) {
      if (!myGroups.has(invite.groupId)) continue;
      const group = await this.group(invite.groupId);
      if (!group.groupData) continue;
      const { relays } = this.view(group);
      const requests = (await this.opts.network.request(relays, { kinds: [JOIN_REQUEST_KIND], '#h': [invite.hash] } as never)) as NostrEvent[];

      for (const req of requests) {
        const joiner = await this.readJoinRequest(req, invite);
        if (!joiner) continue;
        // Skip if this exact phone is already in (someone else let it in, or it never left).
        // Compare the phone's own key, not the person: a person restoring their account on a
        // new phone is already a member but that phone isn't, and must be let in.
        const fresh = await this.group(invite.groupId);
        if (this.deviceAlreadyIn(fresh, req.pubkey, joiner.keyPackage as unknown as NostrEvent)) continue;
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
  }
}
