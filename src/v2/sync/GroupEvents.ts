/**
 * SliceWyse domain events carried inside Marmot (MLS) group messages.
 *
 * Each event is an unsigned Nostr "rumor" of kind GROUP_EVENT_KIND whose content is
 * JSON `{ v, type, payload }`. Marmot encrypts it for the group, so relays only ever see
 * ciphertext. The rumor id is the event's identity, which makes applying it idempotent.
 */
import { createApplicationMessageIntent, deserializeApplicationData } from '@internet-privacy/marmot-ts';
import { getEventHash } from 'nostr-tools';
import { z } from 'zod';
import {
  ExpenseCreatedPayloadSchema,
  ExpenseDeletedPayloadSchema,
  ExpenseUpdatedPayloadSchema,
  GroupCreatedPayloadSchema,
  GroupUpdatedPayloadSchema,
  MembershipAddedPayloadSchema,
  MembershipRemovedPayloadSchema,
  SettlementCreatedPayloadSchema,
  SettlementDeletedPayloadSchema,
} from '../../domain/events/EventSchemas';
import { AvatarSchema } from '../../domain/value-objects/Avatar';

export const GROUP_EVENT_KIND = 31500;
export const GROUP_EVENT_VERSION = 1;

const hex64 = z.string().regex(/^[0-9a-f]{64}$/);

/** A full copy of the group's records, sent to someone who has just joined. */
export const GroupSnapshotPayloadSchema = z.object({
  groupId: z.string().min(1).max(128),
  group: GroupCreatedPayloadSchema.omit({ type: true }),
  expenses: z.array(ExpenseCreatedPayloadSchema).max(10_000),
  settlements: z.array(SettlementCreatedPayloadSchema.extend({ isDeleted: z.boolean().default(false) })).max(10_000),
  /** Who this snapshot was sent for, and which invite they used (lets them clear "waiting to join"). */
  admitted: z.object({ pubkey: hex64, inviteHash: hex64 }).optional(),
  /** How members want to be paid back, as shared so far. Each was set by that member. */
  paymentDetails: z
    .array(
      z.object({
        pubkey: hex64,
        upiId: z.union([z.literal(''), z.string().regex(/^[a-z0-9._-]{2,256}@[a-z][a-z0-9.-]{1,63}$/)]),
        paymentLink: z.union([z.literal(''), z.string().url().startsWith('https://').max(300)]),
        updatedAt: z.number().int().positive(),
      }),
    )
    .max(500)
    .default([]),
});

/**
 * An invite link was made. Shared inside the encrypted group so that ANY member who is
 * online can recognise and admit someone using it — the person who made it can be offline.
 * Only values derived from the link's secret are shared, never the secret itself.
 */
export const InviteCreatedPayloadSchema = z.object({
  groupId: z.string().min(1),
  /** Public id of the invite: join requests are tagged with it. */
  hash: hex64,
  /** Key that decrypts join requests made with this invite. */
  keyHex: hex64,
  expiresAt: z.number().int().positive(),
  createdBy: hex64,
});

/**
 * The group's rejoin key: lets a member who restored their account on a new phone get back in
 * without a new invite. Shared only inside the encrypted group. Members only ever let back in
 * someone who is already a member, so the key alone can't add a stranger. The first one any
 * member sees wins; every phone agrees on it (lowest key on a tie).
 */
export const RejoinKeySetPayloadSchema = z.object({
  groupId: z.string().min(1),
  keyHex: hex64,
});

/**
 * How someone wants to be paid back, shared only with the groups they're in.
 * Empty strings mean "not shared". Only the person themself can set theirs.
 */
export const MemberPaymentDetailsPayloadSchema = z.object({
  groupId: z.string().min(1),
  pubkey: hex64,
  upiId: z.union([z.literal(''), z.string().regex(/^[a-z0-9._-]{2,256}@[a-z][a-z0-9.-]{1,63}$/)]),
  paymentLink: z.union([z.literal(''), z.string().url().startsWith('https://').max(300)]),
  updatedAt: z.number().int().positive(),
});

/** A member changed their own name; the newest change wins. Only the person themself can send it. */
export const MemberProfileUpdatedPayloadSchema = z.object({
  groupId: z.string().min(1),
  pubkey: hex64,
  displayName: z.string().trim().min(1).max(40),
  updatedAt: z.number().int().positive(),
  /**
   * Their avatar now: null = back to initials. Missing (an older app, or a name-only change from
   * one) leaves the avatar as it is. A value that doesn't parse is treated as missing.
   */
  avatar: AvatarSchema.nullable().optional().catch(undefined),
});

