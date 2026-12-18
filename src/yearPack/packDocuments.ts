import { ProofKind } from '../bank/ProofKind';
import { folderName, withExportDirs } from '../bills/billExport';
import type { ExportedBill } from '../bills/billExport';
import { vatSplitMissing } from '../bills/billFile';
import { BILL_JSON, BILL_PDF, listBills } from '../bills/billFolder';
import { PROOF_DIR } from '../bills/billProof';
import type { Expense } from '../expenses/expenseFile';
import { listExpenses } from '../expenses/expenseFolder';
import { billReclaimable, expenseReclaimable } from '../expenses/expenseExport';
import { EXPENSE_JSON, EXPENSES_DIR, RECEIPT_DIR } from '../expenses/expensePaths';
import { ExpenseProof } from '../expenses/ExpenseProof';
import { INVOICE_CURRENCY, signedTotals } from '../exportCsv';
import { pdfPath } from '../folder';
import type { InvoiceKind } from '../InvoiceKind';
import { listReadableIssued } from '../issue';
import { readPaymentStatus } from '../paymentStatus';
import { statusPath } from '../statusFile';
import type { InvoiceStorage } from '../storage';
import type { InvoiceRecord } from '../types';
import { isRealDate } from '../validate';
import type { FileCopy } from '../zipFiles';
import { GapTargetKind } from './GapTargetKind';
import type { DocumentTarget } from './previewTypes';

const MONTH_LENGTH = 7;
const YEAR_LENGTH = 4;
const DATE_LENGTH = 10;

export interface PackDocument {
  key: string;
  open: DocumentTarget;
  kind: InvoiceKind | ProofKind;
  number: string;
  party: string;
  category: string | null;
  date: string;
  currency: string;
  netCents: number | null;
  vatCents: number | null;
  reclaimableVatCents: number | null;
  notSubjectToVatCents: number | null;
  totalCents: number;
  paidOn: string | null;
  files: FileCopy[];
  /** An expense whose only proof is its bank line, with no receipt yet. */
  bankOnly: boolean;
}

export interface PackDocuments {
  documents: PackDocument[];
  unreadable: string[];
}

/** The YYYY-MM month of a YYYY-MM-DD date. */
export function monthOf(date: string): string {
  return date.slice(0, MONTH_LENGTH);
}

/** The YYYY year of a YYYY-MM-DD date. */
export function yearOf(date: string): string {
  return date.slice(0, YEAR_LENGTH);
}

/** The date an expense folder of the year is named after, for a record that cannot be read; null when it names none. */
export function expenseFolderDate(path: string, year: string): string | null {
  const start = `${EXPENSES_DIR}/${year}/`;
  const date = path.startsWith(start) ? path.slice(start.length, start.length + DATE_LENGTH) : '';
  return isRealDate(date) && yearOf(date) === year ? date : null;
}

/** Whether documents are there and each is an expense proven by its bank line alone. */
export function allBankOnly(documents: PackDocument[]): boolean {
  return documents.length > 0 && documents.every(({ bankOnly }) => bankOnly);
}

/** The key a bank line's link and a document share. */
export function documentKey(kind: ProofKind, ref: string): string {
  return `${kind}:${ref}`;
}

function purchaseFiles(dir: string, date: string, names: string[], exportDir = dir): FileCopy[] {
  return names.map((name) => ({ from: `${dir}/${name}`, to: `${monthOf(date)}/purchases/${folderName(exportDir)}/${name}` }));
}

interface PaidRecord {
  record: InvoiceRecord;
  paidOn: string | null;
  brokenStatus: string[];
}

async function withPayment(storage: InvoiceStorage, record: InvoiceRecord): Promise<PaidRecord> {
  return readPaymentStatus(storage, record.number).then(({ paidOn }) => ({ record, paidOn, brokenStatus: [] }), () => ({ record, paidOn: null, brokenStatus: [statusPath(record.number)] }));
}

function ofInvoice({ record, paidOn }: PaidRecord): PackDocument {
  const { number, kind, client, request } = record;
  return {
    key: documentKey(ProofKind.Invoice, number), open: { kind: GapTargetKind.Invoice, ref: number }, kind, number, party: client.name, category: null, date: request.date, currency: INVOICE_CURRENCY,
    ...signedTotals(record), reclaimableVatCents: null, notSubjectToVatCents: null, paidOn, files: [{ from: pdfPath(number), to: `${monthOf(request.date)}/sales/${number}.pdf` }], bankOnly: false,
  };
}

function ofBill({ bill, exportDir }: ExportedBill): PackDocument {
  const { dir, number, supplier, issueDate, currency, totalCents } = bill;
  const split = vatSplitMissing(bill)
    ? { netCents: null, vatCents: null, reclaimableVatCents: null, notSubjectToVatCents: null }
    : { netCents: bill.netCents, vatCents: bill.vatCents, reclaimableVatCents: billReclaimable(bill), notSubjectToVatCents: bill.notSubjectToVatCents };
  return {
    key: documentKey(ProofKind.Bill, dir), open: { kind: GapTargetKind.Bill, ref: dir }, kind: ProofKind.Bill, number, party: supplier, category: null, date: issueDate, currency, ...split, totalCents, paidOn: bill.paidOn,
    files: purchaseFiles(dir, issueDate, [BILL_PDF, ...bill.proofFiles.map((name) => `${PROOF_DIR}/${name}`)], exportDir), bankOnly: false,
  };
}

function ofExpense(expense: Expense): PackDocument {
  const { dir, supplier, category, date, currency, netCents, totalCents } = expense;
  return {
    key: documentKey(ProofKind.Expense, dir), open: { kind: GapTargetKind.Expense, ref: dir }, kind: ProofKind.Expense, number: folderName(dir), party: supplier, category, date, currency, netCents,
    vatCents: expense.vatRate === null && expense.vatCents === 0 ? null : expense.vatCents, reclaimableVatCents: expenseReclaimable(expense), notSubjectToVatCents: 0, totalCents, paidOn: null,
    files: purchaseFiles(dir, date, expense.receiptFiles.map((name) => `${RECEIPT_DIR}/${name}`)),
    bankOnly: expense.proof === ExpenseProof.BankLine && expense.receiptFiles.length === 0,
  };
}

/** Every issued invoice, credit note, bill and expense, oldest first, and the records that cannot be read. */
export async function loadDocuments(storage: InvoiceStorage): Promise<PackDocuments> {
  const [issued, bills, expenses] = await Promise.all([listReadableIssued(storage), listBills(storage), listExpenses(storage)]);
  const invoices = await Promise.all(issued.records.map((record) => withPayment(storage, record)));
  const undatedBills = bills.bills.filter((bill) => !isRealDate(bill.issueDate)).map((bill) => bill.dir);
  const undatedExpenses = expenses.expenses.filter((expense) => !isRealDate(expense.date)).map((expense) => expense.dir);
  const documents = [...invoices.map(ofInvoice), ...withExportDirs(bills.bills).map(ofBill), ...expenses.expenses.map(ofExpense)]
    .filter((document) => isRealDate(document.date))
    .sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key));
  return {
    documents,
    unreadable: [
      ...issued.unreadable, ...invoices.flatMap(({ brokenStatus }) => brokenStatus),
      ...[...bills.broken, ...undatedBills].map((dir) => `${dir}/${BILL_JSON}`), ...[...expenses.broken, ...undatedExpenses].map((dir) => `${dir}/${EXPENSE_JSON}`),
    ],
  };
}
