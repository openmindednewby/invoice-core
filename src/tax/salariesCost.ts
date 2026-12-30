import { PayRole } from '../payroll/PayRole';
import { salaryCost } from './salaryCost';
import type { SalaryCost } from './salaryCost';
import type { TaxRules } from './taxRuleTypes';

/** One person's gross salary for the year. */
export interface PersonSalary {
  readonly grossCents: number;
  readonly role: PayRole;
  readonly holidayFundEnabled: boolean;
  /** The part of `grossCents` that has the holiday fund, from 0 to the gross; when given, `holidayFundEnabled` is not used. */
  readonly holidayFundGrossCents?: number;
}

export interface SalariesCost extends SalaryCost {
  readonly grossCents: number;
  /** The salary that uses up the yearly GESY cap of whoever receives the dividends. */
  readonly dividendReceiverSalaryCents: number;
}

/** The cost of every person's salary, each calculated alone; of several directors the lowest salary leaves the most GESY on dividends. */
export function salariesCost(rules: TaxRules, salaries: readonly PersonSalary[]): SalariesCost {
  const costs = salaries.map(({ grossCents, holidayFundEnabled, holidayFundGrossCents }) => salaryCost(rules, grossCents, holidayFundEnabled, holidayFundGrossCents));
  const directors = salaries.filter(({ role }) => role === PayRole.Director).map(({ grossCents }) => grossCents);
  return {
    grossCents: salaries.reduce((sum, { grossCents }) => sum + grossCents, 0),
    employerCents: costs.reduce((sum, { employerCents }) => sum + employerCents, 0),
    withheldCents: costs.reduce((sum, { withheldCents }) => sum + withheldCents, 0),
    sourceIds: costs.flatMap(({ sourceIds }) => sourceIds),
    dividendReceiverSalaryCents: directors.length === 0 ? 0 : Math.min(...directors),
  };
}
