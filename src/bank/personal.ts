import { readJsonFile, toJson } from '../folder';
import { centsToAmount } from '../money';
import type { InvoiceStorage } from '../storage';
import { InvoiceError } from '../types';
import { isRealDate } from '../validate';
import type { LedgerLine, LineClass, LineRef } from './bankLine';
import { BANK_DIR, bankLock } from './bankPaths';
import { ClassSource } from './ClassSource';
import { findLine, listBankAccounts, readLedger, updateLedgerLine } from './ledgerStore';
import { LineKind } from './LineKind';
import { isOpenFor, isSameLine, ownerDebtOf } from './ownerDebt';
import type { OwnerDebt, Repayment } from './ownerDebt';

export const PERSONAL_JSON = `${BANK_DIR}/personal.json`;
const PERSONAL_LOCK = 'bank-personal';
const LINE = 'line';
const LINES = 'lines';
const REAL_DATE = 'must be a real date as YYYY-MM-DD';

type EarlierClass = Pick<LineClass, 'kind' | 'category' | 'needsReview' | 'why'>;

interface PersonalMark extends LineRef {
  before: EarlierClass;
}

type NewRepayment = Pick<Repayment, 'date' | 'amountCents' | 'line'>;

export interface RepaymentOptions {
  /** The caller's own id; the same id again returns the repayment already recorded, and is refused once that is cancelled. */
  id?: string;
  /** The personal lines it repays, in full; left out, it clears the oldest first. */
  lines?: LineRef[];
}

interface PersonalFile {
  marks: PersonalMark[];
  repayments: Repayment[];
}

function refuse(path: string, message: string): InvoiceError {
  return new InvoiceError([{ path, message }]);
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

function checkRepayment({ date, amountCents }: NewRepayment): void {
  const errors = [
    ...(isRealDate(date) ? [] : [{ path: 'date', message: REAL_DATE }]),
    ...(Number.isSafeInteger(amountCents) && amountCents > 0 ? [] : [{ path: 'amountCents', message: 'must be whole cents, more than zero' }]),
  ];
  if (errors.length > 0) {
    throw new InvoiceError(errors);
  }
}

async function readAllLines(storage: InvoiceStorage): Promise<LedgerLine[]> {
  return (await Promise.all((await listBankAccounts(storage)).map((account) => readLedger(storage, account)))).flat();
}

function checkCovers({ purchases }: OwnerDebt, covers: LineRef[], amountCents: number): void {
  if (covers.length === 0) {
    throw refuse(LINES, 'must name at least one line');
  }
  const unknown = covers.find((line) => !purchases.some((purchase) => isSameLine(purchase, line)));
  if (unknown !== undefined) {
    throw refuse(LINES, `${unknown.key} is not a personal purchase`);
  }
  const named = purchases.filter((purchase) => covers.some((line) => isSameLine(purchase, line)));
  const repaid = named.find(({ leftCents }) => leftCents <= 0);
  if (repaid !== undefined) {
    throw refuse(LINES, `${repaid.date} ${repaid.shop} is already repaid`);
  }
  const leftCents = named.reduce((total, purchase) => total + purchase.leftCents, 0);
  if (leftCents !== amountCents) {
    throw refuse('amountCents', `must be ${centsToAmount(leftCents)}, what is left on these lines`);
  }
}

function freeId(repayments: Repayment[]): string {
  const taken = new Set(repayments.map(({ id }) => id));
  let next = repayments.length + 1;
  while (taken.has(String(next))) {
    next += 1;
  }
  return String(next);
}

function isSameRepayment(stored: Repayment, added: NewRepayment, covers: LineRef[] | undefined): boolean {
  const isSameSource = stored.line === null || added.line === null ? stored.line === added.line : isSameLine(stored.line, added.line);
  const refs = (lines: LineRef[] = []): string => lines.map(({ account, key }) => JSON.stringify([account, key])).sort((a, b) => a.localeCompare(b)).join();
  return isSameSource && stored.date === added.date && stored.amountCents === added.amountCents && refs(stored.covers) === refs(covers);
}

async function addRepayment(storage: InvoiceStorage, added: NewRepayment, { id, lines }: RepaymentOptions): Promise<Repayment> {
  if (id?.trim() === '') {
    throw refuse('id', 'is required');
  }
  const covers = lines?.map(({ account, key }) => ({ account, key }));
  return storage.withLock(PERSONAL_LOCK, async () => {
    const file = await readPersonal(storage);
    const known = file.repayments.find((repayment) => repayment.id === id);
    if (known !== undefined) {
      if (known.cancelledOn !== null) {
        throw refuse('id', `${known.id} was cancelled; use a new id`);
      }
      if (!isSameRepayment(known, added, covers)) {
        throw refuse('id', `${known.id} is another repayment`);
      }
      return known;
    }
    if (added.line !== null && file.repayments.some(isOpenFor(added.line))) {
      throw refuse(LINE, 'is already a repayment');
    }
    if (covers !== undefined) {
      checkCovers(ownerDebtOf(await readAllLines(storage), file.repayments), covers, added.amountCents);
    }
    const repayment: Repayment = { id: id ?? freeId(file.repayments), ...added, cancelledOn: null, ...(covers === undefined ? {} : { covers }) };
    await storage.replace(PERSONAL_JSON, toJson({ ...file, repayments: [...file.repayments, repayment] }));
    return repayment;
  });
}

/** Records by hand what the owner paid back to the company, for the lines named or else for the oldest. */
export async function recordRepayment(storage: InvoiceStorage, date: string, amountCents: number, options: RepaymentOptions = {}): Promise<Repayment> {
  const repayment: NewRepayment = { date, amountCents, line: null };
  checkRepayment(repayment);
  return addRepayment(storage, repayment, options);
}

/** Records an incoming bank line as a repayment, with the date and amount of the bank; a line counts once. */
export function recordRepaymentLine(storage: InvoiceStorage, target: LineRef, options: RepaymentOptions = {}): Promise<Repayment> {
  return storage.withLock(bankLock(target.account), async () => {
    const line = await findLine(storage, target);
    if (line === undefined || line.amountCents <= 0 || line.kind === LineKind.OwnerPersonal) {
      throw refuse(LINE, 'is not money in');
    }
    if (line.proof !== null || line.invoiceNumbers.length > 0) {
      throw refuse(LINE, 'pays an invoice or has a document');
    }
    return addRepayment(storage, { date: line.date, amountCents: line.amountCents, line: { account: line.account, key: line.key } }, options);
  });
}

/** Cancels a repayment recorded by mistake; it stays in the history with the day it was cancelled. */
export async function cancelRepayment(storage: InvoiceStorage, id: string, on: string): Promise<void> {
  if (!isRealDate(on)) {
    throw refuse('cancelledOn', REAL_DATE);
  }
  await updatePersonal(storage, (file) => {
    if (!file.repayments.some((repayment) => repayment.id === id && repayment.cancelledOn === null)) {
      throw refuse('repayment', `no open repayment ${id}`);
    }
    return { ...file, repayments: file.repayments.map((repayment) => (repayment.id === id ? { ...repayment, cancelledOn: on } : repayment)) };
  });
}

/** Every repayment recorded, in the order it was recorded. */
export async function readRepayments(storage: InvoiceStorage): Promise<Repayment[]> {
  return (await readPersonal(storage)).repayments;
}

/** What the owner owes the company over every account and year. */
export async function readOwnerDebt(storage: InvoiceStorage): Promise<OwnerDebt> {
  return ownerDebtOf(await readAllLines(storage), await readRepayments(storage));
}
