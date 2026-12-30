import type { TaxRules } from '../tax/taxRuleTypes';
import { rulesOfYear } from './payMonths';
import type { PayMonth } from './payMonths';
import { employeeRates, employerRate, employerShareCents } from './payrollShares';
import type { EmployeeRates } from './payrollShares';

export interface PayMonthRates extends EmployeeRates {
  readonly employerRate: number;
  readonly holidayFundIncluded: boolean;
  readonly rulesYear: number;
}

/** The rates a month was calculated with, as fractions; a paid month keeps its own when the holiday fund changes later. */
export function payMonthRates(month: Pick<PayMonth, 'grossCents' | 'employerCents' | 'rulesYear'>, holidayFundEnabled: boolean, ruleSets?: readonly TaxRules[]): PayMonthRates {
  const rules = rulesOfYear(month.rulesYear, ruleSets);
  const isUsed = (withFund: boolean): boolean => employerShareCents(rules, withFund, month.grossCents) === month.employerCents;
  const holidayFundIncluded = !isUsed(holidayFundEnabled) && isUsed(!holidayFundEnabled) ? !holidayFundEnabled : holidayFundEnabled;
  return { ...employeeRates(rules), employerRate: employerRate(rules, holidayFundIncluded), holidayFundIncluded, rulesYear: rules.taxYear };
}
