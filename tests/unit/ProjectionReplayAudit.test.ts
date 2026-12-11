import { describe, expect, it, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { db } from '../../src/infrastructure/db/SliceWyseDatabase';
import { syncCoordinator } from '../../src/application/services/SyncCoordinator';
import { CreateGroupUseCase } from '../../src/application/use-cases/CreateGroupUseCase';
import { CreateInviteLinkUseCase } from '../../src/application/use-cases/CreateInviteLinkUseCase';
import { AcceptInviteLinkUseCase } from '../../src/application/use-cases/AcceptInviteLinkUseCase';
import { FulfillJoinRequestUseCase } from '../../src/application/use-cases/FulfillJoinRequestUseCase';
import { AddExpenseUseCase } from '../../src/application/use-cases/AddExpenseUseCase';
import { UpdateExpenseUseCase } from '../../src/application/use-cases/UpdateExpenseUseCase';
import { DeleteExpenseUseCase } from '../../src/application/use-cases/DeleteExpenseUseCase';
import { SettleUpUseCase } from '../../src/application/use-cases/SettleUpUseCase';
import { RemoveMemberUseCase } from '../../src/application/use-cases/RemoveMemberUseCase';
import { DexieGroupRepository } from '../../src/infrastructure/repositories/DexieGroupRepository';
import { DexieExpenseRepository } from '../../src/infrastructure/repositories/DexieExpenseRepository';
import { DexieSettlementRepository } from '../../src/infrastructure/repositories/DexieSettlementRepository';
import { EventValidationPipeline } from '../../src/domain/services/EventValidationPipeline';
import { eventDagService } from '../../src/domain/services/EventDagService';
import { aesGcmCryptoService } from '../../src/infrastructure/crypto/AesGcmCryptoService';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { bytesToHex } from 'nostr-tools/utils';

describe('ADR-005 Commit 7: Architecture Verification & Replay Audit', () => {
  const aliceSecretBytes = generateSecretKey();
  const aliceSecretHex = bytesToHex(aliceSecretBytes);
  const alicePubkey = getPublicKey(aliceSecretBytes);

  const bobSecretBytes = generateSecretKey();
  const bobSecretHex = bytesToHex(bobSecretBytes);
  const bobPubkey = getPublicKey(bobSecretBytes);

  const charlieSecretBytes = generateSecretKey();
  const charlieSecretHex = bytesToHex(charlieSecretBytes);
  const charliePubkey = getPublicKey(charlieSecretBytes);

  const groupRepo = new DexieGroupRepository();
  const expenseRepo = new DexieExpenseRepository();
  const settlementRepo = new DexieSettlementRepository();

  /**
   * Ids of every event stored for the group so far. The next event names all of them as its
   * parents, so replay order follows the order events really happened in.
   *
   * The test used to take "the last row" as the single parent, but db.events comes back sorted
   * by event id (random), not by when events were saved. About 1 run in 8 that picked an event
   * from before the latest one, so a later delete could replay before the expense it deletes.
   */
  async function allEventIds(groupId: string): Promise<string[]> {
    return (await db.events.where('groupId').equals(groupId).toArray()).map((e) => e.id);
  }

  beforeEach(async () => {
    await db.identities.clear();
    await db.group_keys.clear();
    await db.groups.clear();
    await db.members.clear();
    await db.expenses.clear();
    await db.settlements.clear();
    await db.events.clear();
    await db.sync_queue.clear();

    // Alice is active identity
    await db.identities.add({
      pubkey: alicePubkey,
      secretKey: aliceSecretHex,
      displayName: 'Alice',
      isCurrent: 1,
      createdAt: Date.now(),
    });
  });

  it('verifies complete domain lifecycle, disposable projections, and deterministic replay', async () => {
    vi.spyOn(syncCoordinator, 'processSyncQueue').mockResolvedValue(undefined);

    const createGroup = new CreateGroupUseCase();
    const createInvite = new CreateInviteLinkUseCase(groupRepo);
    const acceptInvite = new AcceptInviteLinkUseCase();
    const fulfillJoin = new FulfillJoinRequestUseCase();
    const addExpense = new AddExpenseUseCase();
    const updateExpense = new UpdateExpenseUseCase();
    const deleteExpense = new DeleteExpenseUseCase();
    const settleUp = new SettleUpUseCase();
    const removeMember = new RemoveMemberUseCase();

    // Step 1: Create Group (Alice)
    const initialGroup = await createGroup.execute({
      name: 'Full Audit Trip',
      currency: 'USD',
    });
    const groupId = initialGroup.id;

    // Step 2: Create Invite Link (Alice)
    const invite = await createInvite.execute({ groupId, relayUrl: 'wss://relay.damus.io' });

    // Step 3: Accept Invitation (Bob)
    await db.identities.clear();
    await db.identities.add({
      pubkey: bobPubkey,
      secretKey: bobSecretHex,
      displayName: 'Bob',
      isCurrent: 1,
      createdAt: Date.now(),
    });

    const rawPayload = {
      type: 'GROUP_INVITATION',
      groupId,
      groupName: 'Full Audit Trip',
      currency: 'USD',
      inviterPubkey: alicePubkey,
      groupKeyHex: (await syncCoordinator.getGroupKey(groupId, 1))!.groupKeyHex,
      keyVersion: 1,
      createdAt: Date.now(),
    };
    const encryptedInvite = await aesGcmCryptoService.encrypt(
      JSON.stringify(rawPayload),
      invite.invKeyHex
    );

    const acceptResult = await acceptInvite.execute({
      groupId,
      invKeyHex: invite.invKeyHex,
      encryptedEventContent: encryptedInvite,
    });
    expect(acceptResult.groupId).toBe(groupId);

    // Verify Bob has zero group projection prior to fulfillment
    const groupBeforeFulfill = await groupRepo.getGroupById(groupId);
    expect(groupBeforeFulfill?.hasMember(bobPubkey)).toBe(false);

    // Step 4: Fulfill Join Request (Alice auto-fulfills Bob's join request)
    await db.identities.clear();
    await db.identities.add({
      pubkey: alicePubkey,
      secretKey: aliceSecretHex,
      displayName: 'Alice',
      isCurrent: 1,
      createdAt: Date.now(),
    });

    await fulfillJoin.execute({
      groupId,
      joiningPubkey: bobPubkey,
      joiningMember: { pubkey: bobPubkey, displayName: 'Bob', joinedAt: Date.now() },
      invitationKeyVersion: 1,
    });

    const groupWithBob = await groupRepo.getGroupById(groupId);
    expect(groupWithBob?.hasMember(bobPubkey)).toBe(true);

    // Step 5: Add Expenses. Each new event names the event(s) the previous step added as its
    // parents, so the replay below sees the true order.
    const seen = new Set(await allEventIds(groupId));
    const addedSince = async (): Promise<string[]> => {
      const now = await allEventIds(groupId);
      const fresh = now.filter((id) => !seen.has(id));
      fresh.forEach((id) => seen.add(id));
      return fresh;
    };

    const expense1 = await addExpense.execute({
      groupId,
      title: 'Groceries',
      amountCents: 8000,
      currency: 'USD',
      paidByPubkey: alicePubkey,
      parentEventIds: [...seen],
    });
    const afterExpense1 = await addedSince();
    expect(afterExpense1).toHaveLength(1);

    const expense2 = await addExpense.execute({
      groupId,
      title: 'Taxi',
      amountCents: 4000,
      currency: 'USD',
      paidByPubkey: bobPubkey,
      parentEventIds: afterExpense1,
    });
    const afterExpense2 = await addedSince();
    expect(afterExpense2).toHaveLength(1);

    // Step 6: Update Expense 1
    const updatedExpense1 = await updateExpense.execute({
      expenseId: expense1.id,
      groupId,
      title: 'Organic Groceries',
      amountCents: 9500,
      parentEventId: afterExpense2[0]!,
    });
    expect(updatedExpense1.title).toBe('Organic Groceries');
    const afterUpdate = await addedSince();
    expect(afterUpdate).toHaveLength(1);

    // Step 7: Create Settlement (Bob settles $30 to Alice)
    const settlement = await settleUp.execute({
      groupId,
      payerPubkey: bobPubkey,
      payeePubkey: alicePubkey,
      amountCents: 3000,
      currency: 'USD',
    });
    expect(settlement).toBeDefined();
    const afterSettlement = await addedSince();
    expect(afterSettlement).toHaveLength(1);

    // Step 8: Delete Expense 2. Its parent is the update (which comes after expense 2), not the
    // settle-up: settle-ups record no parents, so a delete hung off one could replay too early.
    const deletedExpense2 = await deleteExpense.execute({
      expenseId: expense2.id,
      groupId,
      parentEventId: afterUpdate[0]!,
    });
    expect(deletedExpense2.isDeleted).toBe(true);

    // Capture Canonical State before wiping projections
    const preWipeGroup = await groupRepo.getGroupById(groupId);
    const preWipeExpenses = await expenseRepo.getExpensesByGroupId(groupId);
    const preWipeSettlements = await settlementRepo.getSettlementsByGroupId(groupId);
    const storedEvents = await db.events.where('groupId').equals(groupId).toArray();

    expect(storedEvents.length).toBeGreaterThanOrEqual(6);

    // -----------------------------------------------------------------------
    // DISPOSABLE PROJECTION REPLAY AUDIT
    // -----------------------------------------------------------------------
    // Wipe all projection tables completely
    await db.groups.clear();
    await db.members.clear();
    await db.expenses.clear();
    await db.settlements.clear();

    expect(await groupRepo.getGroupById(groupId)).toBeNull();
    expect(await expenseRepo.getExpensesByGroupId(groupId)).toHaveLength(0);
    expect(await settlementRepo.getSettlementsByGroupId(groupId)).toHaveLength(0);

    // Replay 1: Reconstruct strictly from db.events in DAG topological order
    const validatedEvents: any[] = [];
    for (const record of storedEvents) {
      const rawNostrEvent = JSON.parse(record.rawEvent);
      const validated = await EventValidationPipeline.validateAndDecryptEvent(
        rawNostrEvent,
        async (gId: string) => db.group_keys.where('groupId').equals(gId).toArray()
      );
      if (validated.isValid) {
        validatedEvents.push(validated);
      }
    }

    const dagNodes = validatedEvents.map((v) => ({
      eventId: v.event.id,
      kind: v.event.kind,
      pubkey: v.event.pubkey,
      createdAt: v.event.created_at,
      groupId: v.groupId,
      parentEventIds: v.parentEventIds,
      payload: v.payload,
    }));

    const sortedNodes = eventDagService.sortNodesTopologically(dagNodes);

    for (const node of sortedNodes) {
      const val = validatedEvents.find((v) => v.event.id === node.eventId)!;
      await (syncCoordinator as any).persistAndReduceValidatedEvent(val);
    }

    const replayedGroup1 = await groupRepo.getGroupById(groupId);
    const replayedExpenses1 = await expenseRepo.getExpensesByGroupId(groupId);
    const replayedSettlements1 = await settlementRepo.getSettlementsByGroupId(groupId);

    expect(replayedGroup1?.name).toBe(preWipeGroup?.name);
    expect(replayedGroup1?.members.map((m) => m.pubkey.value)).toEqual(
      preWipeGroup?.members.map((m) => m.pubkey.value)
    );
    expect(replayedExpenses1).toHaveLength(preWipeExpenses.length);
    expect(replayedSettlements1).toHaveLength(preWipeSettlements.length);

    // -----------------------------------------------------------------------
    // REPLAY IDEMPOTENCY AUDIT
    // -----------------------------------------------------------------------
    // Replay the exact same event log a SECOND time without wiping
    for (const node of sortedNodes) {
      const val = validatedEvents.find((v) => v.event.id === node.eventId)!;
      await (syncCoordinator as any).persistAndReduceValidatedEvent(val);
    }

    const replayedGroup2 = await groupRepo.getGroupById(groupId);
    const replayedExpenses2 = await expenseRepo.getExpensesByGroupId(groupId);
    const replayedSettlements2 = await settlementRepo.getSettlementsByGroupId(groupId);

    expect(replayedGroup2?.members).toHaveLength(replayedGroup1!.members.length);
    expect(replayedExpenses2.length).toBe(replayedExpenses1.length);
    expect(replayedSettlements2.length).toBe(replayedSettlements1.length);
  });
});
