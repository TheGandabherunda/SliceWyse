import { allocateByWeights, type SplitMode, type SplitRequest, type SplitResult } from '../../domain/services/SplitCalculator';
import { formatMoney, localeFor } from './viewModel';

/** Most digits allowed before the decimal point (₹99,99,99,999). */
export const MAX_INTEGER_DIGITS = 9;

/** Applies one keypad press ('0'-'9', '.', 'back') to the amount being typed. At most 2 decimals. */
export function pressKey(current: string, key: string): string {
  if (key === 'back') return current.slice(0, -1);
  if (key === '.') {
    if (current.includes('.')) return current;
    return current === '' ? '0.' : `${current}.`;
  }
  if (!/^\d$/.test(key)) return current;
  const [int = '', dec] = current.split('.');
  if (dec !== undefined) return dec.length >= 2 ? current : current + key;
  if (int === '0') return key;
  if (int.length >= MAX_INTEGER_DIGITS) return current;
  return current + key;
}

/** Typed keypad amount ("2760.5") to minor units (276050). Empty means 0. */
export function toCents(input: string): number {
  if (!input) return 0;
  const [int = '', dec = ''] = input.split('.');
  return Number(int || '0') * 100 + Number(`${dec}00`.slice(0, 2));
}

/** What the big amount shows while typing: grouped digits, typed decimals kept ("2,760.5"). */
export function displayAmount(input: string, currency: string): string {
  const [int = '', dec] = input.split('.');
  const grouped = new Intl.NumberFormat(localeFor(currency), { maximumFractionDigits: 0 }).format(Number(int || '0'));
  return dec === undefined ? grouped : `${grouped}.${dec}`;
}

export function currencySymbol(currency: string): string {
  const parts = new Intl.NumberFormat(localeFor(currency), { style: 'currency', currency }).formatToParts(0);
  return parts.find((p) => p.type === 'currency')?.value ?? currency;
}

/**
 * A typed decimal ("12", "12.5", "-3", "1,200.50") to hundredths: minor units for money,
 * or basis points for percentages (25 -> 2500). Empty or invalid gives null.
 */
export function parseDecimal(text: string): number | null {
  const m = /^(-)?(\d*)(?:\.(\d{0,2}))?$/.exec(text.trim().replace(/[,\s]/g, ''));
  if (!m || (m[2] === '' && (m[3] ?? '') === '')) return null;
  const value = Number(m[2] || '0') * 100 + Number(`${m[3] ?? ''}00`.slice(0, 2));
  return m[1] ? -value : value;
}

/** Keeps only what a decimal field may contain while typing. */
export function sanitizeDecimal(text: string, allowNegative = false): string {
  let out = text.replace(allowNegative ? /[^\d.-]/g : /[^\d.]/g, '');
  if (allowNegative) out = out.replace(/(?!^)-/g, '');
  const firstDot = out.indexOf('.');
  if (firstDot >= 0) out = out.slice(0, firstDot + 1) + out.slice(firstDot + 1).replace(/\./g, '').slice(0, 2);
  return out;
}

/** Hundredths to a plain editable number: 3334 -> "33.34", 2500 -> "25", 5050 -> "50.5". */
export function plainNumber(hundredths: number): string {
  return (hundredths / 100).toFixed(2).replace(/\.?0+$/, '');
}

export interface SplitForm {
  mode: SplitMode;
  /** Who takes part in EQUAL and ADJUSTMENT splits. */
  included: string[];
  shares: Record<string, number>;
  exact: Record<string, string>;
  percent: Record<string, string>;
  adjust: Record<string, string>;
}

export function evenPercents(people: readonly string[]): Record<string, string> {
  const parts = allocateByWeights(10_000, people, people.map(() => 1));
  return Object.fromEntries(people.map((p) => [p, plainNumber(parts[p]!)]));
}

export function newSplitForm(people: readonly string[]): SplitForm {
  return {
    mode: 'EQUAL',
    included: [...people],
    shares: Object.fromEntries(people.map((p) => [p, 1])),
    exact: {},
    percent: evenPercents(people),
    adjust: {},
  };
}

