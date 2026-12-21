import { hasPhrase, words } from '../bank/payeeText';
import { ProofKind } from '../bank/ProofKind';
import { companyDoubt } from './companyFit';
import type { CompanyFacts } from './companyFit';
import { existingCosts, safeChoice } from './existingCosts';
import type { CostRecord } from './existingCosts';
import { areNear, daysBetween } from './nearDates';
import { EURO, recordKey } from './openLines';
import type { OpenLine } from './openLines';
import type { ExistingCost, InboxReceipt, LineSuggestion, ReceiptSuggestions, RecordRef } from './receipt';
import { isSenderVerified } from './senderVerified';
import { SuggestionReason } from './SuggestionReason';

const MOST_SUGGESTIONS = 5;
const BEST_FIRST: SuggestionReason[] = [
  SuggestionReason.Fits, SuggestionReason.RecordUnreadable, SuggestionReason.AlreadyEntered, SuggestionReason.SeveralLines, SuggestionReason.SeveralReceipts, SuggestionReason.NamesBill,
  SuggestionReason.CurrencyUnsure, SuggestionReason.DateNotRead, SuggestionReason.DateFar, SuggestionReason.AmountNotRead, SuggestionReason.AmountDiffers, SuggestionReason.Undone,
  SuggestionReason.BilledToSomeoneElse, SuggestionReason.PaidWithAnotherCard,
];

export interface MatchInput {
  waiting: InboxReceipt[];
  lines: OpenLine[];
  records: CostRecord[];
  broken: string[];
  company: CompanyFacts;
}

export interface SureMatch {
  receipt: InboxReceipt;
  line: OpenLine;
  record: RecordRef | null;
}

interface RankedLine extends LineSuggestion {
  order: number[];
}

