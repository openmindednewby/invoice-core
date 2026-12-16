import { CARD_TYPE } from '../audit/auditFixtures';
import type { LedgerLine } from '../bank/bankLine';
import { LineKind } from '../bank/LineKind';
import type { IncomingFile, ReceiptMail, ReceiptValues } from '../inbox/receipt';
import { createMemoryStorage } from '../memoryStorage';
import type { InvoiceStorage } from '../storage';
import { MAIN_ACCOUNT, packLine, saveLines, textBytes } from './yearPackFixtures';

export const NOTHING_READ: ReceiptValues = { date: null, amountCents: null, currency: null, supplier: null, supplierVat: null, vatCents: null, category: null };
export const NOW = { now: (): Date => new Date('2026-11-20T09:30:00Z') };

/** The values of a synthetic 7.00 EUR coffee receipt, with any field overridden. */
export function readValues(overrides: Partial<ReceiptValues> = {}): ReceiptValues {
  return { ...NOTHING_READ, date: '2026-11-14', amountCents: 700, currency: 'EUR', supplier: 'Example Cafe', ...overrides };
}

export function incoming(name: string, overrides: Partial<ReceiptValues> = {}, mail: ReceiptMail | null = null): IncomingFile {
  return { name, bytes: textBytes(`bytes of ${name}`), mail, values: readValues(overrides) };
}

export function mailOf(messageId: string, partId: string | null): ReceiptMail {
  return { messageId, partId, sender: 'billing@supplier.example', subject: 'Your invoice', date: '2026-11-13' };
}

/** A synthetic card purchase with no purchase date in its text. */
export function cardLine(key: string, date: string, amountCents = -700, overrides: Partial<LedgerLine> = {}): LedgerLine {
  return packLine(
    { date, kind: LineKind.Expense, amountCents, type: CARD_TYPE, category: 'meals-and-entertainment' },
    { key, description: `SAMPLE SHOP LTD PURCHASE ${key}`, ...overrides });
}

export async function storageWith(lines: LedgerLine[]): Promise<InvoiceStorage> {
  const storage = createMemoryStorage();
  await saveLines(storage, MAIN_ACCOUNT, lines);
  return storage;
}

/** A storage whose writes all fail from the given one on, as when the browser closes halfway. */
export function stoppingAt(storage: InvoiceStorage, write: number): InvoiceStorage {
  let count = 0;
  const guarded = <A extends unknown[]>(work: (...args: A) => Promise<void>) => (...args: A): Promise<void> => {
    count += 1;
    return count >= write ? Promise.reject(new Error('stopped')) : work(...args);
  };
  return { ...storage, writeNew: guarded(storage.writeNew), replace: guarded(storage.replace), remove: guarded(storage.remove) };
}

/** Every file of a storage as text, by path. */
export async function filesOf(storage: InvoiceStorage, dir = ''): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  for (const name of await storage.list(dir)) {
    const path = dir === '' ? name : `${dir}/${name}`;
    const text = await storage.readText(path);
    Object.assign(found, text === null ? await filesOf(storage, path) : { [path]: text });
  }
  return found;
}
