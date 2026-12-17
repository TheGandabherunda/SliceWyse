import type { Expense } from '../../domain/entities/Expense';
import type { Settlement } from '../../domain/entities/Settlement';
import { DebtSimplifier } from '../../domain/services/DebtSimplifier';
import { Money } from '../../domain/value-objects/Money';

export type Tab = 'home' | 'friends' | 'activity' | 'you';

export interface Transfer {
  from: string;
  to: string;
  cents: number;
  currency: string;
}

/**
 * The fewest payments that settle a group, per currency. Deleted expenses and
 * deleted settlements are ignored and currencies are never mixed.
 */
export function simplifiedTransfers(expenses: readonly Expense[], settlements: readonly Settlement[]): Transfer[] {
  const nets = new Map<string, Map<string, number>>();
  const add = (currency: string, pubkey: string, cents: number) => {
    let m = nets.get(currency);
    if (!m) nets.set(currency, (m = new Map()));
    m.set(pubkey, (m.get(pubkey) ?? 0) + cents);
  };
  for (const e of expenses) {
    if (e.isDeleted) continue;
    const c = e.amount.currency;
    for (const p of e.paidBy) add(c, p.pubkey, p.amount.amountCents);
    for (const s of e.splits) add(c, s.pubkey, -s.amount.amountCents);
  }
  for (const s of settlements) {
    if (s.isDeleted) continue;
    add(s.amount.currency, s.payer, s.amount.amountCents);
    add(s.amount.currency, s.payee, -s.amount.amountCents);
  }
  const out: Transfer[] = [];
  for (const [currency, m] of nets) {
    const balances = new Map([...m].map(([k, v]) => [k, new Money(v, currency)] as const));
    for (const t of DebtSimplifier.simplifyDebts(balances, currency)) {
      out.push({ from: t.from, to: t.to, cents: t.amount.amountCents, currency });
    }
  }
  return out;
}

/** Net position of one person, per currency, in minor units. Positive = others owe them. */
export type NetByCurrency = Map<string, number>;

/**
 * What `me` is owed (positive) or owes (negative) in one group, per currency.
 * Deleted expenses and deleted settlements are ignored; currencies are never mixed.
 */
export function netForMember(
  me: string,
  expenses: readonly Expense[],
  settlements: readonly Settlement[],
): NetByCurrency {
  const net: NetByCurrency = new Map();
  const add = (currency: string, cents: number) => net.set(currency, (net.get(currency) ?? 0) + cents);

  for (const e of expenses) {
    if (e.isDeleted) continue;
    const c = e.amount.currency;
    for (const p of e.paidBy) if (p.pubkey === me) add(c, p.amount.amountCents);
    for (const s of e.splits) if (s.pubkey === me) add(c, -s.amount.amountCents);
  }
  for (const s of settlements) {
    if (s.isDeleted) continue;
    const c = s.amount.currency;
    if (s.payer === me) add(c, s.amount.amountCents);
    if (s.payee === me) add(c, -s.amount.amountCents);
  }
  for (const [c, v] of net) if (v === 0) net.delete(c);
  return net;
}

export interface OverallBalance {
  currency: string;
  owedToYou: number;
  youOwe: number;
  /** owedToYou - youOwe */
  net: number;
}

/** Combines per-group positions into one line per currency, largest first. */
export function overallBalance(perGroup: readonly NetByCurrency[]): OverallBalance[] {
  const acc = new Map<string, OverallBalance>();
  for (const group of perGroup) {
    for (const [currency, cents] of group) {
      const row = acc.get(currency) ?? { currency, owedToYou: 0, youOwe: 0, net: 0 };
      if (cents > 0) row.owedToYou += cents;
      else row.youOwe += -cents;
      row.net = row.owedToYou - row.youOwe;
      acc.set(currency, row);
    }
  }
  return [...acc.values()].sort(
    (a, b) => b.owedToYou + b.youOwe - (a.owedToYou + a.youOwe) || a.currency.localeCompare(b.currency),
  );
}

export type ExpenseImpact =
  | { kind: 'lent'; cents: number }
  | { kind: 'borrowed'; cents: number }
  | { kind: 'not-involved' }
  | { kind: 'even' };

