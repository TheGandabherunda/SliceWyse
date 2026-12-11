import { describe, it, expect } from 'vitest';
import {
  checkSettleAmount,
  isValidUpiId,
  paymentMethods,
  splitTransfers,
  upiPayUrl,
} from '../../src/v2/ui/settleUp';

const t = (from: string, to: string, cents: number, currency = 'INR') => ({ from, to, cents, currency });

describe('splitTransfers', () => {
  it('separates what I pay, what I get, and what others settle, largest first', () => {
    const r = splitTransfers([t('me', 'aditi', 81000), t('priya', 'aditi', 215000), t('me', 'karan', 103000), t('rhea', 'me', 5000)], 'me');
    expect(r.iPay.map((x) => x.to)).toEqual(['karan', 'aditi']);
    expect(r.paysMe.map((x) => x.from)).toEqual(['rhea']);
    expect(r.others.map((x) => x.from)).toEqual(['priya']);
  });

  it('is empty when there is nothing to settle', () => {
    expect(splitTransfers([], 'me')).toEqual({ iPay: [], paysMe: [], others: [] });
  });
});

describe('paymentMethods', () => {
  it('offers UPI only for rupees and only with a valid UPI ID', () => {
    expect(paymentMethods('INR', { upiId: 'karan@okhdfc' })).toEqual(['upi', 'record']);
    expect(paymentMethods('USD', { upiId: 'karan@okhdfc' })).toEqual(['record']);
    expect(paymentMethods('INR', { upiId: 'not a upi id' })).toEqual(['record']);
    expect(paymentMethods('INR')).toEqual(['record']);
  });

  it('offers a payment link only if it is https', () => {
    expect(paymentMethods('USD', { paymentLink: 'https://venmo.com/u/jordan' })).toEqual(['link', 'record']);
    expect(paymentMethods('USD', { paymentLink: 'javascript:alert(1)' })).toEqual(['record']);
    expect(paymentMethods('USD', { paymentLink: 'http://example.com' })).toEqual(['record']);
  });
});

describe('UPI', () => {
  it('recognises UPI IDs', () => {
    expect(isValidUpiId('karan@okhdfc')).toBe(true);
    expect(isValidUpiId('9876543210@ybl')).toBe(true);
    expect(isValidUpiId('karan')).toBe(false);
    expect(isValidUpiId('@okhdfc')).toBe(false);
  });

  it('builds a UPI link with the amount and an encoded note', () => {
    expect(upiPayUrl({ upiId: 'karan@okhdfc', payeeName: 'Karan Mehta', cents: 103050, note: 'Goa, December' })).toBe(
      'upi://pay?pa=karan%40okhdfc&pn=Karan%20Mehta&am=1030.50&cu=INR&tn=Goa%2C%20December',
    );
  });
});

describe('checkSettleAmount', () => {
  it('accepts full, part and over-payments, refuses zero and nonsense', () => {
    expect(checkSettleAmount('1030', 103000)).toEqual({ ok: true, cents: 103000, partial: false, over: false });
    expect(checkSettleAmount('500', 103000)).toEqual({ ok: true, cents: 50000, partial: true, over: false });
    expect(checkSettleAmount('2000', 103000)).toEqual({ ok: true, cents: 200000, partial: false, over: true });
    expect(checkSettleAmount('0', 103000)).toEqual({ ok: false, problem: 'Enter an amount' });
    expect(checkSettleAmount('', 103000)).toEqual({ ok: false, problem: 'Enter an amount' });
    expect(checkSettleAmount('-5', 103000)).toEqual({ ok: false, problem: 'Enter an amount' });
  });
});
