import { CENTS_PER_UNIT } from '../bank/cents';
import { PayCap } from '../tax/PayCap';
import { highestCost } from '../tax/sourcedValue';
import type { PayrollFund, TaxRules } from '../tax/taxRuleTypes';

const RATE_UNITS = 1_000_000;
const HOLIDAY_FUND = 'holidayFund';
const GESY = 'gesy';

export interface EmployeeShares {
  readonly insuranceCents: number;
  readonly gesyCents: number;
}

function rateUnits(fund: PayrollFund): number {
  return Math.round(highestCost(fund.rate) * RATE_UNITS);
}

function insurableCents(rules: TaxRules, fund: PayrollFund, grossCents: number): number {
  return fund.cap.value === PayCap.InsurableEarnings
    ? Math.min(grossCents, rules.payroll.maxInsurableEarningsPerMonthEur.value * CENTS_PER_UNIT)
    : grossCents;
}

function shareCents(rules: TaxRules, funds: readonly PayrollFund[], grossCents: number): number {
  return Math.round(funds.reduce((sum, fund) => sum + rateUnits(fund) * insurableCents(rules, fund, grossCents), 0) / RATE_UNITS);
}

function employerFunds(rules: TaxRules, holidayFundEnabled: boolean): PayrollFund[] {
  return Object.entries(rules.payroll.employer).filter(([key]) => holidayFundEnabled || key !== HOLIDAY_FUND).map(([, fund]) => fund);
}

/** What the employer adds to one month's gross pay: the summed rate, rounded once. */
export function employerShareCents(rules: TaxRules, holidayFundEnabled: boolean, grossCents: number): number {
  return shareCents(rules, employerFunds(rules, holidayFundEnabled), grossCents);
}

/** What is taken from one month's gross pay, each amount rounded on its own; no income tax. */
export function employeeShares(rules: TaxRules, grossCents: number): EmployeeShares {
  const funds = Object.entries(rules.payroll.employee);
  const shareOf = (gesy: boolean): number => shareCents(rules, funds.filter(([key]) => (key === GESY) === gesy).map(([, fund]) => fund), grossCents);
  return { insuranceCents: shareOf(false), gesyCents: shareOf(true) };
}

/** The gross pay a month whose cost, employer share included, spends an amount over a number of months. */
export function grossFromCostCents(rules: TaxRules, holidayFundEnabled: boolean, costCents: number, months = 1): number {
  const units = employerFunds(rules, holidayFundEnabled).reduce((sum, fund) => sum + rateUnits(fund), RATE_UNITS);
  return Math.round((costCents * RATE_UNITS) / (units * months));
}
