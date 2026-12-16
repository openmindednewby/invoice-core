import { totalsByCategory, totalsByKind } from '../audit/auditTotals';
import { needsProof, proofMissing } from '../bank/proof';
import { GapTargetKind } from './GapTargetKind';
import { monthCoverage, monthsOfYear } from './packBank';
import type { PackData } from './packData';
import { monthOf } from './packDocuments';
import type { PackDocument } from './packDocuments';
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

function previewMonth(data: PackData, gaps: YearPackGap[], month: string, today: string): YearPackMonth {
  const documents = data.documents.filter(({ date }) => monthOf(date) === month);
  const lines = data.lines.map(({ line }) => line).filter(({ date }) => monthOf(date) === month);
  const salesCount = documents.filter(({ open }) => open.kind === GapTargetKind.Invoice).length;
  const needed = lines.filter(needsProof);
  return {
    month, salesCount, purchasesCount: documents.length - salesCount, lineCount: lines.length,
    proofNeededCount: needed.length, provenCount: needed.filter((line) => !proofMissing(line)).length,
    coverage: monthCoverage(data.accounts, data.coverage, month, today), gaps: gapsOfMonth(gaps, month),
  };
}

/** The numbers the screen shows, all taken from the pack's own data and its one gap list. */
export function previewOf(data: PackData, gaps: YearPackGap[], missingFiles: string[], today: string): YearPackPreview {
  const lines = data.lines.map(({ line }) => line);
  return {
    gapCount: gaps.length, missingFiles, coverage: data.coverage, documentCount: data.documents.length, lineCount: lines.length,
    gaps, gapsByReason: countByReason(gaps), paidNotInBank: paidNotInBank(data), byKind: totalsByKind(lines), byCategory: totalsByCategory(lines),
    months: monthsOfYear(data.year).map((month) => previewMonth(data, gaps, month, today)),
  };
}
