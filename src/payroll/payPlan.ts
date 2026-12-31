import { CENTS_PER_UNIT } from '../bank/cents';
import { isMonth } from '../expenses/recurringPeriods';
import { addMonthsToPeriod } from '../recurring/recurringPeriod';
import type { FieldError } from '../types';
import { PayRole } from './PayRole';

/** One month that pays another gross than the plan. */
export interface OtherGross {
  readonly period: string;
  readonly grossCents: number;
}

/** The same gross pay every month, except in the months that name another gross. */
export interface GrossPay {
  readonly grossCents: number;
  readonly otherGross?: readonly OtherGross[];
}

/** A total employer cost to spend; the number of months sets the gross pay, the money sets the last month. */
export interface BudgetPay {
  readonly budgetCents: number;
  readonly months: number;
  /** The gross pay a month calculated when the plan was saved; set by `savePayPlan`. */
  readonly keptGrossCents?: number;
}

export interface PayPlan {
  readonly id: string;
  readonly name: string;
  readonly role: PayRole;
  readonly firstMonth: string;
  readonly lastMonth: string | null;
  readonly pay: GrossPay | BudgetPay;
  readonly doubleMonths: readonly string[];
  readonly holidayFundEnabled: boolean;
}

export type PayPlanFields = Readonly<Record<keyof PayPlan, unknown>>;

const SAFE_ID = /^[\w-]+$/;
const OTHER_GROSS_PATH = 'pay.otherGross';
const MAX_BUDGET_MONTHS = 600;
const ROLES: readonly unknown[] = [PayRole.Employee, PayRole.Director];
const OUTSIDE_PLAN = 'outside the months of the plan';
const REAL_MONTH = 'must be a month as YYYY-MM';
const WHOLE_CENTS = 'must be a whole number of cents above 0';

function isMonthText(value: unknown): value is string {
  return typeof value === 'string' && isMonth(value);
}

function isCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) > 0;
}

function errorIf(wrong: boolean, path: string, message: string): FieldError[] {
  return wrong ? [{ path, message }] : [];
}

function budgetErrors({ budgetCents, months, keptGrossCents }: Partial<Record<keyof BudgetPay, unknown>>): FieldError[] {
  const hasKeptGross = keptGrossCents !== undefined;
  if (!isCount(budgetCents) || !isCount(months) || (hasKeptGross && !isCount(keptGrossCents))) {
    return [
      ...errorIf(!isCount(budgetCents), 'pay.budgetCents', WHOLE_CENTS),
      ...errorIf(!isCount(months), 'pay.months', 'must be a whole number above 0'),
      ...errorIf(hasKeptGross && !isCount(keptGrossCents), 'pay.keptGrossCents', WHOLE_CENTS),
    ];
  }
  return [
    ...errorIf(budgetCents < leastBudgetCents(months), 'pay.budgetCents', 'is too small for one month: it leaves less than 1.00 a month'),
    ...errorIf(hasKeptGross && budgetCents > Number(keptGrossCents) * MAX_BUDGET_MONTHS, 'pay.budgetCents', 'pays the same gross for more than 50 years'),
  ];
}

function otherGrossErrors(otherGross: unknown): FieldError[] {
  if (otherGross === undefined) {
    return [];
  }
  if (!Array.isArray(otherGross)) {
    return [{ path: OTHER_GROSS_PATH, message: 'must be a list of months with a gross' }];
  }
  return otherGross.flatMap((entry: unknown, index) => {
    const { period, grossCents } = (entry ?? {}) as Partial<Record<keyof OtherGross, unknown>>;
    const path = `${OTHER_GROSS_PATH}.${String(index)}`;
    return [...errorIf(!isMonthText(period), `${path}.period`, REAL_MONTH), ...errorIf(!isCount(grossCents), `${path}.grossCents`, WHOLE_CENTS)];
  });
}

