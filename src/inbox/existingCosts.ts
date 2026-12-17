import { proofFiles } from '../bank/proof';
import { ProofKind } from '../bank/ProofKind';
import { listBills } from '../bills/billFolder';
import { listExpenses } from '../expenses/expenseFolder';
import { sha256Hex } from '../sendLog';
import type { InvoiceStorage } from '../storage';
import { mayBeEnteredFor } from './nearDates';
import { recordKey } from './openLines';
import type { OpenLine } from './openLines';
import type { ExistingCost, InboxReceipt, LinkChoice } from './receipt';

export interface CostRecord {
  cost: Omit<ExistingCost, 'sameFile'>;
  fileHashes: Set<string>;
}

export interface CostRecords {
  records: CostRecord[];
  broken: string[];
}

async function withHashes(storage: InvoiceStorage, cost: CostRecord['cost']): Promise<CostRecord> {
  const files = await Promise.all((await proofFiles(storage, cost.kind, cost.ref)).map((path) => storage.readBytes(path)));
  return { cost, fileHashes: new Set(await Promise.all(files.flatMap((bytes) => (bytes === null ? [] : [sha256Hex(bytes)])))) };
}

/** Every expense and bill with its file hashes and whether a bank line has it, and the folders that cannot be read. */
export async function readCostRecords(storage: InvoiceStorage, proven: Set<string>): Promise<CostRecords> {
  const [expenses, bills] = await Promise.all([listExpenses(storage), listBills(storage)]);
  const costs = [
    ...expenses.expenses.map(({ dir, supplier, date, totalCents, currency }) => ({ kind: ProofKind.Expense as const, ref: dir, number: null, supplier, date, paidOn: null, totalCents, currency })),
    ...bills.bills.map(({ dir, number, supplier, issueDate, paidOn, totalCents, currency }) => ({ kind: ProofKind.Bill as const, ref: dir, number, supplier, date: issueDate, paidOn, totalCents, currency })),
  ];
  const records: CostRecord[] = [];
  for (const cost of costs) {
    records.push(await withHashes(storage, { ...cost, linked: proven.has(recordKey(cost)) }));
  }
  return { records, broken: [...expenses.broken, ...bills.broken] };
}

function isSameCost({ values }: InboxReceipt, { cost }: CostRecord, lines: OpenLine[]): boolean {
  const isEnteredFor = (purchase: string | null): boolean => [cost.date, cost.paidOn].some((date) => mayBeEnteredFor(date, purchase));
  const asRead = cost.totalCents === values.amountCents && isEnteredFor(values.date);
  return asRead || lines.some(({ line, purchasedOn }) => cost.totalCents === -line.amountCents && isEnteredFor(purchasedOn));
}

/** The records with this receipt's file, and those no line has that may be the same cost entered earlier. */
export function existingCosts(receipt: InboxReceipt, lines: OpenLine[], records: CostRecord[]): ExistingCost[] {
  return records.flatMap((record) => {
    const sameFile = record.fileHashes.has(receipt.id);
    return sameFile || (!record.cost.linked && isSameCost(receipt, record, lines)) ? [{ ...record.cost, sameFile }] : [];
  });
}

/** A new expense, or the one open record with the same file and the line's amount; null when the owner must choose. */
export function safeChoice(existing: ExistingCost[], { line, filedAs }: OpenLine): LinkChoice | null {
  if (filedAs !== null) {
    return existing.every(({ ref }) => ref === filedAs.ref) ? { record: filedAs } : null;
  }
  const [only, second] = existing;
  if (only === undefined) {
    return { record: null };
  }
  const isSafe = second === undefined && only.sameFile && !only.linked && only.totalCents === -line.amountCents;
  return isSafe ? { record: { kind: only.kind, ref: only.ref } } : null;
}
