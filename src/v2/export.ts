/**
 * Export my data. Two formats, the person picks one:
 * - CSV: one row per expense and payment across all groups, for Excel, Google Sheets or Numbers;
 * - JSON: every group, member, expense (with how it was split) and settle-up, including deleted
 *   ones, for other apps. SliceWyse can't import it (yet); parseFullExport is there for that.
 * Both are made on the phone; nothing is sent anywhere unless the person shares the file.
 */
import { z } from 'zod';
import type { GroupData } from './ui/data';
import { SPLIT_TYPES } from '../domain/events/EventSchemas';

const HEADER = ['Group', 'Date', 'Type', 'Description', 'Currency', 'Amount', 'Paid by', 'Paid to', 'Your share', 'Your balance change'];
/** Columns holding numbers: written as plain numbers so spreadsheets can add them up. */
const NUMBER_COLUMNS = new Set([5, 8, 9]);

/** 123456 → "1234.56", -6000 → "-60.00". */
function amount(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

function isoDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The spreadsheet's rows, header first. Deleted expenses and payments are left out. */
export function csvRows(data: GroupData[], me: string): string[][] {
  const rows: string[][] = [HEADER];
  for (const { group, expenses, settlements } of data) {
    const name = (pubkey: string) => (pubkey === me ? 'You' : group.getMember(pubkey)?.displayName || `${pubkey.slice(0, 8)}…`);
    const items: Array<{ date: number; row: string[] }> = [];
    for (const e of expenses) {
      if (e.isDeleted) continue;
      const c = e.amount.currency;
      const paid = e.paidBy.filter((p) => p.pubkey === me).reduce((t, p) => t + p.amount.amountCents, 0);
      const share = e.splits.filter((s) => s.pubkey === me).reduce((t, s) => t + s.amount.amountCents, 0);
      items.push({
        date: e.date,
        row: [
          group.name,
          isoDate(e.date),
          'Expense',
          e.title,
          c,
          amount(e.amount.amountCents),
          e.paidBy.map((p) => name(p.pubkey)).join('; '),
          '',
          amount(share),
          amount(paid - share),
        ],
      });
    }
    for (const s of settlements) {
      if (s.isDeleted) continue;
      const change = (s.payer === me ? s.amount.amountCents : 0) - (s.payee === me ? s.amount.amountCents : 0);
      items.push({
        date: s.date,
        row: [group.name, isoDate(s.date), 'Payment', 'Settle up', s.amount.currency, amount(s.amount.amountCents), name(s.payer), name(s.payee), '', amount(change)],
      });
    }
    items.sort((a, b) => a.date - b.date);
    rows.push(...items.map((i) => i.row));
  }
  return rows;
}

/**
 * One cell. Text that a spreadsheet would treat as a formula (starting with = + - @ or a tab)
 * gets a leading apostrophe so it shows as text and can't run. Cells with commas, quotes or line
 * breaks are quoted.
 */
function cell(value: string, isNumber: boolean): string {
  let v = value;
  if (!isNumber && /^[\s]*[=+\-@\t\r\n]/.test(v)) v = `'${v}`;
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** The spreadsheet as CSV text, with a byte-order mark so Excel reads ₹ and accents correctly. */
export function exportCsv(data: GroupData[], me: string): string {
  const lines = csvRows(data, me).map((row, r) => row.map((v, i) => cell(v, r > 0 && NUMBER_COLUMNS.has(i))).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

// ---------------------------------------------------------------- full copy

const FORMAT = 'slicewyse.export';
const VERSION = 1;

const ShareSchema = z.object({ pubkey: z.string(), amountCents: z.number().int() });

const FullExportSchema = z.object({
  format: z.literal(FORMAT),
  version: z.literal(VERSION),
  exportedAt: z.number(),
  account: z.string(),
  groups: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      currency: z.string(),
      createdAt: z.number(),
      members: z.array(z.object({ pubkey: z.string(), displayName: z.string(), joinedAt: z.number() })),
      expenses: z.array(
        z.object({
          id: z.string(),
          title: z.string(),
          currency: z.string(),
          amountCents: z.number().int(),
          paidBy: z.array(ShareSchema),
          splits: z.array(ShareSchema),
          splitType: z.enum(SPLIT_TYPES),
          date: z.number(),
          isDeleted: z.boolean(),
          createdBy: z.string(),
        }),
      ),
      settlements: z.array(
        z.object({
          id: z.string(),
          payer: z.string(),
          payee: z.string(),
          currency: z.string(),
          amountCents: z.number().int(),
          date: z.number(),
          isDeleted: z.boolean(),
          createdBy: z.string(),
        }),
      ),
    }),
  ),
});

export type FullExport = z.infer<typeof FullExportSchema>;

/** Everything, deleted records included, as readable JSON. */
export function exportJson(data: GroupData[], me: string, exportedAt: number = Date.now()): string {
  const full: FullExport = {
    format: FORMAT,
    version: VERSION,
    exportedAt,
    account: me,
    groups: data.map(({ group, expenses, settlements }) => ({
      id: group.id,
      name: group.name,
      currency: group.currency,
      createdAt: group.createdAt,
      members: group.members.map((m) => ({ pubkey: m.pubkey.value, displayName: m.displayName, joinedAt: m.joinedAt })),
      expenses: expenses.map((e) => ({
        id: e.id,
        title: e.title,
        currency: e.amount.currency,
        amountCents: e.amount.amountCents,
        paidBy: e.paidBy.map((p) => ({ pubkey: p.pubkey, amountCents: p.amount.amountCents })),
        splits: e.splits.map((s) => ({ pubkey: s.pubkey, amountCents: s.amount.amountCents })),
        splitType: e.splitType,
        date: e.date,
        isDeleted: e.isDeleted,
        createdBy: e.createdBy,
      })),
      settlements: settlements.map((s) => ({
        id: s.id,
        payer: s.payer,
        payee: s.payee,
        currency: s.amount.currency,
        amountCents: s.amount.amountCents,
        date: s.date,
        isDeleted: s.isDeleted,
        createdBy: s.createdBy,
      })),
    })),
  };
  return JSON.stringify(full, null, 2);
}

/** Reads a full copy back (for a future import). Never throws. */
export function parseFullExport(text: string): { ok: true; data: FullExport } | { ok: false; problem: string } {
  try {
    const parsed = FullExportSchema.safeParse(JSON.parse(text));
    return parsed.success ? { ok: true, data: parsed.data } : { ok: false, problem: 'This isn’t a SliceWyse export.' };
  } catch {
    return { ok: false, problem: 'This file can’t be read.' };
  }
}

/** File names like slicewyse-2026-12-18.csv. */
export function exportFileName(kind: 'csv' | 'json', at: number = Date.now()): string {
  return `slicewyse-${isoDate(at)}.${kind}`;
}
