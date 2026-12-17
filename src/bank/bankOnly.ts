import { readCategories } from '../expenses/categories';
import type { ExpenseInput } from '../expenses/expenseFile';
import { fileExpense } from '../expenses/expenseFolder';
import { EXPENSE_JSON } from '../expenses/expensePaths';
import { ExpenseProof } from '../expenses/ExpenseProof';
import { readJsonList, toJson } from '../folder';
import { paidFromOf, supplierOf } from '../inbox/filedExpense';
import { EURO } from '../inbox/openLines';
import type { InvoiceStorage } from '../storage';
import { InvoiceError } from '../types';
import type { FieldError } from '../types';
import type { LedgerLine, LineRef } from './bankLine';
import { BANK_DIR } from './bankPaths';
import { ClassSource } from './ClassSource';
import { findLine, updateLedgerLine } from './ledgerStore';
import { LineKind } from './LineKind';
import { ProofKind } from './ProofKind';
import { purchaseDate } from './purchaseDate';

const BATCHES_JSON = `${BANK_DIR}/bank-only.json`;
const BATCH_LOCK = 'bank-only';
const BATCH_PREFIX = 'bank-only-';
const OPEN_KINDS = new Set<string>([LineKind.Expense, LineKind.ToReview]);

type LineBefore = Pick<LedgerLine, 'kind' | 'category' | 'needsReview' | 'why'>;

interface BankOnlyItem {
  line: LineRef;
  dir: string;
  json: string;
  before: LineBefore;
}

interface BankOnlyBatch {
  id: string;
  items: BankOnlyItem[];
}

function isBatch(value: unknown): value is BankOnlyBatch {
  const raw = typeof value === 'object' && value !== null ? (value as Partial<BankOnlyBatch>) : {};
  return typeof raw.id === 'string' && Array.isArray(raw.items);
}

function readBatches(storage: InvoiceStorage): Promise<BankOnlyBatch[]> {
  return readJsonList(storage, BATCHES_JSON, isBatch);
}

function nextId(batches: BankOnlyBatch[]): string {
  const numbers = batches.map(({ id }) => Number(id.slice(BATCH_PREFIX.length))).filter(Number.isFinite);
  return `${BATCH_PREFIX}${String(Math.max(0, ...numbers) + 1)}`;
}

/** Whether a line is money out that may be a company cost and is linked to no document. */
export function isOpenOutgoing({ amountCents, proof, kind }: LedgerLine): boolean {
  return amountCents < 0 && proof === null && OPEN_KINDS.has(kind);
}

function refuse(errors: FieldError[]): void {
  if (errors.length > 0) {
    throw new InvoiceError(errors);
  }
}

async function lineErrors(storage: InvoiceStorage, lines: LineRef[]): Promise<FieldError[]> {
  const found = await Promise.all(lines.map((target) => findLine(storage, target)));
  const keys = lines.map(({ account, key }) => `${account}:${key}`);
  return found.flatMap((line, index) => {
    const path = `lines[${String(index)}]`;
    if (keys.indexOf(keys[index] ?? '') !== index) {
      return [{ path, message: 'names a line already in the batch' }];
    }
    return line !== undefined && isOpenOutgoing(line) ? [] : [{ path, message: 'is not an open outgoing line with no document' }];
  });
}

async function checkBatch(storage: InvoiceStorage, lines: LineRef[], category: string): Promise<void> {
  const ids = (await readCategories(storage)).map(({ id }) => id);
  refuse([
    ...(lines.length === 0 ? [{ path: 'lines', message: 'must name at least one line' }] : []),
    ...(ids.includes(category) ? [] : [{ path: 'category', message: 'must be one of the expense categories' }]),
    ...(await lineErrors(storage, lines)),
  ]);
}

function expenseOfLine(line: LedgerLine, category: string): ExpenseInput {
  const totalCents = -line.amountCents;
  return {
    supplier: supplierOf(line), supplierVat: '', date: purchaseDate(line), description: line.description, category, currency: EURO,
    netCents: totalCents, vatCents: 0, vatRate: null, vatReclaimable: false, totalCents, paidFrom: paidFromOf(line),
  };
}

