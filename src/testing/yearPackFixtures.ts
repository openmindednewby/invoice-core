import { auditLine } from '../audit/auditFixtures';
import type { AuditLineInput } from '../audit/auditFixtures';
import type { LedgerLine } from '../bank/bankLine';
import { ledgerPath } from '../bank/bankPaths';
import { LineKind } from '../bank/LineKind';
import { ProofKind } from '../bank/ProofKind';
import { addBill } from '../bills/billFolder';
import { addProof } from '../bills/billProof';
import { issueCreditNote } from '../creditNote';
import { addExpense } from '../expenses/expenseFolder';
import { addReceipt } from '../expenses/expenseReceipt';
import { issueInvoice } from '../issue';
import { markPaid } from '../paymentStatus';
import type { InvoiceStorage } from '../storage';
import type { RenderInput } from '../view';
import { expenseInput } from './expenseFixtures';
import { makeStorage, REQUEST } from './fixtures';

export const MAIN_ACCOUNT = '000000000001';
export const SECOND_ACCOUNT = '000000000002';
export const MAIN_AUTUMN = `bank/statements/${MAIN_ACCOUNT}/2026-10-01_2026-11-30.xlsx`;
export const MAIN_DECEMBER = `bank/statements/${MAIN_ACCOUNT}/2026-12-01_2026-12-31.xlsx`;
export const SECOND_DECEMBER = `bank/statements/${SECOND_ACCOUNT}/2026-12-01_2026-12-31.xlsx`;
export const AFTER_YEAR = '2027-01-31';
export const OLD_BILL_DIR = 'bills/2025/sample-12';
export const BILL_DIR = 'bills/2026/example-77';
export const EXPENSE_DIR = 'expenses/2026/2026-11-14-example';

export function textBytes(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

/** Renders a synthetic PDF that holds only its document number. */
export function numberedPdf(input: RenderInput): Promise<Uint8Array> {
  return Promise.resolve(textBytes(`%PDF ${String(input.number)}`));
}

/** A synthetic ledger line with any field overridden. */
export function packLine(input: AuditLineInput, overrides: Partial<LedgerLine> = {}): LedgerLine {
  return { ...auditLine(input), account: MAIN_ACCOUNT, statementFile: MAIN_AUTUMN, ...overrides };
}

export function saveLines(storage: InvoiceStorage, account: string, lines: LedgerLine[]): Promise<void> {
  return storage.replace(ledgerPath(account), JSON.stringify(lines));
}

/** Records the day each statement file was imported. */
export function saveImports(storage: InvoiceStorage, account: string, files: string[], importedOn = '2027-01-05'): Promise<void> {
  return storage.replace(`bank/${account}/statements.json`, JSON.stringify(files.map((file) => ({ file, importedOn }))));
}

export const GAP_LINE = packLine({ date: '2026-10-09', kind: LineKind.Expense, amountCents: -700, category: 'meals-and-entertainment' });
export const FEE_LINE = packLine({ date: '2026-10-30', kind: LineKind.BankFee, amountCents: -1500 });
export const INCOME_LINE = packLine(
  { date: '2026-12-03', kind: LineKind.Income, amountCents: 23800 }, { invoiceNumbers: ['2026-001', '2026-002'], statementFile: MAIN_DECEMBER });
export const BILL_LINE = packLine(
  { date: '2026-12-10', kind: LineKind.Expense, amountCents: -11900 },
  { account: SECOND_ACCOUNT, statementFile: SECOND_DECEMBER, proof: { kind: ProofKind.Bill, ref: BILL_DIR, files: [`${BILL_DIR}/bill.pdf`] } });

async function addSales(storage: InvoiceStorage): Promise<void> {
  const request = { ...REQUEST, period: '2026-09', date: '2026-11-06', amounts: ['100.00'] };
  await issueInvoice(storage, request, { render: numberedPdf });
  await issueInvoice(storage, { ...request, date: '2026-11-07' }, { render: numberedPdf });
  await issueCreditNote(storage, { invoiceNumber: '2026-001', date: '2026-12-01', reason: 'Billed twice', amount: '10.00' }, { render: numberedPdf });
  await markPaid(storage, '2026-001', '2026-12-20');
}

async function addPurchases(storage: InvoiceStorage): Promise<void> {
  const bill = await addBill(storage, textBytes('%PDF bill'), {
    supplier: 'Example Supplier', supplierVat: '10000001X', number: '77', issueDate: '2026-11-02', dueDate: null, currency: 'EUR',
    netCents: 10000, vatCents: 1900, notSubjectToVatCents: 0, totalCents: 11900, payTo: { bank: '', iban: '', swift: '' },
  });
  await addProof(storage, bill.dir, [{ name: 'transfer.pdf', bytes: textBytes('%PDF transfer') }], '2026-12-11');
  const expense = await addExpense(storage, expenseInput());
  await addReceipt(storage, expense.dir, [{ name: 'coffee.jpg', bytes: textBytes('jpg coffee') }]);
}

/** Files a synthetic bill of December 2025. */
export async function addOldBill(storage: InvoiceStorage): Promise<void> {
  await addBill(storage, textBytes('%PDF old bill'), {
    supplier: 'Sample Supplier', supplierVat: '10000003X', number: '12', issueDate: '2025-12-28', dueDate: null, currency: 'EUR',
    netCents: 588, vatCents: 112, notSubjectToVatCents: 0, totalCents: 700, payTo: { bank: '', iban: '', swift: '' },
  });
}

/** A synthetic 2026 with sales, purchases and the lines of two bank accounts. */
export async function yearStorage(): Promise<InvoiceStorage> {
  const storage = makeStorage({}, { vatRule: 'cy-domestic-19' });
  await addSales(storage);
  await addPurchases(storage);
  await saveLines(storage, MAIN_ACCOUNT, [INCOME_LINE, FEE_LINE, GAP_LINE]);
  await saveLines(storage, SECOND_ACCOUNT, [BILL_LINE]);
  await saveImports(storage, MAIN_ACCOUNT, [MAIN_AUTUMN, MAIN_DECEMBER]);
  await saveImports(storage, SECOND_ACCOUNT, [SECOND_DECEMBER]);
  for (const path of [MAIN_AUTUMN, MAIN_DECEMBER, SECOND_DECEMBER]) {
    await storage.writeNew(path, textBytes(`xlsx ${path}`));
  }
  return storage;
}
