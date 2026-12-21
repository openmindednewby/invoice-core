import { EURO } from '../inbox/openLines';
import { daysBetween } from '../inbox/nearDates';
import { InvoiceKind } from '../InvoiceKind';
import { listReadableIssued } from '../issue';
import { markPaid, readPaymentStatus } from '../paymentStatus';
import type { InvoiceStorage } from '../storage';
import type { LedgerLine } from './bankLine';
import { LineKind } from './LineKind';
import { proofFiles } from './proof';
import { ProofKind } from './ProofKind';

const MOST_DAYS_BEFORE = 90;

interface UnpaidInvoice {
  number: string;
  date: string;
  totalCents: number;
}

interface LineCandidates {
  line: LedgerLine;
  numbers: string[];
}

async function unpaidInvoices(storage: InvoiceStorage): Promise<UnpaidInvoice[]> {
  const { records } = await listReadableIssued(storage);
  const invoices = records.filter(({ kind }) => kind === InvoiceKind.Invoice);
  const read = await Promise.all(invoices.map(async ({ number, request, totals }) => ({ number, date: request.date, totalCents: totals.totalCents, paid: (await readPaymentStatus(storage, number)).paidOn !== null })));
  return read.filter(({ paid }) => !paid).map(({ number, date, totalCents }) => ({ number, date, totalCents }));
}

function isOpenIncome(line: LedgerLine, currency: string): boolean {
  const isEuro = currency === '' || currency.toUpperCase() === EURO;
  return isEuro && line.kind === LineKind.Income && line.proof === null && line.invoiceNumbers.length === 0;
}

function paidBy(line: LedgerLine, { date, totalCents }: UnpaidInvoice): boolean {
  return totalCents === line.amountCents && date <= line.date && daysBetween(date, line.date) <= MOST_DAYS_BEFORE;
}

function candidatesOf(line: LedgerLine, currency: string, unpaid: UnpaidInvoice[]): string[] {
  return isOpenIncome(line, currency) ? unpaid.filter((invoice) => paidBy(line, invoice)).map(({ number }) => number).sort((a, b) => a.localeCompare(b)) : [];
}

/** The unpaid issued invoices an income line may pay: same amount in euro, issued 0 to 90 days before the payment. */
export async function incomeCandidates(storage: InvoiceStorage, line: LedgerLine, currency: string): Promise<string[]> {
  return isOpenIncome(line, currency) ? candidatesOf(line, currency, await unpaidInvoices(storage)) : [];
}

async function linkInvoice(storage: InvoiceStorage, line: LedgerLine, number: string): Promise<LedgerLine> {
  await markPaid(storage, number, line.date);
  return { ...line, proof: { kind: ProofKind.Invoice, ref: number, files: await proofFiles(storage, ProofKind.Invoice, number) } };
}

/** The lines with each income linked to the one unpaid invoice it can pay, which is marked paid; any doubt links nothing. */
export async function linkPaidIncome(storage: InvoiceStorage, lines: LedgerLine[], currency: string): Promise<LedgerLine[]> {
  if (!lines.some((line) => isOpenIncome(line, currency))) {
    return lines;
  }
  const unpaid = await unpaidInvoices(storage);
  const found: LineCandidates[] = lines.map((line) => ({ line, numbers: candidatesOf(line, currency, unpaid) }));
  const claims = found.flatMap(({ numbers }) => numbers);
  const linked: LedgerLine[] = [];
  for (const { line, numbers: [number, second] } of found) {
    const isSure = number !== undefined && second === undefined && claims.filter((claim) => claim === number).length === 1;
    linked.push(isSure ? await linkInvoice(storage, line, number) : line);
  }
  return linked;
}
