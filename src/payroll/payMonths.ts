import { CENTS_PER_UNIT } from '../bank/cents';
import { isMonth } from '../expenses/recurringPeriods';
import { addMonthsToPeriod } from '../recurring/recurringPeriod';
import { latestTaxRules } from '../tax/taxRules';
import type { TaxRules } from '../tax/taxRuleTypes';
import { InvoiceError } from '../types';
import { otherGrossOf, payPlanErrors } from './payPlan';
import type { BudgetPay, PayPlan } from './payPlan';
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
  /** Set when the plan names another gross for this month. */
  readonly otherGross?: boolean;
  readonly last: boolean;
  readonly rulesYear: number;
}

/** The amounts of a month kept at its first payment; later changes of the plan do not touch them. */
export interface StoredPayMonth extends Omit<PayMonth, 'budgetLeftCents' | 'last'> {
  readonly personId: string;
}

export interface PayMonthsOptions {
  readonly through?: string;
  /** The stored months of anyone; only those of the plan's person are used. */
  readonly storedMonths?: readonly StoredPayMonth[];
  readonly ruleSets?: readonly TaxRules[];
}

interface MonthGross {
  readonly grossCents: number;
  readonly last: boolean;
}

type PaidAmounts = Omit<PayMonth, 'budgetLeftCents' | 'last'>;

const NO_PAY: MonthGross = { grossCents: 0, last: false };

function storedOf(plan: PayPlan, storedMonths: readonly StoredPayMonth[] = []): ReadonlyMap<string, PaidAmounts> {
  const own = storedMonths.filter((month) => month.personId === plan.id);
  return new Map(own.map(({ personId: _personId, ...month }) => [month.period, month]));
}

function rulesOf(period: string, ruleSets: readonly TaxRules[] | undefined): TaxRules {
  return rulesOfYear(Number(period.slice(0, YEAR_LENGTH)), ruleSets);
}

function assertPlan(plan: PayPlan): void {
  const errors = payPlanErrors(plan);
  if (errors.length > 0) {
    throw new InvoiceError(errors);
  }
}

function endOf({ lastMonth, pay }: PayPlan, through: string | undefined): string | null {
  if (through !== undefined && !isMonth(through)) {
    throw new InvoiceError([{ path: 'through', message: 'must be a month as YYYY-MM' }]);
  }
  if (lastMonth === null && through === undefined && !('budgetCents' in pay)) {
    throw new InvoiceError([{ path: 'lastMonth', message: 'is required to calculate a plan that stays open' }]);
  }
  return through !== undefined && (lastMonth === null || through < lastMonth) ? through : lastMonth;
}

function monthGross(plan: PayPlan, rules: TaxRules, fullCents: number, leftCents: number): MonthGross {
  if (leftCents < CENTS_PER_UNIT) {
    return { grossCents: 0, last: true };
  }
  const costCents = fullCents + employerShareCents(rules, plan.holidayFundEnabled, fullCents);
  return leftCents - costCents < CENTS_PER_UNIT
    ? { grossCents: grossFromCostCents(rules, plan.holidayFundEnabled, leftCents), last: true }
    : { grossCents: fullCents, last: false };
}

function payMonth(plan: PayPlan, rules: TaxRules, period: string, grossCents: number): PaidAmounts {
  const { insuranceCents, gesyCents } = employeeShares(rules, grossCents);
  const employerCents = employerShareCents(rules, plan.holidayFundEnabled, grossCents);
  return {
    period, grossCents, employeeInsuranceCents: insuranceCents, employeeGesyCents: gesyCents,
    netCents: grossCents - insuranceCents - gesyCents, employerCents, costCents: grossCents + employerCents,
    double: grossCents > 0 && plan.doubleMonths.includes(period),
    rulesYear: rules.taxYear,
  };
}

function withLastMarked(months: readonly Omit<PayMonth, 'last'>[], plan: PayPlan, budgetUsed: boolean): PayMonth[] {
  const paying = months.filter((month) => month.grossCents > 0);
  const final = paying[paying.length - 1];
  return months.map((month) => ({ ...month, last: month === final && (budgetUsed || month.period === plan.lastMonth) }));
}

function plannedMonth(plan: PayPlan, rules: TaxRules, period: string, fullCents: number): PaidAmounts {
  const other = otherGrossOf(plan).find((month) => month.period === period);
  if (other !== undefined) {
    return { ...payMonth(plan, rules, period, other.grossCents), otherGross: true };
  }
  return payMonth(plan, rules, period, plan.doubleMonths.includes(period) ? fullCents * DOUBLE : fullCents);
}

