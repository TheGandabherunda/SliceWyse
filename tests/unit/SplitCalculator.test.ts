import { describe, it, expect } from 'vitest';
import { allocateByWeights, calculateSplit, checkPayers, type SplitMode } from '../../src/domain/services/SplitCalculator';

const [a, b, c, d] = ['a', 'b', 'c', 'd'];
const sum = (r: Record<string, number>) => Object.values(r).reduce((s, v) => s + v, 0);

function ok(totalCents: number, participants: string[], mode: SplitMode, values?: Record<string, number>) {
  const r = calculateSplit({ totalCents, participants, mode, values });
  if (!r.ok) throw new Error(`expected ok, got: ${r.problem}`);
  return r.amounts;
}

describe('calculateSplit', () => {
  it('EQUAL: ₹100 three ways gives the extra paisa to the first person and still adds up', () => {
    expect(ok(10000, [a, b, c], 'EQUAL')).toEqual({ a: 3334, b: 3333, c: 3333 });
  });

  it('SHARES: ₹2,760 at 1:2:2:1 (the mockup example) is ₹460 per share', () => {
    expect(ok(276000, [a, b, c, d], 'SHARES', { a: 1, b: 2, c: 2, d: 1 })).toEqual({ a: 46000, b: 92000, c: 92000, d: 46000 });
  });

  it('SHARES: people with 0 shares pay nothing, and leftovers go fairly', () => {
    const r = ok(1000, [a, b, c], 'SHARES', { a: 1, b: 1, c: 0 });
    expect(r).toEqual({ a: 500, b: 500, c: 0 });
    const odd = ok(1001, [a, b, c], 'SHARES', { a: 1, b: 2, c: 0 });
    expect(sum(odd)).toBe(1001);
    expect(odd.c).toBe(0);
  });

  it('PERCENTAGE: 33.33/33.33/33.34 of ₹100 adds up exactly', () => {
    const r = ok(10000, [a, b, c], 'PERCENTAGE', { a: 3333, b: 3333, c: 3334 });
    expect(sum(r)).toBe(10000);
    expect(r.c).toBe(3334);
  });

  it('PERCENTAGE: says how far off it is when it is not 100%', () => {
    const r = calculateSplit({ totalCents: 10000, participants: [a, b], mode: 'PERCENTAGE', values: { a: 5000, b: 4500 } });
    expect(r).toEqual({ ok: false, problem: 'Percentages add up to 95%, not 100%', remaining: 500 });
  });

  it('EXACT: accepts amounts that match the total, reports the gap otherwise', () => {
    expect(ok(5000, [a, b], 'EXACT', { a: 3000, b: 2000 })).toEqual({ a: 3000, b: 2000 });
    expect(calculateSplit({ totalCents: 5000, participants: [a, b], mode: 'EXACT', values: { a: 3000, b: 1500 } })).toMatchObject({
      ok: false,
      remaining: 500,
    });
    expect(calculateSplit({ totalCents: 5000, participants: [a, b], mode: 'EXACT', values: { a: 3000, b: 2500 } })).toMatchObject({
      ok: false,
      remaining: -500,
    });
  });

  it('ADJUSTMENT: +₹100 for one person, rest split equally', () => {
    // ₹400 total, a gets +₹100 on top of an equal share of the remaining ₹300
    expect(ok(40000, [a, b, c], 'ADJUSTMENT', { a: 10000 })).toEqual({ a: 20000, b: 10000, c: 10000 });
    // negative adjustment: c pays ₹50 less. ₹350 split 3 ways leaves one paisa, which goes to the first person.
    expect(ok(30000, [a, b, c], 'ADJUSTMENT', { c: -5000 })).toEqual({ a: 11667, b: 11667, c: 6666 });
  });

  it('refuses nonsense with a readable reason', () => {
    expect(calculateSplit({ totalCents: 0, participants: [a], mode: 'EQUAL' })).toMatchObject({ ok: false, problem: 'Enter an amount first' });
    expect(calculateSplit({ totalCents: 100, participants: [], mode: 'EQUAL' })).toMatchObject({ ok: false, problem: 'Choose at least one person' });
    expect(calculateSplit({ totalCents: 100, participants: [a, b], mode: 'SHARES', values: {} })).toMatchObject({ ok: false });
    expect(calculateSplit({ totalCents: 100, participants: [a, b], mode: 'ADJUSTMENT', values: { a: 500 } })).toMatchObject({ ok: false });
  });

  it('every mode always adds up exactly to the total (randomised)', () => {
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) % n);
    for (let run = 0; run < 400; run++) {
      const people = ['p0', 'p1', 'p2', 'p3', 'p4', 'p5'].slice(0, 1 + rnd(6));
      const total = 1 + rnd(5_000_000);
      const shares = Object.fromEntries(people.map((p) => [p, 1 + rnd(9)]));
      const pctBase = people.map(() => 1 + rnd(100));
      const pctSum = pctBase.reduce((s, v) => s + v, 0);
      const pct = people.map((_, i) => Math.floor((pctBase[i]! * 10000) / pctSum));
      pct[0]! += 10000 - pct.reduce((s, v) => s + v, 0);
      const pctValues = Object.fromEntries(people.map((p, i) => [p, pct[i]!]));
      for (const [mode, values] of [
        ['EQUAL', undefined],
        ['SHARES', shares],
        ['PERCENTAGE', pctValues],
      ] as const) {
        const r = ok(total, people, mode, values);
        expect(sum(r), `${mode} total=${total} people=${people.length}`).toBe(total);
        expect(Object.values(r).every((v) => Number.isInteger(v) && v >= 0)).toBe(true);
      }
    }
  });
});

describe('allocateByWeights', () => {
  it('gives remainders to the largest fractions, ties to the earliest person', () => {
    expect(allocateByWeights(10, [a, b, c], [1, 1, 1])).toEqual({ a: 4, b: 3, c: 3 });
    expect(allocateByWeights(10, [a, b], [0, 0])).toEqual({ a: 0, b: 0 });
  });
});

describe('checkPayers', () => {
  it('one payer for the full amount, or several that add up', () => {
    expect(checkPayers({ totalCents: 5000, paid: { a: 5000 } })).toEqual({ ok: true, amounts: { a: 5000 } });
    expect(checkPayers({ totalCents: 5000, paid: { a: 3000, b: 2000, c: 0 } })).toEqual({ ok: true, amounts: { a: 3000, b: 2000 } });
  });

  it('reports what is left to cover', () => {
    expect(checkPayers({ totalCents: 5000, paid: { a: 3000 } })).toMatchObject({ ok: false, remaining: 2000 });
    expect(checkPayers({ totalCents: 5000, paid: {} })).toMatchObject({ ok: false, problem: 'Choose who paid' });
  });
});
