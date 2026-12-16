import type { LedgerLine, LineRef } from './bankLine';
import { LineKind } from './LineKind';
import { payeeAsWritten, payeeKey, payeeOf } from './payeeText';

export interface Repayment {
  id: string;
  date: string;
  amountCents: number;
  line: LineRef | null;
  cancelledOn: string | null;
  /** The personal lines it repays; absent when it clears the oldest first. */
  covers?: LineRef[];
}

export interface PersonalLine extends LineRef {
  date: string;
  shop: string;
  amountCents: number;
}

export interface PersonalPurchase extends PersonalLine {
  leftCents: number;
}

export interface CoveredLine extends PersonalLine {
  coveredCents: number;
}

export interface RepaymentHistory extends Repayment {
  /** The lines its money went to; a line it names stays here with 0 once the repayment is cancelled. */
  covered: CoveredLine[];
}

export interface OwnerDebt {
  lines: LedgerLine[];
  repayments: Repayment[];
  personalCents: number;
  repaidCents: number;
  owedCents: number;
  /** Every personal purchase, oldest first, with what is left after refunds and repayments; adds up to owedCents, or to 0 when the owner paid too much. */
  purchases: PersonalPurchase[];
  /** The repayments, oldest first, each with the lines it covers. */
  history: RepaymentHistory[];
}

/** Whether two references name the same bank line. */
export function isSameLine(a: LineRef, b: LineRef): boolean {
  return a.account === b.account && a.key === b.key;
}

/** Whether a repayment that stands is this bank line. */
export function isOpenFor(line: LineRef): (repayment: Repayment) => boolean {
  return (repayment) => repayment.cancelledOn === null && repayment.line !== null && isSameLine(repayment.line, line);
}

interface Payment {
  source: Repayment | LedgerLine;
  line: LedgerLine;
  cents: number;
}

function isNamedBy({ covers = [] }: Repayment, line: LineRef): boolean {
  return covers.some((covered) => isSameLine(covered, line));
}

function shopKey(line: LedgerLine): string {
  return payeeKey(payeeOf(line));
}

/** What lowers each purchase: refunds first, at their own shop and then the oldest; then repayments, on the lines they name, then on the rest of named lines, then the oldest. */
function paymentsOf(purchases: LedgerLine[], refunds: LedgerLine[], repayments: Repayment[]): Payment[] {
  const left = new Map(purchases.map((line) => [line, -line.amountCents]));
  const money = new Map<Payment['source'], number>([...refunds, ...repayments].map((source) => [source, source.amountCents]));
  const payments: Payment[] = [];
  const pay = (source: Payment['source'], line: LedgerLine): void => {
    const cents = Math.min(money.get(source) ?? 0, left.get(line) ?? 0);
    if (cents > 0) {
      money.set(source, (money.get(source) ?? 0) - cents);
      left.set(line, (left.get(line) ?? 0) - cents);
      payments.push({ source, line, cents });
    }
  };
  refunds.forEach((refund) => purchases.filter((line) => shopKey(line) === shopKey(refund)).forEach((line) => pay(refund, line)));
  refunds.forEach((refund) => purchases.forEach((line) => pay(refund, line)));
  repayments.forEach((repayment) => purchases.filter((line) => isNamedBy(repayment, line)).forEach((line) => pay(repayment, line)));
  const isNamed = (line: LedgerLine): boolean => repayments.some((repayment) => isNamedBy(repayment, line));
  const namedFirst = [...purchases.filter(isNamed), ...purchases.filter((line) => !isNamed(line))];
  namedFirst.forEach((line) => repayments.forEach((repayment) => pay(repayment, line)));
  return payments;
}

function personalLine(line: LedgerLine): PersonalLine {
  return { account: line.account, key: line.key, date: line.date, shop: payeeAsWritten(line), amountCents: -line.amountCents };
}

function historyOf(repayment: Repayment, lines: readonly LedgerLine[], payments: Payment[]): RepaymentHistory {
  const paid = new Map(payments.filter(({ source }) => source === repayment).map(({ line, cents }) => [line, cents]));
  const covered = lines.filter((line) => paid.has(line) || isNamedBy(repayment, line)).sort((a, b) => a.date.localeCompare(b.date));
  return { ...repayment, covered: covered.map((line) => ({ ...personalLine(line), coveredCents: paid.get(line) ?? 0 })) };
}

/** The personal lines, oldest first, minus the open repayments; a line recorded as a repayment counts only as that. */
export function ownerDebtOf(lines: readonly LedgerLine[], repayments: readonly Repayment[]): OwnerDebt {
  const personal = lines.filter((line) => line.kind === LineKind.OwnerPersonal && !repayments.some(isOpenFor(line))).sort((a, b) => a.date.localeCompare(b.date));
  const personalCents = personal.reduce((total, line) => total - line.amountCents, 0);
  const recorded = [...repayments].sort((a, b) => a.date.localeCompare(b.date));
  const standing = recorded.filter(({ cancelledOn }) => cancelledOn === null);
  const repaidCents = standing.reduce((total, repayment) => total + repayment.amountCents, 0);
  const purchases = personal.filter(({ amountCents }) => amountCents < 0);
  const payments = paymentsOf(purchases, personal.filter(({ amountCents }) => amountCents > 0), standing);
  const paidOn = (line: LedgerLine): number => payments.filter((payment) => payment.line === line).reduce((total, { cents }) => total + cents, 0);
  return {
    lines: personal, repayments: recorded, personalCents, repaidCents, owedCents: personalCents - repaidCents,
    purchases: purchases.map((line) => ({ ...personalLine(line), leftCents: -line.amountCents - paidOn(line) })),
    history: recorded.map((repayment) => historyOf(repayment, lines, payments)),
  };
}