const schemas = {
  GROUP_CREATED: GroupCreatedPayloadSchema,
  GROUP_UPDATED: GroupUpdatedPayloadSchema,
  MEMBERSHIP_ADDED: MembershipAddedPayloadSchema,
  MEMBERSHIP_REMOVED: MembershipRemovedPayloadSchema,
  EXPENSE_CREATED: ExpenseCreatedPayloadSchema,
  EXPENSE_UPDATED: ExpenseUpdatedPayloadSchema,
  EXPENSE_DELETED: ExpenseDeletedPayloadSchema,
  SETTLEMENT_CREATED: SettlementCreatedPayloadSchema,
  SETTLEMENT_DELETED: SettlementDeletedPayloadSchema,
  GROUP_SNAPSHOT: GroupSnapshotPayloadSchema,
  INVITE_CREATED: InviteCreatedPayloadSchema,
  MEMBER_PAYMENT_DETAILS: MemberPaymentDetailsPayloadSchema,
  MEMBER_PROFILE_UPDATED: MemberProfileUpdatedPayloadSchema,
  REJOIN_KEY_SET: RejoinKeySetPayloadSchema,
} as const;

/** Event types whose payload has no `type` field of its own. */
const UNTYPED_PAYLOADS: ReadonlySet<GroupEventType> = new Set([
  'GROUP_SNAPSHOT',
  'INVITE_CREATED',
  'MEMBER_PAYMENT_DETAILS',
  'MEMBER_PROFILE_UPDATED',
  'REJOIN_KEY_SET',
]);

export type GroupEventType = keyof typeof schemas;
export type GroupEventPayload<T extends GroupEventType> = z.output<(typeof schemas)[T]>;
/** What a sender passes in: the payload without its `type`, which comes from the event type. */
export type GroupEventInput<T extends GroupEventType> = Omit<z.input<(typeof schemas)[T]>, 'type'>;

interface GroupEventOf<T extends GroupEventType> {
  /** Rumor id: unique and stable for this event. */
  id: string;
  /** Who sent it (the rumor's author). */
  author: string;
  createdAt: number;
  type: T;
  payload: GroupEventPayload<T>;
}

/** One decoded event. Checking `type` narrows `payload`. */
export type GroupEvent<T extends GroupEventType = GroupEventType> = T extends GroupEventType ? GroupEventOf<T> : never;

/**
 * Builds the Marmot send intent for one domain event, plus the validated event itself so
 * the sender can apply exactly what it sent (senders don't receive their own messages back).
 */
export function groupEventIntent<T extends GroupEventType>(author: string, type: T, payload: GroupEventInput<T>) {
  const parsed = schemas[type].parse(UNTYPED_PAYLOADS.has(type) ? payload : { ...payload, type }) as GroupEventPayload<T>;
  const rumor = {
    kind: GROUP_EVENT_KIND,
    pubkey: author,
    created_at: Math.floor(Date.now() / 1000),
    tags: [['t', type]],
    content: JSON.stringify({ v: GROUP_EVENT_VERSION, type, payload: parsed }),
  };
  const id = getEventHash(rumor);
  const event = { id, author, createdAt: rumor.created_at, type, payload: parsed } as GroupEvent<T>;
  const signed = { ...rumor, id };
  return { id, event, rumor: signed, intent: createApplicationMessageIntent(signed) };
}

/** An unsigned SliceWyse rumor as built by groupEventIntent, kept so it can be sent again unchanged. */
export type GroupEventRumor = ReturnType<typeof groupEventIntent>['rumor'];

/** The send intent for a rumor built earlier; resending keeps its id, so receivers apply it once. */
export function resendIntent(rumor: GroupEventRumor) {
  return createApplicationMessageIntent(rumor);
}

export type DecodeResult = { ok: true; event: GroupEvent } | { ok: false; reason: string };

/** Turns a decrypted Marmot application message back into a validated domain event. */
export function decodeGroupEvent(data: Uint8Array): DecodeResult {
  let rumor: { id: string; kind: number; pubkey: string; created_at: number; content: string };
  try {
    rumor = deserializeApplicationData(data) as typeof rumor;
  } catch (e) {
    return { ok: false, reason: `not an application rumor: ${(e as Error).message}` };
  }
  if (rumor.kind !== GROUP_EVENT_KIND) return { ok: false, reason: `ignored kind ${rumor.kind}` };

  let body: { v?: unknown; type?: unknown; payload?: unknown };
  try {
    body = JSON.parse(rumor.content);
  } catch {
    return { ok: false, reason: 'content is not JSON' };
  }
  if (body.v !== GROUP_EVENT_VERSION) return { ok: false, reason: `unsupported version ${String(body.v)}` };
  const type = body.type as GroupEventType;
  const schema = schemas[type];
  if (!schema) return { ok: false, reason: `unknown type ${String(body.type)}` };
  const parsed = schema.safeParse(body.payload);
  if (!parsed.success) return { ok: false, reason: `invalid ${type}: ${parsed.error.issues[0]?.message ?? 'bad payload'}` };

  return {
    ok: true,
    event: { id: rumor.id, author: rumor.pubkey, createdAt: rumor.created_at, type, payload: parsed.data } as GroupEvent,
  };
}
