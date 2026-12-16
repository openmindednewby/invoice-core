import { hasPhrase, words } from '../bank/payeeText';
import { EURO } from './openLines';
import type { OpenLine } from './openLines';
import type { InboxReceipt, LineSuggestion, ReceiptSuggestions } from './receipt';
import { SuggestionReason } from './SuggestionReason';

const MOST_DAYS_APART = 5;
const MOST_SUGGESTIONS = 5;
const MS_PER_DAY = 86400000;
const BEST_FIRST: SuggestionReason[] = [
  SuggestionReason.Fits, SuggestionReason.SeveralLines, SuggestionReason.SeveralReceipts, SuggestionReason.CurrencyUnsure, SuggestionReason.DateNotRead,
  SuggestionReason.DateFar, SuggestionReason.AmountNotRead, SuggestionReason.AmountDiffers, SuggestionReason.Undone,
];

export interface SureMatch {
  receipt: InboxReceipt;
  line: OpenLine;
}

interface RankedLine extends LineSuggestion {
  rank: number;
  namesShop: boolean;
  daysApart: number;
}

function daysApart({ values }: InboxReceipt, { purchasedOn }: OpenLine): number {
  return values.date === null ? Number.POSITIVE_INFINITY : Math.abs(Date.parse(values.date) - Date.parse(purchasedOn)) / MS_PER_DAY;
}

function isNear(receipt: InboxReceipt, line: OpenLine): boolean {
  return daysApart(receipt, line) <= MOST_DAYS_APART;
}

function isSameAmount({ values }: InboxReceipt, { line }: OpenLine): boolean {
  return values.amountCents === -line.amountCents;
}

function isKnownCurrency({ values }: InboxReceipt, { currency }: OpenLine): boolean {
  return values.currency !== null && (values.currency === EURO || values.currency === currency);
}

function wasUndone({ undoneLines }: InboxReceipt, { line }: OpenLine): boolean {
  return undoneLines.some(({ account, key }) => account === line.account && key === line.key);
}

function fits(receipt: InboxReceipt, line: OpenLine): boolean {
  return isSameAmount(receipt, line) && isNear(receipt, line) && isKnownCurrency(receipt, line) && !wasUndone(receipt, line);
}

function namesShop({ values }: InboxReceipt, { line }: OpenLine): boolean {
  return hasPhrase(line.description, words(values.supplier ?? '')[0] ?? '');
}

/** The pairs where exactly one line fits the receipt and no other waiting receipt fits that line. */
export function sureMatches(waiting: InboxReceipt[], lines: OpenLine[]): SureMatch[] {
  return waiting.flatMap((receipt) => {
    const [line, second] = lines.filter((candidate) => fits(receipt, candidate));
    const isSure = line !== undefined && second === undefined && !waiting.some((other) => other.id !== receipt.id && fits(other, line));
    return isSure ? [{ receipt, line }] : [];
  });
}

function doubtOfSameAmount(receipt: InboxReceipt, line: OpenLine): SuggestionReason | null {
  if (receipt.values.date === null) {
    return SuggestionReason.DateNotRead;
  }
  if (!isNear(receipt, line)) {
    return SuggestionReason.DateFar;
  }
  if (!isKnownCurrency(receipt, line)) {
    return SuggestionReason.CurrencyUnsure;
  }
  return wasUndone(receipt, line) ? SuggestionReason.Undone : null;
}

function doubtOf(receipt: InboxReceipt, line: OpenLine): SuggestionReason | null {
  if (receipt.values.amountCents === null) {
    return SuggestionReason.AmountNotRead;
  }
  return isSameAmount(receipt, line) ? doubtOfSameAmount(receipt, line) : SuggestionReason.AmountDiffers;
}

function isWorthShowing(receipt: InboxReceipt, line: OpenLine): boolean {
  const amountUnread = receipt.values.amountCents === null;
  return isSameAmount(receipt, line) || (isNear(receipt, line) && (amountUnread || namesShop(receipt, line)));
}

function reasonOfFit(receipt: InboxReceipt, line: OpenLine, waiting: InboxReceipt[], lines: OpenLine[]): SuggestionReason {
  if (lines.filter((candidate) => fits(receipt, candidate)).length > 1) {
    return SuggestionReason.SeveralLines;
  }
  return waiting.some((other) => other.id !== receipt.id && fits(other, line)) ? SuggestionReason.SeveralReceipts : SuggestionReason.Fits;
}

function byRank(a: RankedLine, b: RankedLine): number {
  const apart = a.daysApart === b.daysApart ? 0 : a.daysApart - b.daysApart;
  return a.rank - b.rank || Number(b.namesShop) - Number(a.namesShop) || apart || b.line.date.localeCompare(a.line.date);
}

/** The best open lines for each waiting receipt, most likely first, each with the reason it was not linked. */
export function suggestLines(waiting: InboxReceipt[], lines: OpenLine[]): ReceiptSuggestions[] {
  return waiting.map((receipt) => {
    const ranked = lines.filter((line) => isWorthShowing(receipt, line)).map((line): RankedLine => {
      const reason = doubtOf(receipt, line) ?? reasonOfFit(receipt, line, waiting, lines);
      return { line: line.line, reason, rank: BEST_FIRST.indexOf(reason), namesShop: namesShop(receipt, line), daysApart: daysApart(receipt, line) };
    });
    ranked.sort(byRank);
    return { receiptId: receipt.id, lines: ranked.slice(0, MOST_SUGGESTIONS).map(({ line, reason }) => ({ line, reason })) };
  });
}