function payErrors(pay: unknown): FieldError[] {
  const fields = (typeof pay === 'object' && pay !== null ? pay : {}) as Partial<Record<keyof GrossPay | keyof BudgetPay, unknown>>;
  const hasGross = 'grossCents' in fields;
  if (hasGross === 'budgetCents' in fields) {
    return [{ path: 'pay', message: 'must have a gross a month or a budget, one of the two' }];
  }
  return hasGross
    ? [...errorIf(!isCount(fields.grossCents), 'pay.grossCents', WHOLE_CENTS), ...otherGrossErrors(fields.otherGross)]
    : [...budgetErrors(fields), ...errorIf(fields.otherGross !== undefined, OTHER_GROSS_PATH, 'is only for a gross a month')];
}

function monthErrors({ firstMonth, lastMonth }: PayPlanFields): FieldError[] {
  if (!isMonthText(firstMonth)) {
    return [{ path: 'firstMonth', message: REAL_MONTH }];
  }
  if (lastMonth === null) {
    return [];
  }
  return isMonthText(lastMonth)
    ? errorIf(lastMonth < firstMonth, 'lastMonth', `must not be before the first month ${firstMonth}`)
    : [{ path: 'lastMonth', message: REAL_MONTH }];
}

function monthsOutside(plan: PayPlan, months: readonly string[]): string[] {
  const end = lastPlannedMonth(plan);
  return months.filter((month) => month < plan.firstMonth || (end !== null && month > end));
}

function doubleMonthErrors(plan: PayPlan): FieldError[] {
  const outside = monthsOutside(plan, plan.doubleMonths);
  return errorIf(outside.length > 0, 'doubleMonths', `${OUTSIDE_PLAN}: ${outside.join(', ')}`);
}

function otherMonthErrors(plan: PayPlan): FieldError[] {
  const periods = otherGrossOf(plan).map(({ period }) => period);
  const outside = monthsOutside(plan, periods);
  return periods.flatMap((period, index) => {
    const path = `${OTHER_GROSS_PATH}.${String(index)}.period`;
    return [
      ...errorIf(outside.includes(period), path, `${OUTSIDE_PLAN}: ${period}`),
      ...errorIf(plan.doubleMonths.includes(period), path, `is also a double month: ${period}`),
      ...errorIf(periods.indexOf(period) !== index, path, `is there more than once: ${period}`),
    ];
  });
}

/** The months of a plan that pay another gross; none for a budget. */
export function otherGrossOf({ pay }: Pick<PayPlan, 'pay'>): readonly OtherGross[] {
  return 'budgetCents' in pay ? [] : pay.otherGross ?? [];
}

/** The last month known without calculating: the last month or, before a gross is kept, the end of the budget months; null when open. */
export function lastPlannedMonth(plan: Pick<PayPlan, 'firstMonth' | 'lastMonth' | 'pay'>): string | null {
  const budgetEnd = 'budgetCents' in plan.pay && plan.pay.keptGrossCents === undefined ? addMonthsToPeriod(plan.firstMonth, plan.pay.months - 1) : null;
  if (budgetEnd === null || plan.lastMonth === null) {
    return budgetEnd ?? plan.lastMonth;
  }
  return budgetEnd < plan.lastMonth ? budgetEnd : plan.lastMonth;
}

/** The smallest budget accepted for a number of months: 1.00 a month. */
export function leastBudgetCents(months: number): number {
  return months * CENTS_PER_UNIT;
}

/** Everything wrong with a person's pay plan, one entry per field; empty when it can be calculated and saved. */
export function payPlanErrors(plan: PayPlanFields): FieldError[] {
  const { id, name, role, doubleMonths, holidayFundEnabled } = plan;
  const errors = [
    ...errorIf(typeof id !== 'string' || !SAFE_ID.test(id), 'id', 'must hold only letters, digits, - and _'),
    ...errorIf(typeof name !== 'string' || name.trim() === '', 'name', 'is required'),
    ...errorIf(!ROLES.includes(role), 'role', 'must be employee or director'),
    ...monthErrors(plan),
    ...payErrors(plan.pay),
    ...errorIf(!Array.isArray(doubleMonths) || !doubleMonths.every(isMonthText), 'doubleMonths', 'must be a list of months as YYYY-MM'),
    ...errorIf(typeof holidayFundEnabled !== 'boolean', 'holidayFundEnabled', 'must be true or false'),
  ];
  return errors.length > 0 ? errors : [...doubleMonthErrors(plan as PayPlan), ...otherMonthErrors(plan as PayPlan)];
}
