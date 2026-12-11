import type { Expense } from '../entities/Expense';
import { Money } from '../value-objects/Money';

export interface MemberStats {
  pubkey: string;
  /** What this member's share of the group's expenses came to ("what the group cost them"). */
  share: Money;
  /** What this member actually paid towards expenses. */
  paid: Money;
}

export interface CurrencyStats {
  currency: string;
  /** Sum of all live expenses in this currency. Settlements are not spending and are not included. */
  totalSpend: Money;
  expenseCount: number;
  /** One entry per member, highest share first. */
  members: MemberStats[];
}

export class GroupStats {
  /**
   * Spending statistics for a group, one block per currency (amounts in different
   * currencies are never added together). Deleted expenses are ignored; an edited
   * expense counts once, at its current amounts.
   *
   * `memberPubkeys` adds members who have no expenses yet, so they show with zero.
   */
  static compute(expenses: readonly Expense[], memberPubkeys: readonly string[] = []): CurrencyStats[] {
    const byCurrency = new Map<
      string,
      { totalCents: number; count: number; share: Map<string, number>; paid: Map<string, number> }
    >();

    for (const expense of expenses) {
      if (expense.isDeleted) continue;
      const currency = expense.amount.currency;
      let acc = byCurrency.get(currency);
      if (!acc) {
        acc = { totalCents: 0, count: 0, share: new Map(), paid: new Map() };
        byCurrency.set(currency, acc);
      }
      acc.totalCents += expense.amount.amountCents;
      acc.count += 1;
      for (const split of expense.splits) {
        acc.share.set(split.pubkey, (acc.share.get(split.pubkey) ?? 0) + split.amount.amountCents);
      }
      for (const payer of expense.paidBy) {
        acc.paid.set(payer.pubkey, (acc.paid.get(payer.pubkey) ?? 0) + payer.amount.amountCents);
      }
    }

    const result: CurrencyStats[] = [];
    for (const [currency, acc] of byCurrency) {
      const pubkeys = new Set<string>([...memberPubkeys, ...acc.share.keys(), ...acc.paid.keys()]);
      const members: MemberStats[] = [...pubkeys].map((pubkey) => ({
        pubkey,
        share: new Money(acc.share.get(pubkey) ?? 0, currency),
        paid: new Money(acc.paid.get(pubkey) ?? 0, currency),
      }));
      members.sort((a, b) => b.share.amountCents - a.share.amountCents || a.pubkey.localeCompare(b.pubkey));
      result.push({
        currency,
        totalSpend: new Money(acc.totalCents, currency),
        expenseCount: acc.count,
        members,
      });
    }

    result.sort((a, b) => b.totalSpend.amountCents - a.totalSpend.amountCents || a.currency.localeCompare(b.currency));
    return result;
  }
}
