import { LineKind } from '../bank/LineKind';
import { proofMissing } from '../bank/proof';
import { ProofKind } from '../bank/ProofKind';
import { folderName } from '../bills/billExport';
import { statusPath } from '../statusFile';
import { GapReason } from './GapReason';
import { isBankOnlyLine } from './packBankOnly';
import { GapTargetKind } from './GapTargetKind';
import type { PackAccount, PackStatement } from './packBank';
import type { PackData, PackLine } from './packData';
import { expenseFolderDate, monthOf } from './packDocuments';
import type { PackDocument } from './packDocuments';
import type { GapCount, YearPackGap } from './previewTypes';

const REASON_ORDER: readonly GapReason[] = [
  GapReason.NoDocument, GapReason.ToReview, GapReason.NoReceipt, GapReason.UnknownInvoice, GapReason.MissingFile, GapReason.UnreadableRecord,
];

type GapDetails = Omit<YearPackGap, 'reason' | 'path' | 'unknownInvoices'>;

export interface RecordGap extends YearPackGap {
  subject: PackLine | PackDocument;
}

function reasonOf(packLine: PackLine): GapReason | null {
  const { line, notFound } = packLine;
  if (line.kind === LineKind.ToReview) {
    return GapReason.ToReview;
  }
  if (isBankOnlyLine(packLine) || !proofMissing(line)) {
    return null;
  }
  return line.invoiceNumbers.length > 0 && notFound.length > 0 ? GapReason.UnknownInvoice : GapReason.NoDocument;
}

function ofLine({ line }: PackLine): GapDetails {
  const { date, account, description, amountCents, key } = line;
  return { date, account, name: description, amountCents, currency: null, open: { kind: GapTargetKind.BankLine, account, key } };
}

function ofDocument({ date, party, totalCents, currency, open }: PackDocument): GapDetails {
  return { date, account: null, name: party, amountCents: totalCents, currency, open };
}

function ofPath(path: string, date: string | null = null, account: string | null = null): GapDetails {
  return { date, account, name: folderName(path), amountCents: null, currency: null, open: null };
}

function lineGap(packLine: PackLine): RecordGap[] {
  const reason = reasonOf(packLine);
  return reason === null ? [] : [{ ...ofLine(packLine), reason, path: null, unknownInvoices: reason === GapReason.UnknownInvoice ? packLine.notFound : [], subject: packLine }];
}

function pathGap(reason: GapReason, path: string, details: GapDetails): YearPackGap {
  return { ...details, reason, path, unknownInvoices: [] };
}

/** The gaps of bank lines and documents: lines to sort, lines with no known document, and expenses with no receipt. */
export function recordGapsOf({ lines, documents, linesOfOtherYears }: PackData): RecordGap[] {
  const named = [...lines.filter((line) => reasonOf(line) === GapReason.NoDocument), ...[...lines, ...linesOfOtherYears].filter(isBankOnlyLine)];
  const namedByLine = new Set(named.flatMap((line) => line.documents));
  const noReceipt = documents.filter((document) => document.kind === ProofKind.Expense && document.files.length === 0 && !namedByLine.has(document));
  return [
    ...lines.flatMap(lineGap),
    ...noReceipt.map((document): RecordGap => ({ ...ofDocument(document), reason: GapReason.NoReceipt, path: null, unknownInvoices: [], subject: document })),
  ];
}

/** The gap of a document's file that is not in the folder; a line of this year that the document proves gives the date. */
export function documentFileGap(path: string, document: PackDocument, date = document.date): YearPackGap {
  return pathGap(GapReason.MissingFile, path, { ...ofDocument(document), date });
}

/** The gap of a file a bank line is linked to, which is not in the folder. */
export function lineFileGap(path: string, packLine: PackLine): YearPackGap {
  const document = packLine.documents.find(({ files }) => files.some(({ from }) => from === path));
  return document === undefined ? pathGap(GapReason.MissingFile, path, ofLine(packLine)) : documentFileGap(path, document, packLine.line.date);
}

/** The gap of a statement that is not in the folder, dated on the first day it covers in the month. */
export function statementGap({ path, period }: PackStatement, { account }: PackAccount, month: string): YearPackGap {
  return pathGap(GapReason.MissingFile, path, ofPath(path, monthOf(period.from) === month ? period.from : `${month}-01`, account));
}

/** The gap of a statement that is not in the folder and whose dates are not known. */
export function undatedStatementGap(path: string, account: string): YearPackGap {
  return pathGap(GapReason.MissingFile, path, ofPath(path, null, account));
}

/** The gaps of records that cannot be read; a broken payment status still tells its invoice, and an expense folder its date. */
export function unreadableGaps({ unreadable, documents, year }: PackData): YearPackGap[] {
  return unreadable.map((path) => {
    const invoice = documents.find(({ open }) => open.kind === GapTargetKind.Invoice && statusPath(open.ref) === path);
    return pathGap(GapReason.UnreadableRecord, path, invoice === undefined ? ofPath(path.slice(0, path.lastIndexOf('/')), expenseFolderDate(path, year)) : ofDocument(invoice));
  });
}

/** The gaps without repeats of one file, so a statement of two months is named in its first month only. */
export function withoutRepeats(gaps: YearPackGap[]): YearPackGap[] {
  const first = new Map(gaps.map(({ path }, index) => [path, index] as const).reverse());
  return gaps.filter(({ path }, index) => path === null || first.get(path) === index);
}

/** The gaps dated in a YYYY-MM month. */
export function gapsOfMonth(gaps: YearPackGap[], month: string): YearPackGap[] {
  return gaps.filter(({ date }) => date !== null && monthOf(date) === month);
}

/** The count of each reason present. */
export function countByReason(gaps: YearPackGap[]): GapCount[] {
  return REASON_ORDER.map((reason) => ({ reason, count: gaps.filter((gap) => gap.reason === reason).length })).filter(({ count }) => count > 0);
}
