import type { EditEntry } from '../editLog';
import { toJson } from '../folder';
import type { InvoiceStorage } from '../storage';
import { InvoiceError } from '../types';
import type { FieldError } from '../types';
import { BillStatus } from './BillStatus';
import { billFromJson, billToJson } from './billFile';
import type { Bill, BillInput, BillJson } from './billFile';
import { BILL_JSON, BILL_NUMBERS_LOCK, checkNumberFree, inputErrors, isSameNumber, listBills, readBillJson } from './billFolder';
import { billLock } from './billProof';

const DETAILS = ['supplier', 'supplierVat', 'number', 'issueDate', 'dueDate', 'currency', 'net', 'vat', 'notSubjectToVat', 'total', 'payTo'] as const;

/** One entry of `edits` in bill.json: when, which fields, and what the file held in them before. */
export interface BillEdit extends EditEntry { before: BillJson; }

export interface EditBillOptions { now?: () => Date; }

function paidDateErrors({ status, paidOn }: Bill, { issueDate }: BillInput): FieldError[] {
  const isAfterPaid = status === BillStatus.Paid && paidOn !== null && issueDate > paidOn;
  return isAfterPaid ? [{ path: 'issueDate', message: `must not be after the paid date ${paidOn}` }] : [];
}

async function checkEdit(storage: InvoiceStorage, bill: Bill, input: BillInput): Promise<void> {
  const invalid = inputErrors(input);
  const errors = [...invalid, ...(invalid.some(({ path }) => path === 'issueDate') ? [] : paidDateErrors(bill, input))];
  if (errors.length > 0) {
    throw new InvoiceError(errors);
  }
  if (!isSameNumber(bill, input)) {
    checkNumberFree(input, (await listBills(storage)).bills.filter(({ dir }) => dir !== bill.dir));
  }
}

function changedDetails(before: BillJson, after: BillJson): string[] {
  return DETAILS.filter((field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]));
}

function editOf(stored: BillJson, fields: string[], at: Date): BillEdit {
  return { at: at.toISOString(), fields, before: Object.fromEntries(fields.map((field) => [field, stored[field] ?? null])) };
}

async function saveDetails(storage: InvoiceStorage, dir: string, input: BillInput, now: () => Date): Promise<Bill> {
  const stored = await readBillJson(storage, dir);
  const bill = billFromJson(dir, stored);
  await checkEdit(storage, bill, input);
  const { status, paidOn, proofFiles } = bill;
  const updated = billToJson({ ...input, dir, status, paidOn, proofFiles }, stored);
  const fields = changedDetails(billToJson(bill, stored), updated);
  if (fields.length === 0) {
    return bill;
  }
  const edits: unknown[] = Array.isArray(stored.edits) ? stored.edits : [];
  await storage.replace(`${dir}/${BILL_JSON}`, toJson({ ...updated, edits: [...edits, editOf(stored, fields, now())] }));
  return billFromJson(dir, updated);
}

/** Corrects a saved bill's details in its own folder and records the old values; its PDF, proofs and paid state stay. */
export function updateBill(storage: InvoiceStorage, dir: string, input: BillInput, options: EditBillOptions = {}): Promise<Bill> {
  const now = options.now ?? ((): Date => new Date());
  return storage.withLock(BILL_NUMBERS_LOCK, () => storage.withLock(billLock(dir), () => saveDetails(storage, dir, input, now)));
}
