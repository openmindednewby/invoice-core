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

export interface SalaryYearTotalsDue extends SalaryYearTotals {
  readonly dueCents: number;
}

export interface SalaryPartAmounts {
  readonly amountCents: number;
  readonly paidCents: number;
  readonly openCents: number;
  readonly overCents: number;
}

export interface SalaryMonthAmounts {
  readonly net: SalaryPartAmounts;
  readonly contributions: SalaryPartAmounts;
  readonly paidCents: number;
  readonly openCents: number;
  readonly dueCents: number;
  readonly paidShare: number;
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

function partAmounts(month: SalaryMonth, part: SalaryPart): SalaryPartAmounts {
  const amountCents = partCents(month, part);
  const linkedCents = part === SalaryPart.Net ? month.netPaidCents : month.contributionsPaidCents;
  const paidCents = Math.min(linkedCents, amountCents);
  return { amountCents, paidCents, openCents: amountCents - paidCents, overCents: linkedCents - paidCents };
}

/** What is paid to the state for one month: the employee's and the employer's contributions. */
export function contributionsCents({ costCents, netCents }: Pick<PayMonth, 'costCents' | 'netCents'>): number {
  return costCents - netCents;
}

/** What one part of a month costs. */
export function partCents(month: Pick<PayMonth, 'costCents' | 'netCents'>, part: SalaryPart): number {
  return part === SalaryPart.Net ? month.netCents : contributionsCents(month);
}

/** What is paid and open of a month and its parts, what is due once it has ended, and the paid share from 0 to 1. */
export function salaryMonthAmounts(month: SalaryMonth, today: string): SalaryMonthAmounts {
  const net = partAmounts(month, SalaryPart.Net);
  const contributions = partAmounts(month, SalaryPart.Contributions);
  const paidCents = net.paidCents + contributions.paidCents;
  const openCents = net.openCents + contributions.openCents;
  const hasEnded = today.slice(0, PERIOD_LENGTH) > month.period;
  return { net, contributions, paidCents, openCents, dueCents: hasEnded ? openCents : 0, paidShare: month.costCents === 0 ? 0 : paidCents / month.costCents };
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

/** The cost, paid and unpaid of anyone's months in a year, null for every year; given today, also what is due. */
export function salaryYearTotals(months: readonly SalaryMonth[], year: number | null): SalaryYearTotals;
export function salaryYearTotals(months: readonly SalaryMonth[], year: number | null, today: string): SalaryYearTotalsDue;
export function salaryYearTotals(months: readonly SalaryMonth[], year: number | null, today?: string): SalaryYearTotals | SalaryYearTotalsDue {
  const inYear = months.filter((month) => year === null || month.period.startsWith(`${String(year)}-`));
  const amounts = inYear.map((month) => salaryMonthAmounts(month, today ?? ''));
  const totals = {
    costCents: inYear.reduce((sum, month) => sum + month.costCents, 0),
    paidCents: amounts.reduce((sum, month) => sum + month.paidCents, 0),
    unpaidCents: amounts.reduce((sum, month) => sum + month.openCents, 0),
  };
  return today === undefined ? totals : { ...totals, dueCents: amounts.reduce((sum, month) => sum + month.dueCents, 0) };
}
