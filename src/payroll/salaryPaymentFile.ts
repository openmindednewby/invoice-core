import { isMonth } from '../expenses/recurringPeriods';
import { readJsonFile, toJson } from '../folder';
import type { InvoiceStorage } from '../storage';
import { InvoiceError } from '../types';
import type { StoredPayMonth } from './payMonths';
import { SalaryPart } from './SalaryPart';
import { isSameLine, isSameMonth } from './salaryPayments';
import type { SalaryPaymentEntry, SalaryPaymentItem, SalaryPayments } from './salaryPayments';

export const PAYROLL_DIR = 'payroll';
export const PAYROLL_LOCK = 'payroll';
export const SALARY_PAYMENTS_PATH = `${PAYROLL_DIR}/payments/payments.json`;

const NO_PAYMENTS: SalaryPayments = { entries: [], months: [] };
const PARTS: readonly unknown[] = [SalaryPart.Net, SalaryPart.Contributions];
const MONTH_CENTS = ['grossCents', 'employeeInsuranceCents', 'employeeGesyCents', 'netCents', 'employerCents', 'costCents'] as const;

export interface SalaryPaymentsRead {
  payments: SalaryPayments;
  broken: string[];
}

function fieldsOf<T>(value: unknown): Partial<Record<keyof T, unknown>> {
  return typeof value === 'object' && value !== null ? value : {};
}

function isPersonMonth(personId: unknown, period: unknown): boolean {
  return typeof personId === 'string' && typeof period === 'string' && isMonth(period);
}

function isEntry(value: unknown): value is SalaryPaymentEntry {
  const { account, key, items } = fieldsOf<SalaryPaymentEntry>(value);
  return typeof account === 'string' && typeof key === 'string' && Array.isArray(items) && items.length > 0 && items.every(isPaymentItem);
}

function isStoredMonth(value: unknown): value is StoredPayMonth {
  const fields = fieldsOf<StoredPayMonth>(value);
  const isAmount = (cents: unknown): boolean => Number.isSafeInteger(cents) && Number(cents) >= 0;
  return isPersonMonth(fields.personId, fields.period) && MONTH_CENTS.every((name) => isAmount(fields[name]))
    && typeof fields.double === 'boolean' && ['boolean', 'undefined'].includes(typeof fields.otherGross) && Number.isSafeInteger(fields.rulesYear);
}

function hasRepeatedLine(entries: readonly SalaryPaymentEntry[]): boolean {
  return entries.some((entry, index) => entries.findIndex((other) => isSameLine(other, entry)) !== index);
}

function isPayments(value: unknown): value is SalaryPayments {
  const { entries, months } = fieldsOf<SalaryPayments>(value);
  return Array.isArray(entries) && Array.isArray(months) && entries.every(isEntry) && !hasRepeatedLine(entries) && months.every(isStoredMonth)
    && entries.every(({ items }) => items.every((item) => months.some((month) => isSameMonth(month, item))));
}

async function readUndamaged(storage: InvoiceStorage): Promise<SalaryPayments | null> {
  if ((await storage.readText(SALARY_PAYMENTS_PATH)) === null) {
    return NO_PAYMENTS;
  }
  try {
    const read = await readJsonFile<unknown>(storage, SALARY_PAYMENTS_PATH, PAYROLL_DIR);
    return isPayments(read) ? read : null;
  } catch (error) {
    if (error instanceof InvoiceError) {
      return null;
    }
    throw error;
  }
}

/** Whether a value is a complete payment item with a whole number of cents above 0. */
export function isPaymentItem(value: unknown): value is SalaryPaymentItem {
  const { personId, period, part, cents } = fieldsOf<SalaryPaymentItem>(value);
  return isPersonMonth(personId, period) && PARTS.includes(part) && Number.isSafeInteger(cents) && Number(cents) > 0;
}

/** Reads the linked salary payments; a damaged file gives no payments and is listed by path. */
export async function readSalaryPayments(storage: InvoiceStorage): Promise<SalaryPaymentsRead> {
  const payments = await readUndamaged(storage);
  return { payments: payments ?? NO_PAYMENTS, broken: payments === null ? [SALARY_PAYMENTS_PATH] : [] };
}

/** The error for a damaged file that must stay as it is. */
export function damagedFile(path: string): InvoiceError {
  return new InvoiceError([{ path: PAYROLL_DIR, message: `damaged file, not overwritten: ${path}` }]);
}

/** The linked salary payments for a change; throws InvoiceError when the file is damaged. */
export async function requireSalaryPayments(storage: InvoiceStorage): Promise<SalaryPayments> {
  const payments = await readUndamaged(storage);
  if (payments === null) {
    throw damagedFile(SALARY_PAYMENTS_PATH);
  }
  return payments;
}

/** Writes the linked salary payments; the caller holds the payroll lock. */
export async function writeSalaryPayments(storage: InvoiceStorage, payments: SalaryPayments): Promise<void> {
  await storage.replace(SALARY_PAYMENTS_PATH, toJson(payments));
}
