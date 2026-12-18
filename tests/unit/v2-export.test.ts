/**
 * Export my data: a spreadsheet (CSV) of every expense and payment, and a full copy (JSON) that
 * could be imported again. The person picks either or both.
 */
import { describe, it, expect } from 'vitest';
import { Group } from '../../src/domain/entities/Group';
import { Member } from '../../src/domain/entities/Member';
import { Expense } from '../../src/domain/entities/Expense';
import { Settlement } from '../../src/domain/entities/Settlement';
import { Money } from '../../src/domain/value-objects/Money';
import { Pubkey } from '../../src/domain/value-objects/Pubkey';
import { netForMember } from '../../src/v2/ui/viewModel';
import { exportCsv, exportJson, parseFullExport, csvRows } from '../../src/v2/export';
import type { GroupData } from '../../src/v2/ui/data';

const me = 'a'.repeat(64);
const bob = 'b'.repeat(64);
const t = new Date(2026, 11, 2, 12).getTime();

function group(id: string, name: string, currency: string): Group {
  return new Group({
    id,
    name,
    currency,
    members: [
      new Member({ pubkey: new Pubkey(me), displayName: 'Me', joinedAt: t }),
      new Member({ pubkey: new Pubkey(bob), displayName: 'Bob "B" Smith, Jr.', joinedAt: t }),
    ],
    createdAt: t,
    updatedAt: t,
  });
}
let n = 0;
function exp(groupId: string, title: string, currency: string, total: number, payer: string, mine: number): Expense {
  return new Expense({
    id: `e${++n}`,
    groupId,
    title,
    amount: new Money(total, currency),
    paidBy: [{ pubkey: payer, amount: new Money(total, currency) }],
    splits: [
      { pubkey: me, amount: new Money(mine, currency) },
      { pubkey: bob, amount: new Money(total - mine, currency) },
    ],
    splitType: 'EXACT',
    date: t + n * 60_000,
    createdBy: payer,
  });
}
function pay(groupId: string, payer: string, payee: string, cents: number, currency: string): Settlement {
  return new Settlement({ id: `s${++n}`, groupId, payer, payee, amount: new Money(cents, currency), date: t + n * 60_000, createdBy: payer });
}

function sample(): GroupData[] {
  return [
    {
      group: group('g1', 'Goa, Dec', 'INR'),
      expenses: [
        exp('g1', 'Villa', 'INR', 900_000, me, 300_000),
        exp('g1', '=HYPERLINK("http://evil")', 'INR', 1_050, bob, 525),
        new Expense({ ...exp('g1', 'Deleted dinner', 'INR', 5_000, me, 2_500), isDeleted: true }),
      ],
      settlements: [pay('g1', bob, me, 100_000, 'INR')],
    },
    {
      group: group('g2', 'Berlin', 'EUR'),
      expenses: [exp('g2', 'Train\ntickets', 'EUR', 12_345, bob, 6_000)],
      settlements: [],
    },
  ];
}

describe('the spreadsheet', () => {
  it('has a header and one row per live expense and payment', () => {
    const rows = csvRows(sample(), me);
    expect(rows[0]).toEqual(['Group', 'Date', 'Type', 'Description', 'Currency', 'Amount', 'Paid by', 'Paid to', 'Your share', 'Your balance change']);
    expect(rows).toHaveLength(1 + 4);
    expect(rows.some((r) => r[3] === 'Deleted dinner')).toBe(false);
  });

  it('writes plain numbers and ISO dates that any spreadsheet reads', () => {
    const rows = csvRows(sample(), me);
    const villa = rows.find((r) => r[3] === 'Villa')!;
    expect(villa[1]).toBe('2026-12-02');
    expect(villa[5]).toBe('9000.00');
    expect(villa[8]).toBe('3000.00');
    expect(villa[9]).toBe('6000.00');
  });

  it('your balance changes add up to the balances shown in the app', () => {
    const data = sample();
    const rows = csvRows(data, me).slice(1);
    const fromSheet = new Map<string, number>();
    for (const r of rows) fromSheet.set(r[4]!, Math.round((fromSheet.get(r[4]!) ?? 0) + Number(r[9]) * 100));
    const inApp = new Map<string, number>();
    for (const g of data) for (const [c, v] of netForMember(me, g.expenses, g.settlements)) inApp.set(c, (inApp.get(c) ?? 0) + v);
    for (const [c, v] of inApp) expect(fromSheet.get(c), c).toBe(v);
  });

  it('quotes commas, quotes and line breaks, and defuses formulas', () => {
    const csv = exportCsv(sample(), me);
    expect(csv).toContain('"Bob ""B"" Smith, Jr."');
    expect(csv).toContain('"Train\ntickets"');
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(csv).not.toMatch(/(^|,)=HYPERLINK/m);
    // Negative numbers are still numbers.
    expect(csv).toMatch(/,-60\.00\r?$/m);
    // Starts with a byte-order mark so Excel reads ₹ and accents correctly.
    expect(csv.charCodeAt(0)).toBe(0xfeff);
  });
});

describe('the full copy', () => {
  it('has everything, and reads back the same', () => {
    const data = sample();
    const json = exportJson(data, me, t);
    const parsed = parseFullExport(json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.data.groups).toHaveLength(2);
    const goa = parsed.data.groups.find((g) => g.id === 'g1')!;
    expect(goa.name).toBe('Goa, Dec');
    expect(goa.members.map((m) => m.displayName)).toContain('Bob "B" Smith, Jr.');
    expect(goa.expenses).toHaveLength(3);
    expect(goa.expenses.find((e) => e.title === 'Deleted dinner')!.isDeleted).toBe(true);
    expect(goa.settlements[0]).toMatchObject({ payer: bob, payee: me, amountCents: 100_000, currency: 'INR' });
    expect(exportJson(parsedToData(parsed.data), me, t)).toBe(json);
  });

  it('refuses something that is not a SliceWyse export', () => {
    expect(parseFullExport('{"hello": 1}').ok).toBe(false);
    expect(parseFullExport('not json').ok).toBe(false);
  });
});

/** Turns a parsed export back into the app's records (what a future import would do). */
function parsedToData(d: Extract<ReturnType<typeof parseFullExport>, { ok: true }>['data']): GroupData[] {
  return d.groups.map((g) => ({
    group: new Group({
      id: g.id,
      name: g.name,
      currency: g.currency,
      members: g.members.map((m) => new Member({ pubkey: new Pubkey(m.pubkey), displayName: m.displayName, joinedAt: m.joinedAt })),
      createdAt: g.createdAt,
      updatedAt: g.createdAt,
    }),
    expenses: g.expenses.map(
      (e) =>
        new Expense({
          id: e.id,
          groupId: g.id,
          title: e.title,
          amount: new Money(e.amountCents, e.currency),
          paidBy: e.paidBy.map((p) => ({ pubkey: p.pubkey, amount: new Money(p.amountCents, e.currency) })),
          splits: e.splits.map((s) => ({ pubkey: s.pubkey, amount: new Money(s.amountCents, e.currency) })),
          splitType: e.splitType,
          date: e.date,
          isDeleted: e.isDeleted,
          createdBy: e.createdBy,
        }),
    ),
    settlements: g.settlements.map(
      (s) =>
        new Settlement({
          id: s.id,
          groupId: g.id,
          payer: s.payer,
          payee: s.payee,
          amount: new Money(s.amountCents, s.currency),
          date: s.date,
          isDeleted: s.isDeleted,
          createdBy: s.createdBy,
        }),
    ),
  }));
}
