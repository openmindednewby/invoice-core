import { LineKind } from '../bank/LineKind';
import { proofMissing } from '../bank/proof';
import { ProofKind } from '../bank/ProofKind';
import { GapReason } from './GapReason';
import type { PackData, PackLine } from './packData';
import type { PackDocument } from './packDocuments';

const ACCOUNT_CURRENCY = 'account currency';
const SEPARATOR = ' ; ';

export interface PackGap {
  reason: GapReason;
  date: string;
  account: string;
  description: string;
  amountCents: number;
  currency: string;
  file: string;
}

function reasonOf({ line, notFound }: PackLine): GapReason | null {
  if (line.kind === LineKind.ToReview) {
    return GapReason.ToReview;
  }
  if (!proofMissing(line)) {
    return null;
  }
  return line.invoiceNumbers.length > 0 && notFound.length > 0 ? GapReason.UnknownInvoice : GapReason.NoDocument;
}

function lineGap(packLine: PackLine): PackGap[] {
  const { line, notFound } = packLine;
  const reason = reasonOf(packLine);
  return reason === null ? [] : [{
    reason, date: line.date, account: line.account, description: line.description, amountCents: line.amountCents, currency: ACCOUNT_CURRENCY,
    file: reason === GapReason.UnknownInvoice ? notFound.join(SEPARATOR) : '',
  }];
}

function receiptGap({ date, party, totalCents, currency }: PackDocument): PackGap {
  return { reason: GapReason.NoReceipt, date, account: '', description: party, amountCents: totalCents, currency, file: '' };
}

/** Every gap of the year: lines to sort, lines with no known document, and expenses with no receipt. */
export function gapsOf({ lines, documents }: PackData): PackGap[] {
  const namedByLine = new Set(lines.filter((line) => reasonOf(line) === GapReason.NoDocument).flatMap((line) => line.documents));
  const noReceipt = documents.filter((document) => document.kind === ProofKind.Expense && document.files.length === 0 && !namedByLine.has(document));
  return [...lines.flatMap(lineGap), ...noReceipt.map(receiptGap)];
}
