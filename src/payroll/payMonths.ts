import { CENTS_PER_UNIT } from '../bank/cents';
import { isMonth } from '../expenses/recurringPeriods';
import { addMonthsToPeriod, monthsBetween } from '../recurring/recurringPeriod';
import { latestTaxRules } from '../tax/taxRules';
import type { TaxRules } from '../tax/taxRuleTypes';
import { InvoiceError } from '../types';
import { lastPlannedMonth, payPlanErrors } from './payPlan';
import type { PayPlan } from './payPlan';
import { employeeShares, employerShareCents, grossFromCostCents } from './payrollShares';

const YEAR_LENGTH = 4;
const DOUBLE = 2;

export interface PayMonth {
  readonly period: string;
  readonly grossCents: number;
  readonly employeeInsuranceCents: number;
  readonly employeeGesyCents: number;
  readonly netCents: number;
  readonly employerCents: number;
  readonly costCents: number;
  readonly budgetLeftCents: number | null;
  readonly double: boolean;
  readonly last: boolean;
  readonly rulesYear: number;
}

export interface PayMonthsOptions {
  readonly through?: string;
  readonly ruleSets?: readonly TaxRules[];
}

interface MonthGross {
  readonly grossCents: number;
  readonly last: boolean;
}

function rulesOf(period: string, ruleSets: readonly TaxRules[] | undefined): TaxRules {
  const year = Number(period.slice(0, YEAR_LENGTH));
  const rules = latestTaxRules(year, ruleSets);
  if (rules === null) {
    throw new InvoiceError([{ path: 'firstMonth', message: `no tax rules for ${String(year)} or an earlier year` }]);
  }
  return rules;
}

function periodsOf(plan: PayPlan, through: string | undefined): string[] {
  if (through !== undefined && !isMonth(through)) {
    throw new InvoiceError([{ path: 'through', message: 'must be a month as YYYY-MM' }]);
  }
  const planned = lastPlannedMonth(plan) ?? through;
  if (planned === undefined) {
    throw new InvoiceError([{ path: 'lastMonth', message: 'is required to calculate a plan that stays open' }]);
  }
  const end = through !== undefined && through < planned ? through : planned;
  return Array.from({ length: Math.max(0, monthsBetween(plan.firstMonth, end) + 1) }, (_, index) => addMonthsToPeriod(plan.firstMonth, index));
}

function monthGross(plan: PayPlan, rules: TaxRules, fullCents: number, leftCents: number | null): MonthGross {
  if (leftCents === null) {
    return { grossCents: fullCents, last: false };
  }
  const costCents = fullCents + employerShareCents(rules, plan.holidayFundEnabled, fullCents);
  return leftCents - costCents < CENTS_PER_UNIT
    ? { grossCents: grossFromCostCents(rules, plan.holidayFundEnabled, leftCents), last: true }
    : { grossCents: fullCents, last: false };
}

function payMonth(plan: PayPlan, rules: TaxRules, period: string, gross: MonthGross): Omit<PayMonth, 'budgetLeftCents'> {
  const { grossCents } = gross;
  const { insuranceCents, gesyCents } = employeeShares(rules, grossCents);
  const employerCents = employerShareCents(rules, plan.holidayFundEnabled, grossCents);
  return {
    period, grossCents, employeeInsuranceCents: insuranceCents, employeeGesyCents: gesyCents,
    netCents: grossCents - insuranceCents - gesyCents, employerCents, costCents: grossCents + employerCents,
    double: grossCents > 0 && plan.doubleMonths.includes(period),
    last: gross.last || (grossCents > 0 && period === plan.lastMonth),
    rulesYear: rules.taxYear,
  };
}

/** Every month of one person's plan, in cents; throws InvoiceError when the plan is wrong. An open plan needs `through`. */
export function payMonths(plan: PayPlan, options: PayMonthsOptions = {}): PayMonth[] {
  const errors = payPlanErrors(plan);
  if (errors.length > 0) {
    throw new InvoiceError(errors);
  }
  const { pay, firstMonth, doubleMonths, holidayFundEnabled } = plan;
  const baseCents = 'budgetCents' in pay
    ? grossFromCostCents(rulesOf(firstMonth, options.ruleSets), holidayFundEnabled, pay.budgetCents, pay.months)
    : pay.grossCents;
  let leftCents = 'budgetCents' in pay ? pay.budgetCents : null;
  let budgetUsed = false;
  return periodsOf(plan, options.through).map((period) => {
    const rules = rulesOf(period, options.ruleSets);
    const fullCents = doubleMonths.includes(period) ? baseCents * DOUBLE : baseCents;
    const gross = budgetUsed ? { grossCents: 0, last: false } : monthGross(plan, rules, fullCents, leftCents);
    const month = payMonth(plan, rules, period, gross);
    leftCents = leftCents === null ? null : leftCents - month.costCents;
    budgetUsed = budgetUsed || gross.last;
    return { ...month, budgetLeftCents: leftCents };
  });
}