function linked(line: LedgerLine, dir: string, category: string): Promise<LedgerLine> {
  refuse(isOpenOutgoing(line) ? [] : [{ path: 'key', message: `bank line ${line.key} is no longer open` }]);
  return Promise.resolve({
    ...line, kind: LineKind.Expense, category, needsReview: false, why: { source: ClassSource.Manual, match: null }, proof: { kind: ProofKind.Expense, ref: dir, files: [], bankLine: true },
  });
}

async function removeItem(storage: InvoiceStorage, { line, dir, before }: BankOnlyItem): Promise<void> {
  if ((await findLine(storage, line))?.proof?.ref === dir) {
    await updateLedgerLine(storage, line.account, line.key, (current) => Promise.resolve({ ...current, ...before, proof: null }));
  }
  await storage.remove(`${dir}/${EXPENSE_JSON}`);
}

function errorsOf(error: unknown): FieldError[] {
  return error instanceof InvoiceError ? error.errors : [{ path: 'batch', message: error instanceof Error ? error.message : String(error) }];
}

async function rollBack(storage: InvoiceStorage, items: BankOnlyItem[], error: unknown): Promise<never> {
  const left: string[] = [];
  for (const item of items) {
    await removeItem(storage, item).catch(() => left.push(item.dir));
  }
  throw new InvoiceError([...errorsOf(error), ...left.map((dir) => ({ path: 'batch', message: `not rolled back: ${dir}` }))]);
}

async function fileOne(storage: InvoiceStorage, target: LineRef, category: string): Promise<BankOnlyItem> {
  const line = await findLine(storage, target);
  if (line === undefined) {
    throw new InvoiceError([{ path: 'key', message: `no bank line ${target.key}` }]);
  }
  const filed = await fileExpense(storage, expenseOfLine(line, category), null, ExpenseProof.BankLine);
  const { kind, needsReview, why } = line;
  const item = { line: target, dir: filed.dir, json: (await storage.readText(`${filed.dir}/${EXPENSE_JSON}`)) ?? '', before: { kind, category: line.category, needsReview, why } };
  await updateLedgerLine(storage, target.account, target.key, (current) => linked(current, filed.dir, category)).catch(async (error: unknown) => {
    await storage.remove(`${filed.dir}/${EXPENSE_JSON}`);
    throw error;
  });
  return item;
}

/** Files open outgoing lines as company expenses whose proof is the bank line, all or none; returns the batch id. */
export function fileBankOnly(storage: InvoiceStorage, lines: LineRef[], category: string): Promise<string> {
  return storage.withLock(BATCH_LOCK, async () => {
    await checkBatch(storage, lines, category);
    const items: BankOnlyItem[] = [];
    try {
      for (const target of lines) {
        items.push(await fileOne(storage, target, category));
      }
      const batches = await readBatches(storage);
      const id = nextId(batches);
      await storage.replace(BATCHES_JSON, toJson([...batches, { id, items }]));
      return id;
    } catch (error) {
      return rollBack(storage, items, error);
    }
  });
}

async function isUnchanged(storage: InvoiceStorage, { line, dir, json }: BankOnlyItem): Promise<boolean> {
  return (await storage.readText(`${dir}/${EXPENSE_JSON}`)) === json && (await findLine(storage, line))?.proof?.ref === dir;
}

/** Removes a batch's expenses and unlinks its lines; refuses, removing nothing, when any of them changed since. */
export function undoBankOnly(storage: InvoiceStorage, batchId: string): Promise<void> {
  return storage.withLock(BATCH_LOCK, async () => {
    const batches = await readBatches(storage);
    const batch = batches.find(({ id }) => id === batchId);
    refuse(batch === undefined ? [{ path: 'batch', message: `no bank-only batch ${batchId}` }] : []);
    const items = batch?.items ?? [];
    const unchanged = await Promise.all(items.map((item) => isUnchanged(storage, item)));
    refuse(unchanged.every(Boolean) ? [] : [{ path: 'batch', message: 'an expense or line of the batch changed since it was filed' }]);
    for (const item of items) {
      await removeItem(storage, item);
    }
    await storage.replace(BATCHES_JSON, toJson(batches.filter(({ id }) => id !== batchId)));
  });
}
