import { readJsonFile, toJson } from '../folder';
import type { InvoiceStorage } from '../storage';
import { InvoiceError } from '../types';
import { isRealDate } from '../validate';
import type { LedgerLine, LineClass, LineRef } from './bankLine';
import { BANK_DIR } from './bankPaths';
import { ClassSource } from './ClassSource';
import { findLine, listBankAccounts, readLedger, updateLedgerLine } from './ledgerStore';
import { LineKind } from './LineKind';

export const PERSONAL_JSON = `${BANK_DIR}/personal.json`;
const PERSONAL_LOCK = 'bank-personal';
const LINE = 'line';

type EarlierClass = Pick<LineClass, 'kind' | 'category' | 'needsReview' | 'why'>;

interface PersonalMark extends LineRef {
  before: EarlierClass;
}

export interface Repayment {
  date: string;
  amountCents: number;
  line: LineRef | null;
}

interface PersonalFile {
  marks: PersonalMark[];
  repayments: Repayment[];
}

export interface OwnerDebt {
  lines: LedgerLine[];
  repayments: Repayment[];
  personalCents: number;
  repaidCents: number;
  owedCents: number;
}

function refuse(path: string, message: string): InvoiceError {
  return new InvoiceError([{ path, message }]);
}

function isSameLine(a: LineRef, b: LineRef): boolean {
  return a.account === b.account && a.key === b.key;
}

async function readPersonal(storage: InvoiceStorage): Promise<PersonalFile> {
  if ((await storage.readText(PERSONAL_JSON)) === null) {
    return { marks: [], repayments: [] };
  }
  const { marks, repayments } = await readJsonFile<Partial<PersonalFile>>(storage, PERSONAL_JSON, 'file');
  if (!Array.isArray(marks) || !Array.isArray(repayments)) {
    throw refuse('file', `is damaged: ${PERSONAL_JSON}`);
  }
  return { marks, repayments };
}

function updatePersonal(storage: InvoiceStorage, change: (file: PersonalFile) => PersonalFile): Promise<void> {
  return storage.withLock(PERSONAL_LOCK, async () => storage.replace(PERSONAL_JSON, toJson(change(await readPersonal(storage)))));
}

function withoutMark(marks: PersonalMark[], target: LineRef): PersonalMark[] {
  return marks.filter((mark) => !isSameLine(mark, target));
}

/** Marks one purchase as the owner's own, so the owner owes it to the company; makes no rule for later lines. */
export function markPersonal(storage: InvoiceStorage, target: LineRef): Promise<LedgerLine> {
  return updateLedgerLine(storage, target.account, target.key, async (line) => {
    if (line.kind === LineKind.OwnerPersonal) {
      return line;
    }
    if (line.amountCents >= 0) {
      throw refuse(LINE, 'is not a purchase');
    }
    if (line.proof !== null) {
      throw refuse(LINE, 'has a document; remove that link first');
    }
    const { kind, category, needsReview, why, account, key } = line;
    await updatePersonal(storage, (file) => ({ ...file, marks: [...withoutMark(file.marks, line), { account, key, before: { kind, category, needsReview, why } }] }));
    return { ...line, kind: LineKind.OwnerPersonal, category: null, needsReview: false, why: { source: ClassSource.Manual, match: null } };
  });
}

/** Gives a line marked personal its earlier kind and category back. */
export async function undoPersonal(storage: InvoiceStorage, target: LineRef): Promise<LedgerLine> {
  const undone = await updateLedgerLine(storage, target.account, target.key, async (line) => {
    if (line.kind !== LineKind.OwnerPersonal) {
      throw refuse(LINE, 'is not personal');
    }
    const mark = (await readPersonal(storage)).marks.find((candidate) => isSameLine(candidate, line));
    if (mark === undefined) {
      throw refuse(LINE, 'the earlier kind is not known; choose a kind instead');
    }
    return { ...line, ...mark.before };
  });
  await updatePersonal(storage, (file) => ({ ...file, marks: withoutMark(file.marks, undone) }));
  return undone;
}

function checkRepayment({ date, amountCents }: Repayment): void {
  const errors = [
    ...(isRealDate(date) ? [] : [{ path: 'date', message: 'must be a real date as YYYY-MM-DD' }]),
    ...(Number.isSafeInteger(amountCents) && amountCents > 0 ? [] : [{ path: 'amountCents', message: 'must be whole cents, more than zero' }]),
  ];
  if (errors.length > 0) {
    throw new InvoiceError(errors);
  }
}

/** Records by hand what the owner paid back to the company. */
export async function recordRepayment(storage: InvoiceStorage, date: string, amountCents: number): Promise<Repayment> {
  const repayment: Repayment = { date, amountCents, line: null };
  checkRepayment(repayment);
  await updatePersonal(storage, (file) => ({ ...file, repayments: [...file.repayments, repayment] }));
  return repayment;
}

/** Records an incoming bank line as a repayment, with the date and amount of the bank; a line counts once. */
export async function recordRepaymentLine(storage: InvoiceStorage, target: LineRef): Promise<Repayment> {
  const line = await findLine(storage, target);
  if (line === undefined || line.amountCents <= 0 || line.kind === LineKind.OwnerPersonal) {
    throw refuse(LINE, 'is not money in');
  }
  const repayment: Repayment = { date: line.date, amountCents: line.amountCents, line: { account: line.account, key: line.key } };
  await updatePersonal(storage, (file) => {
    if (file.repayments.some((earlier) => earlier.line !== null && isSameLine(earlier.line, line))) {
      throw refuse(LINE, 'is already a repayment');
    }
    return { ...file, repayments: [...file.repayments, repayment] };
  });
  return repayment;
}

/** Every repayment recorded, in the order it was recorded. */
export async function readRepayments(storage: InvoiceStorage): Promise<Repayment[]> {
  return (await readPersonal(storage)).repayments;
}

/** What the owner owes the company: the personal lines, oldest first, minus the repayments. */
export function ownerDebtOf(lines: readonly LedgerLine[], repayments: readonly Repayment[]): OwnerDebt {
  const personal = lines.filter((line) => line.kind === LineKind.OwnerPersonal).sort((a, b) => a.date.localeCompare(b.date));
  const personalCents = personal.reduce((total, line) => total - line.amountCents, 0);
  const repaidCents = repayments.reduce((total, repayment) => total + repayment.amountCents, 0);
  return { lines: personal, repayments: [...repayments].sort((a, b) => a.date.localeCompare(b.date)), personalCents, repaidCents, owedCents: personalCents - repaidCents };
}

/** What the owner owes the company over every account and year. */
export async function readOwnerDebt(storage: InvoiceStorage): Promise<OwnerDebt> {
  const ledgers = await Promise.all((await listBankAccounts(storage)).map((account) => readLedger(storage, account)));
  return ownerDebtOf(ledgers.flat(), await readRepayments(storage));
}