/** "You lent ₹2,000" / "You owe ₹810" line for one expense, from `me`'s point of view. */
export function expenseImpact(e: Expense, me: string): ExpenseImpact {
  const paid = e.paidBy.filter((p) => p.pubkey === me).reduce((s, p) => s + p.amount.amountCents, 0);
  const share = e.splits.filter((s) => s.pubkey === me).reduce((s, x) => s + x.amount.amountCents, 0);
  if (paid === 0 && share === 0) return { kind: 'not-involved' };
  const diff = paid - share;
  if (diff > 0) return { kind: 'lent', cents: diff };
  if (diff < 0) return { kind: 'borrowed', cents: -diff };
  return { kind: 'even' };
}

export interface DaySection<T> {
  label: string;
  items: T[];
}

function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Groups items newest first under "Today", "Yesterday", or a date like "12 Dec" / "12 Dec 2025". */
export function groupByDay<T extends { date: number }>(items: readonly T[], now: number = Date.now(), locale?: string): DaySection<T>[] {
  const today = startOfDay(now);
  const yesterday = today - 86_400_000;
  const thisYear = new Date(now).getFullYear();
  const sections = new Map<number, DaySection<T>>();

  for (const item of [...items].sort((a, b) => b.date - a.date)) {
    const day = startOfDay(item.date);
    let section = sections.get(day);
    if (!section) {
      const d = new Date(day);
      const label =
        day === today
          ? 'Today'
          : day === yesterday
            ? 'Yesterday'
            : d.toLocaleDateString(locale, {
                day: 'numeric',
                month: 'short',
                ...(d.getFullYear() === thisYear ? {} : { year: 'numeric' }),
              });
      section = { label, items: [] };
      sections.set(day, section);
    }
    section.items.push(item);
  }
  return [...sections.values()];
}

/** Indian grouping for rupees (₹1,00,000); the user's own locale otherwise. */
export function localeFor(currency: string): string | undefined {
  return currency === 'INR' ? 'en-IN' : undefined;
}

/**
 * Formats minor units as money. Whole amounts drop the decimals (₹4,580, not ₹4,580.00);
 * amounts with paise/cents keep them. Sign is never shown — callers say "you owe" / "you're owed".
 */
export function formatMoney(cents: number, currency: string, locale: string | undefined = localeFor(currency)): string {
  const abs = Math.abs(cents);
  const whole = abs % 100 === 0;
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(abs / 100);
}

export const TILE_STYLES = ['t1', 't2', 't3', 't4'] as const;
export type TileStyle = (typeof TILE_STYLES)[number];

/** Stable colour for a group tile, derived from its id so it never changes between visits. */
export function tileStyleFor(id: string): TileStyle {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return TILE_STYLES[h % TILE_STYLES.length]!;
}

export const AVATAR_STYLES = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'] as const;

export function avatarStyleFor(pubkey: string): (typeof AVATAR_STYLES)[number] {
  let h = 0;
  for (let i = 0; i < pubkey.length; i++) h = (h * 31 + pubkey.charCodeAt(i)) >>> 0;
  return AVATAR_STYLES[h % AVATAR_STYLES.length]!;
}

/** "Aditi Rao" -> "AR", "karan" -> "KA", "" -> "?" */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
}

/**
 * Who's in a group, for the Home list: "You, Karan, Priya + 3", or "Just you so far".
 * First names only, you first, then the others in the order they joined.
 */
export function memberLine(
  members: ReadonlyArray<{ pubkey: string | { value: string }; displayName: string }>,
  me: string,
  shown = 3,
): string {
  const key = (p: string | { value: string }) => (typeof p === 'string' ? p : p.value);
  const others = members.filter((m) => key(m.pubkey) !== me);
  if (others.length === 0) return 'Just you so far';
  const first = (name: string) => name.trim().split(/\s+/)[0] || 'Someone';
  const names = ['You', ...others.map((m) => first(m.displayName))];
  if (names.length <= shown + 1) return names.join(', ');
  return `${names.slice(0, shown).join(', ')} + ${names.length - shown}`;
}
