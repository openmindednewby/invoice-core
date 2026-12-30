import { CENTS_PER_UNIT } from '../bank/cents';
import type { PayPlan } from './payPlan';
import { salaryYearTotals } from './salaryMonths';
import type { SalaryMonth } from './salaryMonths';

export interface BudgetUse {
  readonly spentCents: number;
  readonly leftCents: number;
  readonly usedUp: boolean;
  readonly runsOutIn: string | null;
}

/** What is paid of a budget and the month its plan uses it up, from all the person's months; null for a typed gross. */
export function budgetUse({ pay }: Pick<PayPlan, 'pay'>, months: readonly SalaryMonth[]): BudgetUse | null {
  if (!('budgetCents' in pay)) {
    return null;
  }
  const spentCents = salaryYearTotals(months, null).paidCents;
  const last = months.filter(({ grossCents }) => grossCents > 0).pop();
  const runsOutIn = last !== undefined && last.budgetLeftCents !== null && last.budgetLeftCents < CENTS_PER_UNIT ? last.period : null;
  return { spentCents, leftCents: pay.budgetCents - spentCents, usedUp: runsOutIn !== null, runsOutIn };
}
