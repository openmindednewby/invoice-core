import type { LedgerLine, LineRef } from './bankLine';
import { LineKind } from './LineKind';
import { payeeAsWritten } from './payeeText';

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
  /** Every personal purchase, oldest first, with what is left to repay. */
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
  repayment: Repayment;
  line: LedgerLine;
  cents: number;
}

function isNamedBy({ covers = [] }: Repayment, line: LineRef): boolean {
  return covers.some((covered) => isSameLine(covered, line));
}

/** Where the money of the repayments goes: first to the lines each one names, then to what is left on named lines, then to the oldest others. */
function paymentsOf(personal: LedgerLine[], repayments: Repayment[]): Payment[] {
  const left = new Map(personal.map((line) => [line, -line.amountCents]));
  const money = new Map(repayments.map((repayment) => [repayment, repayment.amountCents]));
  const payments: Payment[] = [];
  const pay = (repayment: Repayment, line: LedgerLine): void => {
    const cents = Math.min(money.get(repayment) ?? 0, left.get(line) ?? 0);
    if (cents > 0) {
      money.set(repayment, (money.get(repayment) ?? 0) - cents);
      left.set(line, (left.get(line) ?? 0) - cents);
      payments.push({ repayment, line, cents });
    }
  };
  repayments.forEach((repayment) => personal.filter((line) => isNamedBy(repayment, line)).forEach((line) => pay(repayment, line)));
  const isNamed = (line: LedgerLine): boolean => repayments.some((repayment) => isNamedBy(repayment, line));
  const namedFirst = [...personal.filter(isNamed), ...personal.filter((line) => !isNamed(line))];
  namedFirst.forEach((line) => repayments.forEach((repayment) => pay(repayment, line)));
  return payments;
}

function personalLine(line: LedgerLine): PersonalLine {
  return { account: line.account, key: line.key, date: line.date, shop: payeeAsWritten(line), amountCents: -line.amountCents };
}

function historyOf(repayment: Repayment, lines: readonly LedgerLine[], payments: Payment[]): RepaymentHistory {
  const paid = new Map(payments.filter((payment) => payment.repayment === repayment).map(({ line, cents }) => [line, cents]));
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
  const payments = paymentsOf(personal, standing);
  const paidOn = (line: LedgerLine): number => payments.filter((payment) => payment.line === line).reduce((total, { cents }) => total + cents, 0);
  return {
    lines: personal, repayments: recorded, personalCents, repaidCents, owedCents: personalCents - repaidCents,
    purchases: personal.map((line) => ({ ...personalLine(line), leftCents: -line.amountCents - paidOn(line) })),
    history: recorded.map((repayment) => historyOf(repayment, lines, payments)),
  };
}