/** Turns what is on the split sheet into a request for the split calculator. */
export function buildSplitRequest(form: SplitForm, people: readonly string[], totalCents: number): SplitRequest {
  const included = people.filter((p) => form.included.includes(p));
  const from = (texts: Record<string, string>, list: readonly string[]) =>
    Object.fromEntries(list.map((p) => [p, parseDecimal(texts[p] ?? '') ?? 0]));
  switch (form.mode) {
    case 'EQUAL':
      return { totalCents, participants: included, mode: 'EQUAL' };
    case 'SHARES':
      return { totalCents, participants: [...people], mode: 'SHARES', values: { ...form.shares } };
    case 'EXACT':
      return { totalCents, participants: [...people], mode: 'EXACT', values: from(form.exact, people) };
    case 'PERCENTAGE':
      return { totalCents, participants: [...people], mode: 'PERCENTAGE', values: from(form.percent, people) };
    case 'ADJUSTMENT':
      return { totalCents, participants: included, mode: 'ADJUSTMENT', values: from(form.adjust, included) };
  }
}

/** One line for the Split tile, e.g. "Equally · 6 people · ₹460 each". */
export function describeSplit(form: SplitForm, result: SplitResult, currency: string): string {
  if (!result.ok) return result.problem;
  const taking = Object.values(result.amounts).filter((v) => v > 0);
  const n = taking.length;
  const people = `${n} ${n === 1 ? 'person' : 'people'}`;
  switch (form.mode) {
    case 'EQUAL': {
      const same = taking.every((v) => Math.abs(v - taking[0]!) <= 1);
      return same && n > 0 ? `Equally · ${people} · ${formatMoney(taking[0]!, currency)} each` : `Equally · ${people}`;
    }
    case 'SHARES':
      return `By shares · ${people}`;
    case 'EXACT':
      return `Exact amounts · ${people}`;
    case 'PERCENTAGE':
      return `By percentage · ${people}`;
    case 'ADJUSTMENT':
      return `Equally, with adjustments · ${people}`;
  }
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** What the Add expense form needs to show an existing expense for editing. */
export interface ExpenseFormValues {
  amountText: string;
  title: string;
  dateIso: string;
  payerMode: 'single' | 'multiple';
  payer: string;
  payerAmounts: Record<string, string>;
  split: SplitForm;
}

interface StoredExpense {
  title: string;
  amount: { amountCents: number };
  paidBy: ReadonlyArray<{ pubkey: string; amount: { amountCents: number } }>;
  splits: ReadonlyArray<{ pubkey: string; amount: { amountCents: number } }>;
  splitType: string;
  date: number;
}

/**
 * An existing expense as form values. Equal splits reopen as equal among the same people;
 * any other split reopens as the exact amounts each person ended up with, because the
 * percentages or shares typed originally aren't stored.
 */
export function formFromExpense(expense: StoredExpense, people: readonly string[]): ExpenseFormValues {
  const split = newSplitForm(people);
  const owed = expense.splits.filter((s) => s.amount.amountCents > 0);
  const cents = owed.map((s) => s.amount.amountCents);
  // Shares within a paisa of each other were an even split, whatever it was saved as; reopen
  // it as one so changing the total just re-divides it.
  const even = owed.length > 0 && Math.max(...cents) - Math.min(...cents) <= 1;
  if (expense.splitType === 'EQUAL' || even) {
    split.included = people.filter((p) => owed.some((s) => s.pubkey === p));
  } else {
    split.mode = 'EXACT';
    split.exact = Object.fromEntries(owed.map((s) => [s.pubkey, plainNumber(s.amount.amountCents)]));
  }
  const payers = expense.paidBy.filter((p) => p.amount.amountCents > 0);
  return {
    amountText: plainNumber(expense.amount.amountCents),
    title: expense.title,
    dateIso: isoDate(expense.date),
    payerMode: payers.length > 1 ? 'multiple' : 'single',
    payer: payers[0]?.pubkey ?? people[0] ?? '',
    payerAmounts: payers.length > 1 ? Object.fromEntries(payers.map((p) => [p.pubkey, plainNumber(p.amount.amountCents)])) : {},
    split,
  };
}

export function isoDate(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Date field value to a timestamp: now for today (keeps today's order), midday otherwise. */
export function isoToTimestamp(iso: string, now: number = Date.now()): number {
  if (iso === isoDate(now)) return now;
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return now;
  return new Date(y, m - 1, d, 12).getTime();
}

export function describeDate(iso: string, now: number = Date.now(), locale?: string): string {
  if (iso === isoDate(now)) return 'Today';
  if (iso === isoDate(now - 86_400_000)) return 'Yesterday';
  return new Date(isoToTimestamp(iso, now)).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
}
