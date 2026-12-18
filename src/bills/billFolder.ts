import { firstFree } from '../expenses/expensePaths';
import { isOsFile, readJsonFile, toJson } from '../folder';
import { isStorageExistsError } from '../storage';
import type { InvoiceStorage } from '../storage';
import { InvoiceError } from '../types';
import type { FieldError } from '../types';
import { isRealDate } from '../validate';
import { BillStatus } from './BillStatus';
import { billFromJson, billToJson, totalAccepted } from './billFile';
import type { Bill, BillInput, BillJson } from './billFile';

export const BILLS_DIR = 'bills';
export const BILL_PDF = 'bill.pdf';
export const BILL_JSON = 'bill.json';
/** Held while a bill number is checked and written, so two bills never get the same one. */
export const BILL_NUMBERS_LOCK = 'bill-numbers';
const BILL_LABEL = 'bill';
const YEAR = /^\d{4}$/;
const FALLBACK_SLUG = 'unnamed';
const YEAR_LENGTH = 4;
const REQUIRED = 'is required';
const REAL_DATE = 'must be a real date as YYYY-MM-DD';

export interface BillList {
  bills: Bill[];
  broken: string[];
}

export function supplierSlug(supplier: string): string {
  const word = supplier.normalize('NFD').toLowerCase().split(/[^a-z0-9]+/).find((part) => part.length > 0);
  return word ?? FALLBACK_SLUG;
}

function yearOf(issueDate: string): string {
  return issueDate.slice(0, YEAR_LENGTH);
}

function safeNumber(number: string): string {
  return number.replace(/[^A-Za-z0-9-]+/g, '-');
}

/** The folder a new bill gets: bills/<issue year>/<supplier slug>-<number>; an edited bill keeps the one it has. */
export function billDir(supplier: string, number: string, issueDate: string): string {
  return `${BILLS_DIR}/${yearOf(issueDate)}/${supplierSlug(supplier)}-${safeNumber(number)}`;
}

/** The folder a bill's details make now; its real folder is bill.dir. */
export function currentDir({ supplier, number, issueDate }: BillInput): string {
  return billDir(supplier, number, issueDate);
}

/** The stored bill.json object, with the fields a bill does not have; throws InvoiceError if missing or not JSON. */
export function readBillJson(storage: InvoiceStorage, dir: string): Promise<BillJson> {
  return readJsonFile<BillJson>(storage, `${dir}/${BILL_JSON}`, BILL_LABEL);
}

/** Reads one bill's bill.json; throws InvoiceError if missing or not JSON. */
export async function readBill(storage: InvoiceStorage, dir: string): Promise<Bill> {
  return billFromJson(dir, await readBillJson(storage, dir));
}

/** Writes a bill back to its bill.json, keeping any field the file has that a bill does not. */
export async function saveBill(storage: InvoiceStorage, bill: Bill): Promise<void> {
  const existing = await readBillJson(storage, bill.dir);
  await storage.replace(`${bill.dir}/${BILL_JSON}`, toJson(billToJson(bill, existing)));
}

/** Every record folder under root/<year>/, for a store laid out by year. */
export async function yearDirs(storage: InvoiceStorage, root: string): Promise<string[]> {
  const years = (await storage.list(root)).filter((name) => YEAR.test(name));
  const perYear = await Promise.all(years.map(async (year) => (await storage.list(`${root}/${year}`))
    .filter((name) => !isOsFile(name)).map((name) => `${root}/${year}/${name}`)));
  return perYear.flat();
}

/** Lists every bill in bills/; a folder whose bill.json cannot be read is returned in broken. */
export async function listBills(storage: InvoiceStorage): Promise<BillList> {
  const result: BillList = { bills: [], broken: [] };
  for (const dir of await yearDirs(storage, BILLS_DIR)) {
    if ((await storage.list(dir)).includes(BILL_JSON)) {
      await readBill(storage, dir).then((bill) => result.bills.push(bill), () => result.broken.push(dir));
    }
  }
  return result;
}

/** The field errors of a bill's details. */
export function inputErrors(input: BillInput): FieldError[] {
  return [
    ...(input.supplier.trim().length === 0 ? [{ path: 'supplier', message: REQUIRED }] : []),
    ...(input.number.trim().length === 0 ? [{ path: 'number', message: REQUIRED }] : []),
    ...(isRealDate(input.issueDate) ? [] : [{ path: 'issueDate', message: REAL_DATE }]),
    ...(input.dueDate === null || isRealDate(input.dueDate) ? [] : [{ path: 'dueDate', message: REAL_DATE }]),
    ...(totalAccepted(input) ? [] : [{ path: 'total', message: 'must equal net + VAT + not subject to VAT' }]),
  ];
}

function alreadyFiled(number: string): InvoiceError {
  return new InvoiceError([{ path: 'number', message: `bill ${number} from this supplier is already filed` }]);
}

/** Whether two bills have the same supplier slug, issue year and number, whatever the letter case. */
export function isSameNumber(a: BillInput, b: BillInput): boolean {
  const isSameSeries = supplierSlug(a.supplier) === supplierSlug(b.supplier) && yearOf(a.issueDate) === yearOf(b.issueDate);
  return isSameSeries && a.number.trim().toLowerCase() === b.number.trim().toLowerCase();
}

/** Refuses a supplier, issue year and number that one of the bills already has. */
export function checkNumberFree(input: BillInput, bills: Bill[]): void {
  if (bills.some((bill) => isSameNumber(bill, input))) {
    throw alreadyFiled(input.number);
  }
}

async function fileBill(storage: InvoiceStorage, pdf: Uint8Array, input: BillInput): Promise<Bill> {
  const { bills } = await listBills(storage);
  checkNumberFree(input, bills);
  const dir = firstFree(currentDir(input), new Set(bills.map((bill) => bill.dir.toLowerCase())));
  if ((await storage.list(dir)).includes(BILL_JSON)) {
    throw alreadyFiled(input.number);
  }
  const bill: Bill = { ...input, dir, status: BillStatus.Unpaid, paidOn: null, proofFiles: [] };
  try {
    await storage.writeNew(`${dir}/${BILL_PDF}`, pdf);
  } catch (error) {
    throw isStorageExistsError(error) ? alreadyFiled(input.number) : error;
  }
  await storage.writeNew(`${dir}/${BILL_JSON}`, toJson(billToJson(bill)));
  return bill;
}

/** Files a received bill: copies the PDF unchanged and writes bill.json, unpaid with no proofs. */
export async function addBill(storage: InvoiceStorage, pdf: Uint8Array, input: BillInput): Promise<Bill> {
  const errors = inputErrors(input);
  if (errors.length > 0) {
    throw new InvoiceError(errors);
  }
  return storage.withLock(BILL_NUMBERS_LOCK, () => fileBill(storage, pdf, input));
}
