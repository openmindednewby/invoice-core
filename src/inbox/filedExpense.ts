import { paymentMethodOf } from '../audit/paymentMethodOf';
import { PaymentMethod } from '../audit/PaymentMethod';
import type { LedgerLine } from '../bank/bankLine';
import { payeeKey, payeeOf } from '../bank/payeeText';
import { readCategories } from '../expenses/categories';
import { expenseToJson } from '../expenses/expenseFile';
import type { ExpenseInput } from '../expenses/expenseFile';
import { addExpense, expenseDir, newExpense, readExpense } from '../expenses/expenseFolder';
import { EXPENSE_JSON, expenseLock, RECEIPT_DIR } from '../expenses/expensePaths';
import { addReceipt } from '../expenses/expenseReceipt';
import { PaidFrom } from '../expenses/PaidFrom';
import { isOsFile, sameBytes, toJson } from '../folder';
import type { InvoiceStorage } from '../storage';
import { InvoiceError } from '../types';
import type { InboxReceipt, ReceiptLink } from './receipt';

const NO_CATEGORY = 'other';
const REQUIRED = 'is required';

/** The stored bytes of a receipt; throws InvoiceError when its file is gone. */
export async function originalBytes(storage: InvoiceStorage, { file }: InboxReceipt): Promise<Uint8Array> {
  const bytes = file === null ? null : await storage.readBytes(file);
  if (bytes === null) {
    throw new InvoiceError([{ path: 'file', message: `file not found: ${file ?? 'no file'}` }]);
  }
  return bytes;
}

async function categoryOf(storage: InvoiceStorage, receipt: InboxReceipt, line: LedgerLine): Promise<string> {
  const ids = (await readCategories(storage)).map(({ id }) => id);
  return [receipt.values.category, line.category].find((id): id is string => id !== null && ids.includes(id)) ?? NO_CATEGORY;
}

function supplierOf(line: LedgerLine): string {
  const payee = payeeKey(payeeOf(line));
  return payee === '' ? line.description.trim() : payee;
}

/** The expense a receipt files: its own values, with category and supplier from the bank line when it has none. */
export async function expenseOf(storage: InvoiceStorage, receipt: InboxReceipt, line: LedgerLine): Promise<ExpenseInput> {
  const { date, amountCents, currency, supplier, supplierVat, vatCents } = receipt.values;
  if (date === null || amountCents === null || currency === null) {
    throw new InvoiceError(Object.entries({ date, amountCents, currency }).filter(([, value]) => value === null).map(([path]) => ({ path, message: REQUIRED })));
  }
  return {
    supplier: supplier ?? supplierOf(line), supplierVat: supplierVat ?? '', date, description: '', category: await categoryOf(storage, receipt, line), currency,
    netCents: amountCents - (vatCents ?? 0), vatCents: vatCents ?? 0, vatRate: null, vatReclaimable: false, totalCents: amountCents,
    paidFrom: paymentMethodOf(line.type) === PaymentMethod.Card ? PaidFrom.CompanyCard : PaidFrom.CompanyBank,
  };
}

/** The expense folders already filed for the same day and supplier. */
export async function filedDirs(storage: InvoiceStorage, { supplier, date }: ExpenseInput): Promise<string[]> {
  const base = expenseDir(supplier, date);
  const parent = base.slice(0, base.lastIndexOf('/'));
  const dirs = (await storage.list(parent)).map((name) => `${parent}/${name}`).filter((dir) => dir.startsWith(base));
  const filed = await Promise.all(dirs.map(async (dir) => ((await storage.readText(`${dir}/${EXPENSE_JSON}`)) === null ? [] : [dir])));
  return filed.flat();
}

function jsonOf(expense: ExpenseInput, receiptFiles: string[]): string {
  return toJson(expenseToJson({ ...newExpense(expense, '', null), receiptFiles }));
}

/** The folder of the link's expense: the recorded one, the one a stopped run left behind, or a new one. */
export async function fileLinkExpense(storage: InvoiceStorage, { expense, expenseDir: recorded, dirsBefore }: ReceiptLink): Promise<string> {
  const filed = await filedDirs(storage, expense);
  if (recorded !== null && filed.includes(recorded)) {
    return recorded;
  }
  for (const dir of filed.filter((candidate) => !dirsBefore.includes(candidate))) {
    if ((await storage.readText(`${dir}/${EXPENSE_JSON}`)) === jsonOf(expense, [])) {
      return dir;
    }
  }
  return (await addExpense(storage, expense)).dir;
}

async function copiesIn(storage: InvoiceStorage, dir: string, bytes: Uint8Array): Promise<string[]> {
  const names = await storage.list(`${dir}/${RECEIPT_DIR}`);
  const copies = await Promise.all(names.map(async (name) => {
    const stored = await storage.readBytes(`${dir}/${RECEIPT_DIR}/${name}`);
    return stored !== null && sameBytes(stored, bytes) ? [name] : [];
  }));
  return copies.flat();
}

async function removeCopies(storage: InvoiceStorage, dir: string, names: string[]): Promise<void> {
  for (const name of names) {
    await storage.remove(`${dir}/${RECEIPT_DIR}/${name}`);
  }
}

/** Attaches the original to the expense once, clearing a copy a stopped run left unrecorded. */
export async function attachOriginal(storage: InvoiceStorage, dir: string, receipt: InboxReceipt): Promise<void> {
  const bytes = await originalBytes(storage, receipt);
  const { receiptFiles } = await readExpense(storage, dir);
  const copies = await copiesIn(storage, dir, bytes);
  if (!copies.some((name) => receiptFiles.includes(name))) {
    await removeCopies(storage, dir, copies);
    await addReceipt(storage, dir, [{ name: receipt.fileName ?? '', bytes }]);
  }
}

async function isUnchanged(storage: InvoiceStorage, dir: string, expense: ExpenseInput, copies: string[]): Promise<boolean> {
  const text = await storage.readText(`${dir}/${EXPENSE_JSON}`);
  if (text === null) {
    return true;
  }
  const { receiptFiles } = await readExpense(storage, dir);
  const names = (await storage.list(`${dir}/${RECEIPT_DIR}`)).filter((name) => !isOsFile(name));
  const others = (await storage.list(dir)).filter((name) => !isOsFile(name) && name !== EXPENSE_JSON && name !== RECEIPT_DIR);
  const onlyOurs = others.length === 0 && names.every((name) => copies.includes(name)) && receiptFiles.every((name) => copies.includes(name));
  return onlyOurs && text === jsonOf(expense, receiptFiles);
}

/** Deletes the expense a link made, and returns false with nothing deleted when anything in it changed since. */
export function removeLinkExpense(storage: InvoiceStorage, receipt: InboxReceipt, link: ReceiptLink, dir: string): Promise<boolean> {
  return storage.withLock(expenseLock(dir), async () => {
    const copies = await copiesIn(storage, dir, await originalBytes(storage, receipt));
    if (!(await isUnchanged(storage, dir, link.expense, copies))) {
      return false;
    }
    await storage.remove(`${dir}/${EXPENSE_JSON}`);
    await removeCopies(storage, dir, copies);
    return true;
  });
}
