import { totalsByCategory, totalsByKind } from '../audit/auditTotals';
import { needsProof, proofMissing } from '../bank/proof';
import { GapTargetKind } from './GapTargetKind';
import { monthCoverage, monthsOfYear } from './packBank';
import type { PackData, PackLine } from './packData';
import { monthOf } from './packDocuments';
import type { PackDocument } from './packDocuments';
import { bankOnlyLines } from './packBankOnly';
import { countByReason, gapsOfMonth } from './packGaps';
import type { PaidNotInBank, YearPackGap, YearPackMonth, YearPackPreview } from './previewTypes';

/** Whether a document is marked paid and no bank line of any year shows the payment. */
export function isPaidUnseen(document: PackDocument, { lines, linesOfOtherYears }: PackData): boolean {
  return document.paidOn !== null && ![...lines, ...linesOfOtherYears].some(({ documents }) => documents.includes(document));
}

function paidNotInBank(data: PackData): PaidNotInBank[] {
  return data.documents.flatMap((document) => {
    const { open, number, party, date, paidOn, totalCents, currency } = document;
    return paidOn !== null && isPaidUnseen(document, data) ? [{ open, number, name: party, date, paidOn, amountCents: totalCents, currency }] : [];
  });
}

function isProven({ line, documents }: PackLine, gaps: YearPackGap[]): boolean {
  const isGone = (file: string): boolean => gaps.some(({ path }) => path === file);
  return !proofMissing(line) && !documents.some(({ files }) => files.some(({ from }) => isGone(from)));
}

function previewMonth(data: PackData, gaps: YearPackGap[], month: string, today: string): YearPackMonth {
  const documents = data.documents.filter(({ date }) => monthOf(date) === month);
  const lines = data.lines.filter(({ line }) => monthOf(line.date) === month);
  const salesCount = documents.filter(({ open }) => open.kind === GapTargetKind.Invoice).length;
  const needed = lines.filter(({ line }) => needsProof(line));
  return {
    month, salesCount, purchasesCount: documents.length - salesCount, lineCount: lines.length,
    proofNeededCount: needed.length, provenCount: needed.filter((line) => isProven(line, gaps)).length,
    coverage: monthCoverage(data.accounts, data.coverage, month, today), gaps: gapsOfMonth(gaps, month),
    bankOnly: bankOnlyLines(data).filter(({ date }) => monthOf(date) === month),
  };
}

/** The numbers the screen shows, all taken from the pack's own data and its one gap list. */
export function previewOf(data: PackData, gaps: YearPackGap[], missingFiles: string[], today: string): YearPackPreview {
  const lines = data.lines.map(({ line }) => line);
  return {
    gapCount: gaps.length, missingFiles, coverage: data.coverage, documentCount: data.documents.length, lineCount: lines.length,
    gaps, gapsByReason: countByReason(gaps), paidNotInBank: paidNotInBank(data), byKind: totalsByKind(lines), byCategory: totalsByCategory(lines),
    months: monthsOfYear(data.year).map((month) => previewMonth(data, gaps, month, today)), bankOnly: bankOnlyLines(data),
  };
}
