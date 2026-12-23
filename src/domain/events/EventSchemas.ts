import { z } from 'zod';
import { AvatarSchema } from '../value-objects/Avatar';

/** Keep in step with SplitType in src/domain/entities/Expense.ts. */
export const SPLIT_TYPES = ['EQUAL', 'EXACT', 'PERCENTAGE', 'SHARES', 'ADJUSTMENT'] as const;

/**
 * A member as described inside a group. `avatar` is optional so older apps (which drop fields they
 * don't know) keep working; an avatar that doesn't parse is dropped rather than rejecting the member.
 */
export const GroupMemberSchema = z.object({
  pubkey: z.string().min(1).max(128),
  displayName: z.string().min(1).max(80),
  joinedAt: z.number(),
  avatar: AvatarSchema.nullable().optional().catch(undefined),
});

export const GroupCreatedPayloadSchema = z.object({
  type: z.literal('GROUP_CREATED'),
  groupId: z.string().min(1).max(128),
  name: z.string().min(1).max(200),
  currency: z.string().min(1).max(16),
  members: z.array(GroupMemberSchema).max(500),
  keyVersion: z.number().int().positive().default(1),
  parentEventIds: z.array(z.string().max(128)).max(50).default([]),
  createdAt: z.number(),
});

export const GroupUpdatedPayloadSchema = z.object({
  type: z.literal('GROUP_UPDATED'),
  groupId: z.string().min(1).max(128),
  name: z.string().min(1).max(200).optional(),
  currency: z.string().min(1).max(16).optional(),
  keyVersion: z.number().int().positive().optional(),
  parentEventIds: z.array(z.string().max(128)).max(50).default([]),
  updatedAt: z.number(),
});

export const MembershipAddedPayloadSchema = z.object({
  type: z.literal('MEMBERSHIP_ADDED'),
  groupId: z.string().min(1).max(128),
  member: GroupMemberSchema,
  keyVersion: z.number().int().positive().optional(),
  parentEventIds: z.array(z.string().max(128)).max(50).default([]),
});

export const MembershipRemovedPayloadSchema = z.object({
  type: z.literal('MEMBERSHIP_REMOVED'),
  groupId: z.string().min(1).max(128),
  removedPubkey: z.string().min(1).max(128),
  keyVersion: z.number().int().positive().optional(),
  parentEventIds: z.array(z.string().max(128)).max(50).default([]),
});

export const ExpenseCreatedPayloadSchema = z.object({
  type: z.literal('EXPENSE_CREATED').optional(),
  id: z.string().min(1).max(128),
  groupId: z.string().min(1).max(128),
  title: z.string().min(1).max(200),
  amountCents: z.number().int().nonnegative(),
  currency: z.string().min(1).max(16),
  paidBy: z
    .array(
      z.object({
        pubkey: z.string().min(1).max(128),
        amountCents: z.number().int().nonnegative(),
      })
    )
    .max(500),
  splits: z
    .array(
      z.object({
        pubkey: z.string().min(1).max(128),
        amountCents: z.number().int().nonnegative(),
      })
    )
    .max(500),
  splitType: z.enum(SPLIT_TYPES),
  date: z.number(),
  revision: z.number().int().positive().default(1),
  parentEventIds: z.array(z.string().max(128)).max(50).default([]),
  isDeleted: z.boolean().default(false),
  createdBy: z.string().min(1).max(128),
});

export const ExpenseUpdatedPayloadSchema = z.object({
  type: z.literal('EXPENSE_UPDATED'),
  id: z.string().min(1).max(128),
  groupId: z.string().min(1).max(128),
  title: z.string().min(1).max(200).optional(),
  amountCents: z.number().int().nonnegative().optional(),
  currency: z.string().min(1).max(16).optional(),
  paidBy: z
    .array(
      z.object({
        pubkey: z.string().min(1).max(128),
        amountCents: z.number().int().nonnegative(),
      })
    )
    .max(500)
    .optional(),
  splits: z
    .array(
      z.object({
        pubkey: z.string().min(1).max(128),
        amountCents: z.number().int().nonnegative(),
      })
    )
    .max(500)
    .optional(),
  splitType: z.enum(SPLIT_TYPES).optional(),
  date: z.number().int().nonnegative().optional(),
  revision: z.number().int().positive(),
  parentEventIds: z.array(z.string().max(128)).max(50).default([]),
  isDeleted: z.boolean().optional(),
});

export const ExpenseDeletedPayloadSchema = z.object({
  type: z.literal('EXPENSE_DELETED'),
  id: z.string().min(1).max(128),
  groupId: z.string().min(1).max(128),
  parentEventIds: z.array(z.string().max(128)).max(50).default([]),
  isDeleted: z.literal(true),
});

export const SettlementCreatedPayloadSchema = z.object({
  type: z.literal('SETTLEMENT_CREATED').optional(),
  id: z.string().min(1).max(128),
  groupId: z.string().min(1).max(128),
  payer: z.string().min(1).max(128),
  payee: z.string().min(1).max(128),
  amountCents: z.number().int().positive(),
  currency: z.string().min(1).max(16),
  date: z.number(),
  parentEventIds: z.array(z.string().max(128)).max(50).default([]),
  createdBy: z.string().min(1).max(128),
});

export const SettlementDeletedPayloadSchema = z.object({
  type: z.literal('SETTLEMENT_DELETED'),
  id: z.string().min(1).max(128),
  groupId: z.string().min(1).max(128),
  parentEventIds: z.array(z.string().max(128)).max(50).default([]),
  isDeleted: z.literal(true),
});

export type GroupCreatedPayload = z.infer<typeof GroupCreatedPayloadSchema>;
export type GroupUpdatedPayload = z.infer<typeof GroupUpdatedPayloadSchema>;
export type MembershipAddedPayload = z.infer<typeof MembershipAddedPayloadSchema>;
export type MembershipRemovedPayload = z.infer<typeof MembershipRemovedPayloadSchema>;
export type ExpenseCreatedPayload = z.infer<typeof ExpenseCreatedPayloadSchema>;
export type ExpenseUpdatedPayload = z.infer<typeof ExpenseUpdatedPayloadSchema>;
export type ExpenseDeletedPayload = z.infer<typeof ExpenseDeletedPayloadSchema>;
export type SettlementCreatedPayload = z.infer<typeof SettlementCreatedPayloadSchema>;
export type SettlementDeletedPayload = z.infer<typeof SettlementDeletedPayloadSchema>;

