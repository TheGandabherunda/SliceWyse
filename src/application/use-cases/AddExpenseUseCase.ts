import { Expense, type SplitType } from '../../domain/entities/Expense';
import { Money } from '../../domain/value-objects/Money';
import { calculateSplit, checkPayers } from '../../domain/services/SplitCalculator';
import { identityService } from '../../infrastructure/identity/IdentityService';
import { DexieExpenseRepository } from '../../infrastructure/repositories/DexieExpenseRepository';
import { DexieGroupRepository } from '../../infrastructure/repositories/DexieGroupRepository';
import { syncCoordinator } from '../services/SyncCoordinator';

export interface AddExpenseInput {
  groupId: string;
  title: string;
  amountCents: number;
  currency?: string;
  /** Single payer of the whole amount. Ignored when `payerAmounts` is given. */
  paidByPubkey?: string;
  /** Several payers: pubkey -> minor units paid. Must add up to the total. */
  payerAmounts?: Record<string, number>;
  participantPubkeys?: string[];
  splitType?: SplitType;
  exactSplits?: Record<string, number>; // pubkey -> amountCents if EXACT
  /**
   * Already-calculated shares (pubkey -> minor units), e.g. from SplitCalculator on the
   * add-expense screen. Must add up to the total. Takes precedence over computing them here.
   */
  splitAmounts?: Record<string, number>;
  /** When the expense happened (ms). Defaults to now. */
  date?: number;
  parentEventIds?: string[];
}

export class AddExpenseUseCase {
  constructor(
    private expenseRepo = new DexieExpenseRepository(),
    private groupRepo = new DexieGroupRepository()
  ) {}

  async execute(input: AddExpenseInput): Promise<Expense> {
    const currentIdentity = await identityService.getCurrentIdentity();
    if (!currentIdentity) {
      throw new Error('User identity required to create expense');
    }

    const currency = input.currency || 'USD';
    const totalMoney = new Money(input.amountCents, currency);

    // Who paid: one person for everything, or several that add up to the total.
    let payerCents: Record<string, number>;
    if (input.payerAmounts) {
      const checked = checkPayers({ totalCents: totalMoney.amountCents, paid: input.payerAmounts });
      if (!checked.ok) throw new Error(checked.problem);
      payerCents = checked.amounts;
    } else if (input.paidByPubkey) {
      payerCents = { [input.paidByPubkey]: totalMoney.amountCents };
    } else {
      throw new Error('Choose who paid');
    }
    const paidBy = Object.entries(payerCents).map(([pubkey, cents]) => ({ pubkey, amount: new Money(cents, currency) }));

    const group = await this.groupRepo.getGroupById(input.groupId);
    const splitType = input.splitType || 'EQUAL';

    // Each person's share, always adding up exactly to the total.
    let shareCents: Record<string, number>;
    if (input.splitAmounts) {
      const entries = Object.entries(input.splitAmounts).filter(([, v]) => v !== 0);
      const sum = entries.reduce((s, [, v]) => s + v, 0);
      if (entries.length === 0) throw new Error('Choose at least one person');
      if (entries.some(([, v]) => !Number.isInteger(v) || v < 0)) throw new Error('Shares must be whole, non-negative amounts');
      if (sum !== totalMoney.amountCents) throw new Error('Shares must add up to the total');
      shareCents = Object.fromEntries(entries);
    } else {
      const participantPubkeys =
        input.participantPubkeys && input.participantPubkeys.length > 0
          ? input.participantPubkeys
          : (group?.members.map((m) => m.pubkey.value) ?? Object.keys(payerCents));
      if (splitType !== 'EQUAL' && splitType !== 'EXACT') {
        throw new Error(`${splitType} splits need their amounts worked out first (splitAmounts)`);
      }
      if (splitType === 'EXACT' && !input.exactSplits) {
        throw new Error('Exact split allocations must be provided for EXACT split type');
      }
      const result = calculateSplit({
        totalCents: totalMoney.amountCents,
        participants: participantPubkeys,
        mode: splitType,
        values: input.exactSplits,
      });
      if (!result.ok) throw new Error(result.problem);
      shareCents = result.amounts;
    }
    const splits = Object.entries(shareCents).map(([pubkey, cents]) => ({ pubkey, amount: new Money(cents, currency) }));

    const expenseId = `exp_${crypto.randomUUID().slice(0, 8)}`;
    const now = input.date ?? Date.now();

    // Construct Immutable Expense Event (Kind 1501)
    const expensePayload = {
      type: 'EXPENSE_CREATED',
      id: expenseId,
      expenseId,
      groupId: input.groupId,
      title: input.title,
      amountCents: totalMoney.amountCents,
      currency: totalMoney.currency,
      paidBy: paidBy.map((p) => ({ pubkey: p.pubkey, amountCents: p.amount.amountCents })),
      splits: splits.map((s) => ({ pubkey: s.pubkey, amountCents: s.amount.amountCents })),
      splitType,
      date: now,
      keyVersion: 1,
      parentEventIds: input.parentEventIds ?? [],
      createdBy: currentIdentity.pubkey,
    };

    // Submit Local Event via Unified Pipeline (ADR-005)
    // Validates -> Signs -> db.events -> EventReducer.reduceExpense() -> db.expenses -> db.sync_queue
    await syncCoordinator.submitLocalEvent({
      groupId: input.groupId,
      eventKind: 1501,
      unencryptedPayload: expensePayload,
      parentEventIds: input.parentEventIds ?? [],
      recipientPubkeys: input.participantPubkeys ?? splits.map((s) => s.pubkey),
    });

    // Return canonical Expense projection populated by EventReducer
    const createdExpense = await this.expenseRepo.getExpenseById(expenseId);
    if (!createdExpense) {
      throw new Error(`Failed to initialize expense projection for ${expenseId}`);
    }

    return createdExpense;
  }
}
