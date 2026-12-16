import { isOsFile, readJsonList, toJson } from '../folder';
import { readIssued } from '../issue';
import type { InvoiceStorage } from '../storage';
import { InvoiceError } from '../types';
import { withoutDates } from './autoClass';
import type { LedgerLine, LineRef } from './bankLine';
import { BANK_DIR, bankLock, ledgerPath, STATEMENTS } from './bankPaths';
import { ClassSource } from './ClassSource';

/** The stored lines of one account, newest first; none before the first import, an error for a damaged file. */
export async function readLedger(storage: InvoiceStorage, account: string): Promise<LedgerLine[]> {
  return withIssued(storage, (await readJsonList(storage, ledgerPath(account), isStoredLine)).map(withWhy));
}

type StoredLine = Omit<LedgerLine, 'why' | 'invoiceNumbers'> & Partial<Pick<LedgerLine, 'why' | 'invoiceNumbers'>>;

function isStoredLine(value: unknown): value is StoredLine {
  const raw = typeof value === 'object' && value !== null ? (value as Partial<StoredLine>) : {};
  return typeof raw.key === 'string' && typeof raw.date === 'string' && typeof raw.description === 'string' && Number.isFinite(raw.amountCents);
}

function withWhy(line: StoredLine): LedgerLine {
  const why = line.why ?? { source: line.needsReview ? ClassSource.None : ClassSource.Manual, match: null };
  return { ...line, why, invoiceNumbers: withoutDates(line.invoiceNumbers ?? [], line.description) };
}

async function withIssued(storage: InvoiceStorage, lines: LedgerLine[]): Promise<LedgerLine[]> {
  const numbers = [...new Set(lines.flatMap((line) => line.invoiceNumbers))];
  const records = await Promise.all(numbers.map((number) => readIssued(storage, number)));
  const issued = new Set(records.map((record) => record?.number));
  return lines.map((line) => (line.invoiceNumbers.length === 0 ? line : { ...line, invoicesIssued: line.invoiceNumbers.every((number) => issued.has(number)) }));
}

/** Writes the lines of one account. */
export async function saveLedger(storage: InvoiceStorage, account: string, lines: LedgerLine[]): Promise<void> {
  await storage.replace(ledgerPath(account), toJson(lines.map(({ invoicesIssued: _invoicesIssued, ...stored }) => stored)));
}

/** The accounts that have a ledger under bank/. */
export async function listBankAccounts(storage: InvoiceStorage): Promise<string[]> {
  const names = (await storage.list(BANK_DIR)).filter((name) => name !== STATEMENTS && !name.includes('.') && !isOsFile(name));
  const withLedger = await Promise.all(names.map(async (name) => ((await storage.readText(ledgerPath(name))) === null ? null : name)));
  return withLedger.filter((name): name is string => name !== null);
}

/** One stored line; undefined when the account has no line with the key. */
export async function findLine(storage: InvoiceStorage, { account, key }: LineRef): Promise<LedgerLine | undefined> {
  return (await readLedger(storage, account)).find((line) => line.key === key);
}

/** Changes one line under the account lock; throws InvoiceError when no line has the key. */
export function updateLedgerLine(
  storage: InvoiceStorage, account: string, key: string, change: (line: LedgerLine) => Promise<LedgerLine>,
): Promise<LedgerLine> {
  return storage.withLock(bankLock(account), async () => {
    const lines = await readLedger(storage, account);
    const found = lines.find((line) => line.key === key);
    if (found === undefined) {
      throw new InvoiceError([{ path: 'key', message: `no bank line ${key}` }]);
    }
    const updated = await change(found);
    await saveLedger(storage, account, lines.map((line) => (line.key === key ? updated : line)));
    return updated;
  });
}
