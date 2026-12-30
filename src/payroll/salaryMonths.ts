import type { LineRef } from '../bank/bankLine';
import { payMonths } from './payMonths';
import type { PayMonth, PayMonthsOptions } from './payMonths';
import type { PayPlan } from './payPlan';
import { SalaryPart } from './SalaryPart';
import { isSameLine, isSameMonth } from './salaryPayments';
import type { SalaryPayments } from './salaryPayments';
import { SalaryState } from './SalaryState';

const PERIOD_LENGTH = 7;

export interface SalaryMonth extends PayMonth {
  /** Null for a month without pay. */
  readonly state: SalaryState | null;
  readonly netPaidCents: number;
  readonly contributionsPaidCents: number;
  /** Linked bank lines that no longer exist, so they do not count. */
  readonly missingLines: readonly LineRef[];
}

export interface SalaryMonthsInput extends Omit<PayMonthsOptions, 'storedMonths'> {
  readonly payments: SalaryPayments;
  /** The bank lines of every account. */
  readonly lines: readonly LineRef[];
  /** Today as YYYY-MM-DD. */
  readonly today: string;
}

export interface SalaryYearTotals {
  readonly costCents: number;
  readonly paidCents: number;
  readonly unpaidCents: number;
}

type PaidAmounts = Pick<SalaryMonth, 'netPaidCents' | 'contributionsPaidCents'>;

function stateOf(month: PayMonth, paid: PaidAmounts, today: string): SalaryState | null {
  if (month.grossCents === 0) {
    return null;
  }
  if (paid.netPaidCents >= month.netCents && paid.contributionsPaidCents >= contributionsCents(month)) {
    return SalaryState.Paid;
  }
  if (paid.netPaidCents + paid.contributionsPaidCents > 0) {
    return SalaryState.PartPaid;
  }
  return today.slice(0, PERIOD_LENGTH) > month.period ? SalaryState.Due : SalaryState.Planned;
}

/** What is paid to the state for one month: the employee's and the employer's contributions. */
export function contributionsCents({ costCents, netCents }: Pick<PayMonth, 'costCents' | 'netCents'>): number {
  return costCents - netCents;
}

/** Every month of one person's plan with what is paid of it and its state. */
export function salaryMonths(plan: PayPlan, input: SalaryMonthsInput): SalaryMonth[] {
  const { payments, lines, today, ...options } = input;
  return payMonths(plan, { ...options, storedMonths: payments.months }).map((month) => {
    const owner = { personId: plan.id, period: month.period };
    const linked = payments.entries.filter(({ items }) => items.some((item) => isSameMonth(item, owner)));
    const isInBank = (entry: LineRef): boolean => lines.some((line) => isSameLine(line, entry));
    const items = linked.filter(isInBank).flatMap((entry) => entry.items.filter((item) => isSameMonth(item, owner)));
    const paidOf = (part: SalaryPart): number => items.filter((item) => item.part === part).reduce((sum, item) => sum + item.cents, 0);
    const paid = { netPaidCents: paidOf(SalaryPart.Net), contributionsPaidCents: paidOf(SalaryPart.Contributions) };
    const missingLines = linked.filter((entry) => !isInBank(entry)).map(({ account, key }) => ({ account, key }));
    return { ...month, ...paid, state: stateOf(month, paid, today), missingLines };
  });
}

/** The cost of one person in a year, split in paid and unpaid; an amount over what a month costs does not count. */
export function salaryYearTotals(months: readonly SalaryMonth[], year: number): SalaryYearTotals {
  const inYear = months.filter((month) => month.period.startsWith(`${String(year)}-`));
  const costCents = inYear.reduce((sum, month) => sum + month.costCents, 0);
  const paidCents = inYear.reduce(
    (sum, month) => sum + Math.min(month.netPaidCents, month.netCents) + Math.min(month.contributionsPaidCents, contributionsCents(month)),
    0,
  );
  return { costCents, paidCents, unpaidCents: costCents - paidCents };
}