function grossMonths(plan: PayPlan, end: string, options: PayMonthsOptions): PayMonth[] {
  const fullCents = fullGrossCents(plan, options.ruleSets);
  const stored = storedOf(plan, options.storedMonths);
  const months: Omit<PayMonth, 'last'>[] = [];
  for (let period = plan.firstMonth; period <= end; period = addMonthsToPeriod(period, 1)) {
    const month = stored.get(period) ?? plannedMonth(plan, rulesOf(period, options.ruleSets), period, fullCents);
    months.push({ ...month, budgetLeftCents: null });
  }
  return withLastMarked(months, plan, false);
}

function budgetMonths(plan: PayPlan, pay: BudgetPay, end: string | null, options: PayMonthsOptions): PayMonth[] {
  const fullCents = fullGrossCents(plan, options.ruleSets);
  const stored = storedOf(plan, options.storedMonths);
  const lastStored = [...stored.keys()].reduce((latest, period) => (period > latest ? period : latest), '');
  const months: Omit<PayMonth, 'last'>[] = [];
  let leftCents = pay.budgetCents;
  let laterStoredCents = [...stored.values()].reduce((sum, month) => sum + month.costCents, 0);
  let budgetUsed = false;
  const isCovered = (period: string): boolean => months.length < pay.months || !budgetUsed || period <= lastStored;
  for (let period = plan.firstMonth; (end === null || period <= end) && isCovered(period); period = addMonthsToPeriod(period, 1)) {
    const kept = stored.get(period);
    const rules = rulesOf(period, options.ruleSets);
    const grossCents = plan.doubleMonths.includes(period) ? fullCents * DOUBLE : fullCents;
    const gross: MonthGross = budgetUsed ? NO_PAY : monthGross(plan, rules, grossCents, leftCents - laterStoredCents);
    const month = kept ?? payMonth(plan, rules, period, gross.grossCents);
    laterStoredCents -= kept?.costCents ?? 0;
    leftCents -= month.costCents;
    budgetUsed = budgetUsed || (kept === undefined && gross.last) || leftCents - laterStoredCents < CENTS_PER_UNIT;
    months.push({ ...month, budgetLeftCents: leftCents });
  }
  return withLastMarked(months, plan, budgetUsed);
}

/** The tax rules of a year or of the latest earlier one; throws InvoiceError when there are none. */
export function rulesOfYear(year: number, ruleSets?: readonly TaxRules[]): TaxRules {
  const rules = latestTaxRules(year, ruleSets);
  if (rules === null) {
    throw new InvoiceError([{ path: 'firstMonth', message: `no tax rules for ${String(year)} or an earlier year` }]);
  }
  return rules;
}

/** The gross of a normal month: typed, kept with the plan, or calculated from its budget and number of months. */
export function fullGrossCents({ pay, firstMonth, holidayFundEnabled }: PayPlan, ruleSets?: readonly TaxRules[]): number {
  if (!('budgetCents' in pay)) {
    return pay.grossCents;
  }
  return pay.keptGrossCents ?? grossFromCostCents(rulesOf(firstMonth, ruleSets), holidayFundEnabled, pay.budgetCents, pay.months);
}

/** A month of a plan that is neither double, nor the last, nor paid another gross; throws InvoiceError when the plan or the month is wrong. */
export function normalPayMonth(plan: PayPlan, period = plan.firstMonth, ruleSets?: readonly TaxRules[]): PayMonth {
  assertPlan(plan);
  if (!isMonth(period)) {
    throw new InvoiceError([{ path: 'period', message: 'must be a month as YYYY-MM' }]);
  }
  const month = payMonth({ ...plan, doubleMonths: [] }, rulesOf(period, ruleSets), period, fullGrossCents(plan, ruleSets));
  return { ...month, budgetLeftCents: null, last: false };
}

/** Every month of one person's plan, in cents; a budget runs until its money is used up. Throws InvoiceError when the plan is wrong. An open typed plan needs `through`. */
export function payMonths(plan: PayPlan, options: PayMonthsOptions = {}): PayMonth[] {
  assertPlan(plan);
  const end = endOf(plan, options.through);
  if ('budgetCents' in plan.pay) {
    return budgetMonths(plan, plan.pay, end, options);
  }
  return end === null ? [] : grossMonths(plan, end, options);
}
