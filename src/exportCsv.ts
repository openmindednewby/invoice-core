import { csvText } from './csvText';
import { assertNotLegacy } from './folder';
import { listIssued } from './issue';
import { InvoiceKind } from './InvoiceKind';
import { centsToAmount } from './money';
import type { InvoiceStorage } from './storage';
import { InvoiceError } from './types';
import type { InvoiceRecord, Totals } from './types';

const MONTHS_PER_QUARTER = 3;
const LAST_QUARTER = 4;
const YEAR = /^\d{4}$/;
const FORMULA_START = /^[=+\-@\t\r]/;
const NEEDS_QUOTES = /[",\r\n]/;
const HEADER = ['number', 'kind', 'date', 'period', 'client', 'client_vat', 'net', 'vat', 'total', 'currency', 'vat_rule', 'credit_for', 'reason'];
export const INVOICE_CURRENCY = 'EUR';

/** Quotes a CSV text cell and defuses a leading formula character. */
export function textCell(value: string): string {
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return NEEDS_QUOTES.test(safe) ? `"${safe.split('"').join('""')}"` : safe;
}

/** The totals of an issued record as the accountant adds them up: a credit note counts as negative. */
export function signedTotals({ kind, totals }: InvoiceRecord): Totals {
  const sign = kind === InvoiceKind.CreditNote ? -1 : 1;
  return { netCents: sign * totals.netCents, vatCents: sign * totals.vatCents, totalCents: sign * totals.totalCents };
}

/** Refuses a year that is not written YYYY. */
export function checkYear(year: string): void {
  if (!YEAR.test(year)) {
    throw new InvoiceError([{ path: 'year', message: 'must be YYYY' }]);
  }
}

function toRow(record: InvoiceRecord): string {
  const { netCents, vatCents, totalCents } = signedTotals(record);
  return [
    record.number, record.kind, record.request.date, record.request.period, textCell(record.client.name), textCell(record.client.vatNumber),
    centsToAmount(netCents), centsToAmount(vatCents), centsToAmount(totalCents), INVOICE_CURRENCY,
    textCell(record.rule.id), record.creditFor ?? '', textCell(record.reason ?? ''),
  ].join(',');
}

function inQuarter(record: InvoiceRecord, quarter: number): boolean {
  const month = Number(record.request.date.slice(5, 7));
  return Math.ceil(month / MONTHS_PER_QUARTER) === quarter;
}

function byDateThenNumber(a: InvoiceRecord, b: InvoiceRecord): number {
  return a.request.date.localeCompare(b.request.date) || a.number.localeCompare(b.number);
}

/** The accountant's CSV of one quarter's invoices and credit notes, by date; credit notes are negative. */
export async function exportQuarterCsv(storage: InvoiceStorage, year: string, quarter: number): Promise<string> {
  if (!Number.isInteger(quarter) || quarter < 1 || quarter > LAST_QUARTER) {
    throw new InvoiceError([{ path: 'quarter', message: 'must be 1, 2, 3 or 4' }]);
  }
  checkYear(year);
  await assertNotLegacy(storage);
  const records = (await listIssued(storage, year)).filter((record) => inQuarter(record, quarter)).sort(byDateThenNumber);
  return csvText(HEADER, records.map(toRow));
}
