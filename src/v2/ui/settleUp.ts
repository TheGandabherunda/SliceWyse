import { parseDecimal } from './expenseForm';
import type { Transfer } from './viewModel';

export interface SettleOptions {
  /** Payments I should make, largest first. */
  iPay: Transfer[];
  /** Payments others should make to me, largest first. */
  paysMe: Transfer[];
  /** Payments between other people, largest first. */
  others: Transfer[];
}

/** Sorts the group's suggested payments by how they involve `me`. */
export function splitTransfers(transfers: readonly Transfer[], me: string): SettleOptions {
  const iPay: Transfer[] = [];
  const paysMe: Transfer[] = [];
  const others: Transfer[] = [];
  for (const t of transfers) {
    if (t.from === me) iPay.push(t);
    else if (t.to === me) paysMe.push(t);
    else others.push(t);
  }
  const largestFirst = (a: Transfer, b: Transfer) => b.cents - a.cents;
  return { iPay: iPay.sort(largestFirst), paysMe: paysMe.sort(largestFirst), others: others.sort(largestFirst) };
}

export type PaymentMethod = 'upi' | 'link' | 'record';

/** What the person being paid has shared about how to pay them. Not stored anywhere yet. */
export interface PayeeDetails {
  upiId?: string;
  paymentLink?: string;
}

/** e.g. "karan@okhdfc", "9876543210@ybl" */
export function isValidUpiId(id: string): boolean {
  return /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/.test(id.trim());
}

/**
 * Ways to pay, most direct first. UPI only for rupees and only when the payee has a valid
 * UPI ID; a payment link only if it is https. Recording a payment made elsewhere is always possible.
 */
export function paymentMethods(currency: string, payee: PayeeDetails = {}): PaymentMethod[] {
  const out: PaymentMethod[] = [];
  if (currency === 'INR' && payee.upiId && isValidUpiId(payee.upiId)) out.push('upi');
  if (payee.paymentLink && /^https:\/\/\S+$/i.test(payee.paymentLink.trim())) out.push('link');
  out.push('record');
  return out;
}

/** Standard UPI deep link that opens the phone's UPI app with the payment filled in. */
export function upiPayUrl(opts: { upiId: string; payeeName: string; cents: number; note: string }): string {
  const q = [
    ['pa', opts.upiId.trim()],
    ['pn', opts.payeeName],
    ['am', (opts.cents / 100).toFixed(2)],
    ['cu', 'INR'],
    ['tn', opts.note],
  ]
    .map(([k, v]) => `${k}=${encodeURIComponent(v!)}`)
    .join('&');
  return `upi://pay?${q}`;
}

export type AmountCheck =
  | { ok: true; cents: number; partial: boolean; over: boolean }
  | { ok: false; problem: string };

/** Checks the amount typed on the settle-up screen against what is owed. Paying part or more is allowed. */
export function checkSettleAmount(text: string, owedCents: number): AmountCheck {
  const v = parseDecimal(text);
  if (v === null || v <= 0) return { ok: false, problem: 'Enter an amount' };
  return { ok: true, cents: v, partial: v < owedCents, over: v > owedCents };
}
