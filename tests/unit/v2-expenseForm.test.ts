import { describe, it, expect } from 'vitest';
import { calculateSplit } from '../../src/domain/services/SplitCalculator';
import {
  buildSplitRequest,
  describeDate,
  describeSplit,
  displayAmount,
  evenPercents,
  isoDate,
  isoToTimestamp,
  newSplitForm,
  parseDecimal,
  plainNumber,
  pressKey,
  sanitizeDecimal,
  toCents,
} from '../../src/v2/ui/expenseForm';

const type = (keys: string[]) => keys.reduce((s, k) => pressKey(s, k), '');

describe('keypad', () => {
  it('types an amount with at most two decimals and no leading zeros', () => {
    expect(type(['2', '7', '6', '0'])).toBe('2760');
    expect(type(['0', '0', '5'])).toBe('5');
    expect(type(['.', '5'])).toBe('0.5');
    expect(type(['1', '.', '2', '3', '4'])).toBe('1.23');
    expect(type(['1', '.', '.', '2'])).toBe('1.2');
    expect(type(['9', '9', 'back'])).toBe('9');
    expect(type(['1', '2', '3', '4', '5', '6', '7', '8', '9', '9'])).toBe('123456789');
  });

  it('turns typed text into minor units', () => {
    expect(toCents('')).toBe(0);
    expect(toCents('2760')).toBe(276000);
    expect(toCents('2760.5')).toBe(276050);
    expect(toCents('0.05')).toBe(5);
    expect(toCents('12.')).toBe(1200);
  });

  it('shows grouped digits while typing, Indian style for rupees', () => {
    expect(displayAmount('', 'INR')).toBe('0');
    expect(displayAmount('100000', 'INR')).toBe('1,00,000');
    expect(displayAmount('2760.5', 'INR')).toBe('2,760.5');
    expect(displayAmount('1234.', 'INR')).toBe('1,234.');
  });
});

describe('decimal fields', () => {
  it('parses money and percentages to hundredths', () => {
    expect(parseDecimal('25')).toBe(2500);
    expect(parseDecimal('33.33')).toBe(3333);
    expect(parseDecimal('1,200.5')).toBe(120050);
    expect(parseDecimal('-50')).toBe(-5000);
    expect(parseDecimal('')).toBeNull();
    expect(parseDecimal('.')).toBeNull();
    expect(parseDecimal('abc')).toBeNull();
    expect(parseDecimal('1.234')).toBeNull();
  });

  it('cleans what people type', () => {
    expect(sanitizeDecimal('₹1,2a3.456')).toBe('123.45');
    expect(sanitizeDecimal('1.2.3')).toBe('1.23');
    expect(sanitizeDecimal('-5-0', true)).toBe('-50');
    expect(sanitizeDecimal('-5', false)).toBe('5');
  });

  it('prints hundredths as a plain editable number', () => {
    expect(plainNumber(3334)).toBe('33.34');
    expect(plainNumber(2500)).toBe('25');
    expect(plainNumber(5050)).toBe('50.5');
    expect(plainNumber(10000)).toBe('100');
  });
});

describe('split form', () => {
  const people = ['me', 'aditi', 'karan'];

  it('starts as an equal split with everyone, and even percentages that make 100', () => {
    const form = newSplitForm(people);
    expect(form.mode).toBe('EQUAL');
    expect(form.included).toEqual(people);
    expect(evenPercents(people)).toEqual({ me: '33.34', aditi: '33.33', karan: '33.33' });
    const pct = calculateSplit(buildSplitRequest({ ...form, mode: 'PERCENTAGE' }, people, 10000));
    expect(pct.ok).toBe(true);
  });

  it('leaving someone out of an equal split', () => {
    const form = { ...newSplitForm(people), included: ['me', 'karan'] };
    const r = calculateSplit(buildSplitRequest(form, people, 1000));
    expect(r).toEqual({ ok: true, amounts: { me: 500, karan: 500 } });
    expect(describeSplit(form, r, 'INR')).toBe('Equally · 2 people · ₹5 each');
  });

  it('shares, exact and adjustments come from the sheet', () => {
    const base = newSplitForm(people);
    const shares = calculateSplit(buildSplitRequest({ ...base, mode: 'SHARES', shares: { me: 1, aditi: 2, karan: 0 } }, people, 3000));
    expect(shares).toEqual({ ok: true, amounts: { me: 1000, aditi: 2000, karan: 0 } });
    expect(describeSplit({ ...base, mode: 'SHARES' }, shares, 'INR')).toBe('By shares · 2 people');

    const exact = calculateSplit(buildSplitRequest({ ...base, mode: 'EXACT', exact: { me: '10', aditi: '20.5' } }, people, 3050));
    expect(exact).toEqual({ ok: true, amounts: { me: 1000, aditi: 2050, karan: 0 } });

    const adj = calculateSplit(buildSplitRequest({ ...base, mode: 'ADJUSTMENT', adjust: { aditi: '100' } }, people, 40000));
    expect(adj).toEqual({ ok: true, amounts: { me: 10000, aditi: 20000, karan: 10000 } });
  });

  it('shows the problem on the Split tile when it does not add up', () => {
    const form = { ...newSplitForm(people), mode: 'EXACT' as const, exact: { me: '10' } };
    const r = calculateSplit(buildSplitRequest(form, people, 5000));
    expect(describeSplit(form, r, 'INR')).toBe('Amounts add up to less than the total');
  });
});

describe('date field', () => {
  const now = new Date(2026, 11, 11, 15, 30).getTime();

  it('today keeps the current time, other days use midday', () => {
    expect(isoDate(now)).toBe('2026-12-11');
    expect(isoToTimestamp('2026-12-11', now)).toBe(now);
    expect(isoToTimestamp('2026-12-01', now)).toBe(new Date(2026, 11, 1, 12).getTime());
    expect(isoToTimestamp('', now)).toBe(now);
  });

  it('labels Today, Yesterday, then a short date', () => {
    expect(describeDate('2026-12-11', now)).toBe('Today');
    expect(describeDate('2026-12-10', now)).toBe('Yesterday');
    expect(describeDate('2026-12-01', now, 'en-GB')).toBe('1 Dec');
  });
});
