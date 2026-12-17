/**
 * The numbers on a group's Stats screen. Plain functions over the group's records so they can be
 * tested without the screen. Per currency: amounts in different currencies are never added together.
 * Deleted expenses and deleted settle-ups are ignored throughout.
 */
import type { Expense } from '../../domain/entities/Expense';
import type { Settlement } from '../../domain/entities/Settlement';

export interface Contribution {
  pubkey: string;
  /** What they paid for the group. */
  paidCents: number;
  /** Their part of every expense, as it was split. */
  shareCents: number;
  /** paid − share, before any settling up. Positive: others owe them. */
  netCents: number;
}

export interface Bucket {
  /** Start of the day / week (Monday) / month, local time. */
  start: number;
  cents: number;
}

export interface CurrencyStats {
  currency: string;
  /** This currency's live expenses, for spendingOverTime. */
  live: Expense[];
  totalCents: number;
  expenseCount: number;
  /** Days from the first to the last expense, counted inclusively (a one-day trip is 1). */
  days: number;
  averagePerDayCents: number;
  averagePerExpenseCents: number;
  /** Your part of every expense, as it was split (not total ÷ people). */
  myShareCents: number;
  largest: { title: string; cents: number } | null;
  /** Busiest day: the day with the most spending. */
  busiestDay: Bucket | null;
  settling: {
    /** What members owed each other from the expenses alone. */
    owedCents: number;
    /** How much of that the settle-ups have cleared (owed − left). */
    paidBackCents: number;
    /** Still owed after the settle-ups (an overpayment shows up here as a new debt). */
    leftCents: number;
  };
  /** You first, then the biggest payers. Includes members with nothing yet. */
  contributions: Contribution[];
  /** Top 3, largest first. */
  biggest: Array<{ id: string; title: string; cents: number; payer: string; date: number; percentOfTotal: number }>;
}

export type Period = 'day' | 'week' | 'month';

/** At most this many bars, so long groups stay readable: the most recent ones. */
const MAX_BUCKETS = 12;

function bucketStart(ts: number, period: Period): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  if (period === 'week') d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // back to Monday
  if (period === 'month') d.setDate(1);
  return d.getTime();
}

function nextBucket(start: number, period: Period): number {
  const d = new Date(start);
  if (period === 'day') d.setDate(d.getDate() + 1);
  else if (period === 'week') d.setDate(d.getDate() + 7);
  else d.setMonth(d.getMonth() + 1);
  return d.getTime();
}

/** Spending per day, week or month, from the first to the last expense (gaps filled with zero). */
export function spendingOverTime(live: readonly Expense[], period: Period): Bucket[] {
  if (live.length === 0) return [];
  const sums = new Map<number, number>();
  let first = Infinity;
  let last = -Infinity;
  for (const e of live) {
    const start = bucketStart(e.date, period);
    sums.set(start, (sums.get(start) ?? 0) + e.amount.amountCents);
    first = Math.min(first, start);
    last = Math.max(last, start);
  }
  const out: Bucket[] = [];
  for (let s = first; s <= last; s = nextBucket(s, period)) out.push({ start: s, cents: sums.get(s) ?? 0 });
  return out.slice(-MAX_BUCKETS);
}

export function groupStats(
  expenses: readonly Expense[],
  settlements: readonly Settlement[],
  memberPubkeys: readonly string[],
  me: string,
): CurrencyStats[] {
  const byCurrency = new Map<string, Expense[]>();
  for (const e of expenses) {
    if (e.isDeleted) continue;
    const list = byCurrency.get(e.amount.currency) ?? [];
    list.push(e);
    byCurrency.set(e.amount.currency, list);
  }

  const out: CurrencyStats[] = [];
  for (const [currency, live] of byCurrency) {
    const totalCents = live.reduce((t, e) => t + e.amount.amountCents, 0);

    const paid = new Map<string, number>();
    const share = new Map<string, number>();
    for (const e of live) {
      for (const p of e.paidBy) paid.set(p.pubkey, (paid.get(p.pubkey) ?? 0) + p.amount.amountCents);
      for (const s of e.splits) share.set(s.pubkey, (share.get(s.pubkey) ?? 0) + s.amount.amountCents);
    }
    const everyone = new Set([...memberPubkeys, ...paid.keys(), ...share.keys()]);
    const contributions: Contribution[] = [...everyone].map((pubkey) => {
      const p = paid.get(pubkey) ?? 0;
      const s = share.get(pubkey) ?? 0;
      return { pubkey, paidCents: p, shareCents: s, netCents: p - s };
    });
    contributions.sort((a, b) =>
      a.pubkey === me ? -1 : b.pubkey === me ? 1 : b.paidCents - a.paidCents || a.pubkey.localeCompare(b.pubkey));

    // Owed: what members owed each other from the expenses alone. Left: what is still owed after
    // the settle-ups. Paid back is the difference, so a payment that doesn't reduce anyone's debt
    // (say, one person who owes paying another who also owes) isn't counted as paid back.
    const owedCents = contributions.reduce((t, c) => t + (c.netCents < 0 ? -c.netCents : 0), 0);
    const nowNet = new Map(contributions.map((c) => [c.pubkey, c.netCents]));
    for (const s of settlements) {
      if (s.isDeleted || s.amount.currency !== currency) continue;
      nowNet.set(s.payer, (nowNet.get(s.payer) ?? 0) + s.amount.amountCents);
      nowNet.set(s.payee, (nowNet.get(s.payee) ?? 0) - s.amount.amountCents);
    }
    const leftCents = [...nowNet.values()].reduce((t, v) => t + (v < 0 ? -v : 0), 0);
    const paidBackCents = Math.max(0, owedCents - leftCents);

    const dates = live.map((e) => bucketStart(e.date, 'day'));
    const days = Math.round((Math.max(...dates) - Math.min(...dates)) / 86_400_000) + 1;

    const sorted = [...live].sort((a, b) => b.amount.amountCents - a.amount.amountCents || b.date - a.date);
    const byDay = spendingOverTime(live, 'day');
    const busiestDay = byDay.reduce<Bucket | null>((best, b) => (!best || b.cents > best.cents ? b : best), null);

    out.push({
      currency,
      live,
      totalCents,
      expenseCount: live.length,
      days,
      averagePerDayCents: Math.round(totalCents / days),
      averagePerExpenseCents: Math.round(totalCents / live.length),
      myShareCents: share.get(me) ?? 0,
      largest: sorted[0] ? { title: sorted[0].title, cents: sorted[0].amount.amountCents } : null,
      busiestDay,
      settling: { owedCents, paidBackCents, leftCents },
      contributions,
      biggest: sorted.slice(0, 3).map((e) => ({
        id: e.id,
        title: e.title,
        cents: e.amount.amountCents,
        payer: e.paidBy[0]?.pubkey ?? '',
        date: e.date,
        percentOfTotal: Math.round((e.amount.amountCents / totalCents) * 100),
      })),
    });
  }
  out.sort((a, b) => b.totalCents - a.totalCents || a.currency.localeCompare(b.currency));
  return out;
}
