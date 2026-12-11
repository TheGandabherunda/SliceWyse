/**
 * Turns "how do we split this?" into exact per-person amounts in minor units (paise/cents).
 *
 * Every successful result adds up EXACTLY to the total. When a split cannot be resolved
 * (percentages that don't reach 100, exact amounts that don't match the total, nobody
 * selected) it returns a readable `problem` instead of throwing, so the screen can show it.
 */

export type SplitMode = 'EQUAL' | 'EXACT' | 'PERCENTAGE' | 'SHARES' | 'ADJUSTMENT';

export interface SplitRequest {
  totalCents: number;
  /** People taking part, in display order. Leftover paise go to the earliest people first. */
  participants: readonly string[];
  mode: SplitMode;
  /**
   * Per-person input, keyed by pubkey. Meaning depends on mode:
   * - EXACT: amount in minor units
   * - PERCENTAGE: percent in hundredths (25% = 2500), so 33.33% is representable
   * - SHARES: whole number of shares
   * - ADJUSTMENT: signed minor units added to (or taken from) that person's equal share
   * - EQUAL: ignored
   */
  values?: Readonly<Record<string, number>>;
}

export type SplitResult =
  | { ok: true; amounts: Record<string, number> }
  | { ok: false; problem: string; /** For EXACT and PERCENTAGE: how much is left to assign (may be negative). */ remaining?: number };

const fail = (problem: string, remaining?: number): SplitResult => ({ ok: false, problem, remaining });

/**
 * Splits `totalCents` in proportion to integer `weights` using the largest-remainder method,
 * so the parts are as fair as possible and always sum to the total.
 * Ties go to the earlier person. Zero-weight people get 0.
 */
export function allocateByWeights(totalCents: number, people: readonly string[], weights: readonly number[]): Record<string, number> {
  const weightSum = weights.reduce((s, w) => s + w, 0);
  const out: Record<string, number> = {};
  if (weightSum <= 0) {
    for (const p of people) out[p] = 0;
    return out;
  }
  const floors: number[] = [];
  const remainders: Array<{ i: number; r: number }> = [];
  let assigned = 0;
  people.forEach((_, i) => {
    const exact = (totalCents * weights[i]!) / weightSum;
    const f = Math.floor(exact);
    floors.push(f);
    assigned += f;
    remainders.push({ i, r: exact - f });
  });
  let left = totalCents - assigned;
  remainders.sort((a, b) => b.r - a.r || a.i - b.i);
  for (const { i } of remainders) {
    if (left <= 0) break;
    if (weights[i]! > 0) {
      floors[i]! += 1;
      left -= 1;
    }
  }
  people.forEach((p, i) => (out[p] = floors[i]!));
  return out;
}

export function calculateSplit(req: SplitRequest): SplitResult {
  const { totalCents, mode } = req;
  const values = req.values ?? {};
  const people = [...new Set(req.participants)];

  if (!Number.isInteger(totalCents) || totalCents <= 0) return fail('Enter an amount first');
  if (people.length === 0) return fail('Choose at least one person');

  switch (mode) {
    case 'EQUAL':
      return { ok: true, amounts: allocateByWeights(totalCents, people, people.map(() => 1)) };

    case 'SHARES': {
      const shares = people.map((p) => values[p] ?? 0);
      if (shares.some((s) => !Number.isInteger(s) || s < 0)) return fail('Shares must be whole numbers');
      if (shares.every((s) => s === 0)) return fail('Give at least one person a share');
      return { ok: true, amounts: allocateByWeights(totalCents, people, shares) };
    }

    case 'PERCENTAGE': {
      const pct = people.map((p) => values[p] ?? 0);
      if (pct.some((v) => !Number.isInteger(v) || v < 0)) return fail('Percentages can’t be negative');
      const sum = pct.reduce((s, v) => s + v, 0);
      if (sum !== 10_000) {
        const shown = (sum / 100).toLocaleString('en', { maximumFractionDigits: 2 });
        return fail(`Percentages add up to ${shown}%, not 100%`, 10_000 - sum);
      }
      return { ok: true, amounts: allocateByWeights(totalCents, people, pct) };
    }

    case 'EXACT': {
      const amounts: Record<string, number> = {};
      let sum = 0;
      for (const p of people) {
        const v = values[p] ?? 0;
        if (!Number.isInteger(v) || v < 0) return fail('Amounts can’t be negative');
        amounts[p] = v;
        sum += v;
      }
      if (sum !== totalCents) return fail(sum < totalCents ? 'Amounts add up to less than the total' : 'Amounts add up to more than the total', totalCents - sum);
      return { ok: true, amounts };
    }

    case 'ADJUSTMENT': {
      const adj = people.map((p) => values[p] ?? 0);
      if (adj.some((v) => !Number.isInteger(v))) return fail('Adjustments must be whole amounts');
      const adjSum = adj.reduce((s, v) => s + v, 0);
      const rest = totalCents - adjSum;
      if (rest < 0) return fail('Adjustments are more than the total');
      const base = allocateByWeights(rest, people, people.map(() => 1));
      const amounts: Record<string, number> = {};
      for (let i = 0; i < people.length; i++) {
        const v = base[people[i]!]! + adj[i]!;
        if (v < 0) return fail('An adjustment takes someone below zero');
        amounts[people[i]!] = v;
      }
      return { ok: true, amounts };
    }
  }
}

export interface PayerRequest {
  totalCents: number;
  /** pubkey -> amount paid in minor units. One payer paying everything is the common case. */
  paid: Readonly<Record<string, number>>;
}

export type PayerResult = { ok: true; amounts: Record<string, number> } | { ok: false; problem: string; remaining: number };

/** Checks that what people paid adds up to the total; drops zero entries. */
export function checkPayers(req: PayerRequest): PayerResult {
  const amounts: Record<string, number> = {};
  let sum = 0;
  for (const [p, v] of Object.entries(req.paid)) {
    if (!Number.isInteger(v) || v < 0) return { ok: false, problem: 'Paid amounts can’t be negative', remaining: 0 };
    if (v === 0) continue;
    amounts[p] = v;
    sum += v;
  }
  if (Object.keys(amounts).length === 0) return { ok: false, problem: 'Choose who paid', remaining: req.totalCents };
  if (sum !== req.totalCents) {
    return {
      ok: false,
      problem: sum < req.totalCents ? 'Paid amounts add up to less than the total' : 'Paid amounts add up to more than the total',
      remaining: req.totalCents - sum,
    };
  }
  return { ok: true, amounts };
}
