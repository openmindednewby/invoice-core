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

export interface EmployeeRates {
  readonly employeeInsuranceRate: number;
  readonly employeeGesyRate: number;
}

function rateUnits(fund: PayrollFund): number {
  return Math.round(highestCost(fund.rate) * RATE_UNITS);
}

function unitsOf(funds: readonly PayrollFund[]): number {
  return funds.reduce((sum, fund) => sum + rateUnits(fund), 0);
}

function isCapped(fund: PayrollFund): boolean {
  return fund.cap.value === PayCap.InsurableEarnings;
}

function insurableCents(rules: TaxRules, fund: PayrollFund, grossCents: number): number {
  return isCapped(fund)
    ? Math.min(grossCents, rules.payroll.maxInsurableEarningsPerMonthEur.value * CENTS_PER_UNIT)
    : grossCents;
}

function shareCents(rules: TaxRules, funds: readonly PayrollFund[], grossCents: number): number {
  return Math.round(funds.reduce((sum, fund) => sum + rateUnits(fund) * insurableCents(rules, fund, grossCents), 0) / RATE_UNITS);
}

function employerFunds(rules: TaxRules, holidayFundEnabled: boolean): PayrollFund[] {
  return Object.entries(rules.payroll.employer).filter(([key]) => holidayFundEnabled || key !== HOLIDAY_FUND).map(([, fund]) => fund);
}

function employeeFunds(rules: TaxRules, isGesy: boolean): PayrollFund[] {
  return Object.entries(rules.payroll.employee).filter(([key]) => (key === GESY) === isGesy).map(([, fund]) => fund);
}

/** What the employer adds to one month's gross pay: the summed rate, rounded once. */
export function employerShareCents(rules: TaxRules, holidayFundEnabled: boolean, grossCents: number): number {
  return shareCents(rules, employerFunds(rules, holidayFundEnabled), grossCents);
}

/** What is taken from one month's gross pay, each amount rounded on its own; no income tax. */
export function employeeShares(rules: TaxRules, grossCents: number): EmployeeShares {
  const shareOf = (isGesy: boolean): number => shareCents(rules, employeeFunds(rules, isGesy), grossCents);
  return { insuranceCents: shareOf(false), gesyCents: shareOf(true) };
}

/** The summed rate of the employer's funds, as a fraction. */
export function employerRate(rules: TaxRules, holidayFundEnabled: boolean): number {
  return unitsOf(employerFunds(rules, holidayFundEnabled)) / RATE_UNITS;
}

/** The rates taken from the gross pay, as fractions. */
export function employeeRates(rules: TaxRules): EmployeeRates {
  const rateOf = (isGesy: boolean): number => unitsOf(employeeFunds(rules, isGesy)) / RATE_UNITS;
  return { employeeInsuranceRate: rateOf(false), employeeGesyRate: rateOf(true) };
}

/** The gross pay a month whose cost, employer share and monthly cap included, spends an amount over a number of months. */
export function grossFromCostCents(rules: TaxRules, holidayFundEnabled: boolean, costCents: number, months = 1): number {
  const funds = employerFunds(rules, holidayFundEnabled);
  const capCents = rules.payroll.maxInsurableEarningsPerMonthEur.value * CENTS_PER_UNIT;
  const cappedUnits = unitsOf(funds.filter(isCapped));
  const units = RATE_UNITS + unitsOf(funds);
  const uncappedGross = (costCents * RATE_UNITS) / (units * months);
  return Math.round(uncappedGross <= capCents ? uncappedGross : (costCents * RATE_UNITS - cappedUnits * capCents * months) / ((units - cappedUnits) * months));
}
