import { CENTS_PER_UNIT } from '../bank/cents';
import type { TaxRules } from '../tax/taxRuleTypes';
import type { FieldError } from '../types';
import { fullGrossCents } from './payMonths';
import type { StoredPayMonth } from './payMonths';
import type { PayPlan } from './payPlan';

/** The plan with the gross its budget pays: the saved gross once a month is paid, calculated from the budget before that. */
export function withKeptGross(plan: PayPlan, saved: PayPlan | null, isPaid: boolean, ruleSets?: readonly TaxRules[]): PayPlan {
  if (!('budgetCents' in plan.pay)) {
    return plan;
  }
  const { budgetCents, months } = plan.pay;
  const unpaid: PayPlan = { ...plan, pay: { budgetCents, months } };
  const keptGrossCents = fullGrossCents(isPaid && saved !== null ? saved : unpaid, ruleSets);
  return { ...plan, pay: { budgetCents, months, keptGrossCents } };
}

/** What a changed plan breaks for the months already paid, one entry per field. */
export function paidMonthErrors({ firstMonth, lastMonth, pay }: PayPlan, paidMonths: readonly StoredPayMonth[]): FieldError[] {
  const periods = paidMonths.map((month) => month.period).sort((a, b) => a.localeCompare(b));
  const [first] = periods;
  const last = periods[periods.length - 1];
  if (first === undefined || last === undefined) {
    return [];
  }
  const paidCents = paidMonths.reduce((sum, month) => sum + month.costCents, 0);
  return [
    ...(firstMonth > first ? [{ path: 'firstMonth', message: `must not be after the paid month ${first}` }] : []),
    ...(lastMonth !== null && lastMonth < last ? [{ path: 'lastMonth', message: `must not be before the paid month ${last}` }] : []),
    ...('budgetCents' in pay && paidCents - pay.budgetCents >= CENTS_PER_UNIT
      ? [{ path: 'pay.budgetCents', message: 'is less than the cost of the paid months' }]
      : []),
  ];
}
