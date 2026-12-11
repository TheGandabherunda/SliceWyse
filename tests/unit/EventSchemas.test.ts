import { describe, expect, it } from 'vitest';
import {
  ExpenseCreatedPayloadSchema,
  ExpenseDeletedPayloadSchema,
  GroupCreatedPayloadSchema,
  GroupUpdatedPayloadSchema,
  SettlementCreatedPayloadSchema,
} from '../../src/domain/events/EventSchemas';

const alice = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('Group event payloads are checked before they are applied', () => {
  it('accepts a complete GROUP_CREATED', () => {
    const payload = {
      type: 'GROUP_CREATED',
      groupId: 'grp_123',
      name: 'Road Trip',
      currency: 'INR',
      members: [{ pubkey: alice, displayName: 'Alice', joinedAt: 1700000000 }],
      keyVersion: 1,
      parentEventIds: [],
      createdAt: 1700000000,
    };
    expect(GroupCreatedPayloadSchema.parse(payload)).toEqual(payload);
  });

  it('rejects GROUP_CREATED without a name', () => {
    const r = GroupCreatedPayloadSchema.safeParse({ type: 'GROUP_CREATED', groupId: 'grp_123', currency: 'INR', members: [], createdAt: 1 });
    expect(r.success).toBe(false);
  });

  it('accepts a rename (GROUP_UPDATED with a new name)', () => {
    const r = GroupUpdatedPayloadSchema.safeParse({ type: 'GROUP_UPDATED', groupId: 'grp_123', name: 'Goa 2026', parentEventIds: [], updatedAt: 1 });
    expect(r.success).toBe(true);
  });

  it('accepts a complete EXPENSE_CREATED', () => {
    const parsed = ExpenseCreatedPayloadSchema.parse({
      type: 'EXPENSE_CREATED',
      id: 'exp_001',
      groupId: 'grp_123',
      title: 'Fuel',
      amountCents: 4500,
      currency: 'INR',
      paidBy: [{ pubkey: alice, amountCents: 4500 }],
      splits: [{ pubkey: alice, amountCents: 4500 }],
      splitType: 'EQUAL',
      date: 1700000100,
      parentEventIds: [],
      createdBy: alice,
    });
    expect(parsed.amountCents).toBe(4500);
  });

  it('rejects an expense with a negative amount', () => {
    const r = ExpenseCreatedPayloadSchema.safeParse({
      type: 'EXPENSE_CREATED',
      id: 'exp_001',
      groupId: 'grp_123',
      title: 'Fuel',
      amountCents: -500,
      currency: 'INR',
      paidBy: [],
      splits: [],
      splitType: 'EQUAL',
      date: 1700000100,
      createdBy: alice,
    });
    expect(r.success).toBe(false);
  });

  it('only accepts EXPENSE_DELETED that actually marks it deleted', () => {
    const base = { type: 'EXPENSE_DELETED', id: 'exp_001', groupId: 'grp_123', parentEventIds: [] };
    expect(ExpenseDeletedPayloadSchema.safeParse({ ...base, isDeleted: true }).success).toBe(true);
    expect(ExpenseDeletedPayloadSchema.safeParse({ ...base, isDeleted: false }).success).toBe(false);
  });

  it('accepts a complete SETTLEMENT_CREATED', () => {
    const parsed = SettlementCreatedPayloadSchema.parse({
      type: 'SETTLEMENT_CREATED',
      id: 'set_001',
      groupId: 'grp_123',
      payer: 'pubkey_bob',
      payee: 'pubkey_alice',
      amountCents: 2000,
      currency: 'INR',
      date: 1700000200,
      parentEventIds: [],
      createdBy: 'pubkey_bob',
    });
    expect(parsed.amountCents).toBe(2000);
  });
});
