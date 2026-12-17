import { paymentMethodOf } from '../audit/paymentMethodOf';
import { PaymentMethod } from '../audit/PaymentMethod';
import type { LedgerLine } from '../bank/bankLine';
import { payeeKey, payeeOf } from '../bank/payeeText';
import { copyProofFiles } from '../bills/billProof';
import { readCategories } from '../expenses/categories';
import { expenseToJson } from '../expenses/expenseFile';
import type { ExpenseInput } from '../expenses/expenseFile';
import { addExpense, expenseDir, newExpense, readExpense } from '../expenses/expenseFolder';
import { EXPENSE_JSON, expenseLock, firstFree, RECEIPT_DIR } from '../expenses/expensePaths';
import { PaidFrom } from '../expenses/PaidFrom';
import { isOsFile, toJson } from '../folder';
import type { InvoiceStorage } from '../storage';
import { InvoiceError } from '../types';
import type { InboxReceipt, NewExpense } from './receipt';
import { copiesIn, originalBytes, removeFiles } from './recordFiles';

const NO_CATEGORY = 'other';
const REQUIRED = 'is required';

async function categoryOf(storage: InvoiceStorage, receipt: InboxReceipt, line: LedgerLine): Promise<string> {
  const ids = (await readCategories(storage)).map(({ id }) => id);
  return [receipt.values.category, line.category].find((id): id is string => id !== null && ids.includes(id)) ?? NO_CATEGORY;
}

/** The supplier a bank line names: its payee, else its text. */
export function supplierOf(line: LedgerLine): string {
  const payee = payeeKey(payeeOf(line));
  return payee === '' ? line.description.trim() : payee;
}

/** How a bank line was paid: by company card when the bank says card, else from the company account. */
export function paidFromOf(line: LedgerLine): PaidFrom {
  return paymentMethodOf(line.type) === PaymentMethod.Card ? PaidFrom.CompanyCard : PaidFrom.CompanyBank;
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
    paidFrom: paidFromOf(line),
  };
}

function receiptFolder(dir: string): string {
  return `${dir}/${RECEIPT_DIR}`;
}

/** The expense folders already filed for the same day and supplier. */
export async function filedDirs(storage: InvoiceStorage, { supplier, date }: ExpenseInput): Promise<string[]> {
  const base = expenseDir(supplier, date);
  const parent = base.slice(0, base.lastIndexOf('/'));
  const dirs = (await storage.list(parent)).map((name) => `${parent}/${name}`).filter((dir) => dir.startsWith(base));
  const filed = await Promise.all(dirs.map(async (dir) => ((await storage.readText(`${dir}/${EXPENSE_JSON}`)) === null ? [] : [dir])));
  return filed.flat();
}

async function fileAroundOriginal(storage: InvoiceStorage, receipt: InboxReceipt, expense: ExpenseInput, filed: string[]): Promise<string> {
  const bytes = await originalBytes(storage, receipt);
  const planned = firstFree(expenseDir(expense.supplier, expense.date), new Set(filed));
  if ((await copiesIn(storage, receiptFolder(planned), bytes)).length === 0) {
    await copyProofFiles(storage, receiptFolder(planned), [{ name: receipt.fileName ?? '', bytes }]);
  }
  const { dir } = await addExpense(storage, expense);
  if (dir !== planned) {
    await removeFiles(storage, receiptFolder(planned), await copiesIn(storage, receiptFolder(planned), bytes));
  }
  return dir;
}

/** The folder of the expense a link makes; one a stopped run filed is known by the original in it, even when edited. */
export async function fileNewExpense(storage: InvoiceStorage, receipt: InboxReceipt, { expense, dirsBefore }: NewExpense, recorded: string | null): Promise<string> {
  const filed = await filedDirs(storage, expense);
  if (recorded !== null && filed.includes(recorded)) {
    return recorded;
  }
  const bytes = await originalBytes(storage, receipt);
  for (const dir of filed.filter((candidate) => !dirsBefore.includes(candidate))) {
    if ((await copiesIn(storage, receiptFolder(dir), bytes)).length > 0) {
      return dir;
    }
  }
  return fileAroundOriginal(storage, receipt, expense, filed);
}

async function isUnchanged(storage: InvoiceStorage, dir: string, expense: ExpenseInput, copies: string[]): Promise<boolean> {
  const text = await storage.readText(`${dir}/${EXPENSE_JSON}`);
  if (text === null) {
    return true;
  }
  const { receiptFiles } = await readExpense(storage, dir);
  const names = (await storage.list(receiptFolder(dir))).filter((name) => !isOsFile(name));
  const others = (await storage.list(dir)).filter((name) => !isOsFile(name) && name !== EXPENSE_JSON && name !== RECEIPT_DIR);
  const onlyOurs = others.length === 0 && names.every((name) => copies.includes(name)) && receiptFiles.every((name) => copies.includes(name));
  return onlyOurs && text === toJson(expenseToJson({ ...newExpense(expense, dir, null), receiptFiles }));
}

/** Deletes the expense a link made, and returns false with nothing deleted when anything in it changed since. */
export function removeNewExpense(storage: InvoiceStorage, receipt: InboxReceipt, { expense }: NewExpense, { dir, attachedAs }: { dir: string; attachedAs: string | null }): Promise<boolean> {
  return storage.withLock(expenseLock(dir), async () => {
    const copies = (await copiesIn(storage, receiptFolder(dir), await originalBytes(storage, receipt))).filter((name) => name === attachedAs);
    if (!(await isUnchanged(storage, dir, expense, copies))) {
      return false;
    }
    await storage.remove(`${dir}/${EXPENSE_JSON}`);
    await removeFiles(storage, receiptFolder(dir), copies);
    return true;
  });
}