function isNear({ values }: InboxReceipt, { purchasedOn }: OpenLine): boolean {
  return areNear(values.date, purchasedOn);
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

function fits(receipt: InboxReceipt, line: OpenLine, company: CompanyFacts): boolean {
  return isSameAmount(receipt, line) && isNear(receipt, line) && isKnownCurrency(receipt, line) && companyDoubt(receipt, line, company) === null;
}

function linesThatFit(receipt: InboxReceipt, lines: OpenLine[], company: CompanyFacts): OpenLine[] {
  return lines.filter((line) => fits(receipt, line, company));
}

function isSamePayment(receipt: InboxReceipt, other: InboxReceipt): boolean {
  const mailId = receipt.source.mail?.messageId;
  return mailId !== undefined && other.source.mail?.messageId === mailId
    && other.values.amountCents === receipt.values.amountCents && other.values.supplier === receipt.values.supplier;
}

function hasRival(receipt: InboxReceipt, line: OpenLine, { waiting, company }: MatchInput): boolean {
  return waiting.some((other) => other.id !== receipt.id && !isSamePayment(receipt, other) && fits(other, line, company));
}

function hasEarlierTwin(receipt: InboxReceipt, line: OpenLine, { waiting, company }: MatchInput): boolean {
  const before = waiting.slice(0, waiting.findIndex(({ id }) => id === receipt.id));
  return before.some((other) => isSamePayment(receipt, other) && fits(other, line, company));
}

function namesShop({ values }: InboxReceipt, { line }: OpenLine): boolean {
  return hasPhrase(line.description, words(values.supplier ?? '')[0] ?? '');
}

function costsOf(receipt: InboxReceipt, { lines, records, company }: MatchInput): ExistingCost[] {
  return existingCosts(receipt, linesThatFit(receipt, lines, company), records);
}

function namesAnotherBill({ line }: OpenLine, [cost]: ExistingCost[]): boolean {
  return line.billNumber !== null && !(cost?.kind === ProofKind.Bill && cost.number === line.billNumber);
}

function likelyMatches(input: MatchInput): SureMatch[] {
  return input.waiting.flatMap((receipt) => {
    const [line, second] = linesThatFit(receipt, input.lines, input.company);
    if (line === undefined || second !== undefined || wasUndone(receipt, line) || hasRival(receipt, line, input) || hasEarlierTwin(receipt, line, input)) {
      return [];
    }
    const existing = costsOf(receipt, input);
    const choice = safeChoice(existing, line);
    return choice === null || namesAnotherBill(line, existing) ? [] : [{ receipt, line, record: choice.record }];
  });
}

function sharesRecord({ record }: SureMatch, matches: SureMatch[]): boolean {
  return record !== null && matches.filter((other) => other.record !== null && recordKey(other.record) === recordKey(record)).length > 1;
}

/** The pairs where one line fits, nothing rivals it, the owner never undid it, no other line has or would take the cost and the sender is verified. */
export function sureMatches(input: MatchInput): SureMatch[] {
  return likelyMatches(input).filter((match, _, matches) => !sharesRecord(match, matches) && isSenderVerified(match.receipt));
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

function doubtOf(receipt: InboxReceipt, line: OpenLine, company: CompanyFacts): SuggestionReason | null {
  if (receipt.values.amountCents === null) {
    return SuggestionReason.AmountNotRead;
  }
  return isSameAmount(receipt, line) ? doubtOfSameAmount(receipt, line) ?? companyDoubt(receipt, line, company) : SuggestionReason.AmountDiffers;
}

function reasonOfFit(receipt: InboxReceipt, line: OpenLine, input: MatchInput, existing: ExistingCost[]): SuggestionReason {
  if (safeChoice(existing, line) === null) {
    return SuggestionReason.AlreadyEntered;
  }
  if (linesThatFit(receipt, input.lines, input.company).length > 1) {
    return SuggestionReason.SeveralLines;
  }
  if (hasRival(receipt, line, input)) {
    return SuggestionReason.SeveralReceipts;
  }
  if (namesAnotherBill(line, existing)) {
    return SuggestionReason.NamesBill;
  }
  return input.broken.length > 0 ? SuggestionReason.RecordUnreadable : SuggestionReason.Fits;
}

function worthShowing(receipt: InboxReceipt, lines: OpenLine[]): OpenLine[] {
  const sameAmount = lines.filter((line) => isSameAmount(receipt, line));
  const near = lines.filter((line) => isNear(receipt, line) && !isSameAmount(receipt, line));
  return [...sameAmount, ...near.filter((line) => sameAmount.length === 0 || namesShop(receipt, line))];
}

function centsApart({ values }: InboxReceipt, { line }: OpenLine): number {
  return values.amountCents === null ? 0 : Math.abs(values.amountCents + line.amountCents);
}

function byOrder(a: RankedLine, b: RankedLine): number {
  const at = a.order.findIndex((value, index) => value !== b.order[index]);
  return at < 0 ? b.line.date.localeCompare(a.line.date) : (a.order[at] ?? 0) - (b.order[at] ?? 0);
}

/** The best open lines for each waiting receipt with the reason none was linked, and the cost when already entered. */
export function suggestLines(input: MatchInput): ReceiptSuggestions[] {
  const likely = likelyMatches(input);
  const sharing = new Set(likely.filter((match) => sharesRecord(match, likely)).map(({ receipt }) => receipt.id));
  return input.waiting.map((receipt) => {
    const existing = costsOf(receipt, input);
    const ranked = worthShowing(receipt, input.lines).map((line): RankedLine => {
      const reason = doubtOf(receipt, line, input.company) ?? (sharing.has(receipt.id) ? SuggestionReason.AlreadyEntered : reasonOfFit(receipt, line, input, existing));
      const order = [BEST_FIRST.indexOf(reason), centsApart(receipt, line), namesShop(receipt, line) ? 0 : 1, daysBetween(receipt.values.date, line.purchasedOn)];
      return { line: line.line, reason, order };
    });
    ranked.sort(byOrder);
    return { receiptId: receipt.id, existing, lines: ranked.slice(0, MOST_SUGGESTIONS).map(({ line, reason }) => ({ line, reason })) };
  });
}
