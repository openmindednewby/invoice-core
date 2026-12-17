import { BILL_PDF, listBills, readBill } from '../bills/billFolder';
import { PROOF_DIR } from '../bills/billProof';
import type { Expense } from '../expenses/expenseFile';
import { readExpense } from '../expenses/expenseFolder';
import { RECEIPT_DIR } from '../expenses/expensePaths';
import { ExpenseProof } from '../expenses/ExpenseProof';
import { invoiceDir, pdfPath } from '../folder';
import type { InvoiceStorage } from '../storage';
import type { LedgerLine, LineRef, ProofLink } from './bankLine';
import { findLine, updateLedgerLine } from './ledgerStore';
import { LineKind } from './LineKind';
import { ProofKind } from './ProofKind';

const NEEDS_PROOF = new Set<string>([LineKind.Expense, LineKind.Income]);

function receiptPaths({ dir, receiptFiles }: Expense): string[] {
  return receiptFiles.map((name) => `${dir}/${RECEIPT_DIR}/${name}`);
}

/** The files that prove a line: an expense's receipts, a bill's PDF and payment proofs, or an invoice's PDF. */
export async function proofFiles(storage: InvoiceStorage, kind: ProofKind, ref: string): Promise<string[]> {
  if (kind === ProofKind.Expense) {
    return receiptPaths(await readExpense(storage, ref));
  }
  if (kind === ProofKind.Bill) {
    const bill = await readBill(storage, ref);
    const pdf = (await storage.list(ref)).includes(BILL_PDF) ? [`${ref}/${BILL_PDF}`] : [];
    return [...pdf, ...bill.proofFiles.map((name) => `${ref}/${PROOF_DIR}/${name}`)];
  }
  return (await storage.list(invoiceDir(ref))).includes(`${ref}.pdf`) ? [pdfPath(ref)] : [];
}

async function proofLinkOf(storage: InvoiceStorage, kind: ProofKind, ref: string): Promise<ProofLink> {
  if (kind !== ProofKind.Expense) {
    return { kind, ref, files: await proofFiles(storage, kind, ref) };
  }
  const expense = await readExpense(storage, ref);
  const files = receiptPaths(expense);
  return { kind, ref, files, ...(expense.proof === ExpenseProof.BankLine && files.length === 0 ? { bankLine: true } : {}) };
}

async function withProof(storage: InvoiceStorage, line: LedgerLine, kind: ProofKind, ref: string): Promise<LedgerLine> {
  return { ...line, proof: await proofLinkOf(storage, kind, ref) };
}

/** Links a line to the expense folder, bill folder or invoice number that proves it. */
export function linkProof(storage: InvoiceStorage, target: LineRef, kind: ProofKind, ref: string): Promise<LedgerLine> {
  return updateLedgerLine(storage, target.account, target.key, (line) => withProof(storage, line, kind, ref));
}

/** Links a line only while it needs proof and has no other link, so a link made meanwhile by hand stays; the same link gets its files again. */
export function linkOpenLine(storage: InvoiceStorage, target: LineRef, kind: ProofKind, ref: string): Promise<LedgerLine> {
  return updateLedgerLine(storage, target.account, target.key, (line) => ((line.proof === null || (line.proof.kind === kind && line.proof.ref === ref)) && needsProof(line) ? withProof(storage, line, kind, ref) : Promise.resolve(line)));
}

/** Removes a line's proof link. */
export function unlinkProof(storage: InvoiceStorage, account: string, key: string): Promise<LedgerLine> {
  return updateLedgerLine(storage, account, key, (line) => Promise.resolve({ ...line, proof: null }));
}

/** Removes a line's link when it is to the given document; another link, or a line that is gone, is left alone. */
export async function unlinkProofOf(storage: InvoiceStorage, target: LineRef, ref: string): Promise<void> {
  if ((await findLine(storage, target))?.proof?.ref === ref) {
    await unlinkProof(storage, target.account, target.key);
  }
}

/** Whether a line is an expense, bill payment or income and so needs proof. */
export function needsProof(line: LedgerLine): boolean {
  return NEEDS_PROOF.has(line.kind);
}

/** Whether the invoices the bank text names say what a line pays, with no link to anything else. */
export function paysNamedInvoices({ proof, invoiceNumbers }: LedgerLine): boolean {
  return invoiceNumbers.length > 0 && (proof === null || (proof.kind === ProofKind.Invoice && invoiceNumbers.includes(proof.ref)));
}

/** Whether a line needs proof and has no linked file, no bank-line-only expense and not only issued invoices named by the bank. */
export function proofMissing(line: LedgerLine): boolean {
  const linkedFiles = line.proof?.files.length ?? 0;
  return needsProof(line) && linkedFiles === 0 && line.proof?.bankLine !== true && !(paysNamedInvoices(line) && line.invoicesIssued === true);
}

/** The lines of a YYYY-MM month that need proof and have none, in ledger order. */
export function missingProof(lines: LedgerLine[], month: string): LedgerLine[] {
  return lines.filter((line) => line.date.startsWith(`${month}-`) && proofMissing(line));
}

/** The lines with a bill payment linked to the filed bill of that number and total, when there is one. */
export async function linkPaidBills(storage: InvoiceStorage, lines: LedgerLine[]): Promise<LedgerLine[]> {
  if (!lines.some((line) => line.billNumber !== null)) {
    return lines;
  }
  const { bills } = await listBills(storage);
  return Promise.all(lines.map(async (line) => {
    const bill = bills.find((candidate) => candidate.number === line.billNumber && candidate.totalCents === -line.amountCents);
    return bill === undefined ? line : withProof(storage, line, ProofKind.Bill, bill.dir);
  }));
}
