import { CENTS_PER_UNIT } from '../bank/cents';
import { PayRole } from '../payroll/PayRole';
import { salariesCost } from './salariesCost';
import type { PersonSalary } from './salariesCost';
import { highestCost } from './sourcedValue';
import { InvoiceError } from '../types';
import { taxRulesFor } from './taxRules';
import type { TaxRules } from './taxRuleTypes';


export interface ReserveInput {
  readonly year: number;
  readonly incomeCents?: number;
  readonly expensesCents?: number;
  readonly vatChargedCents?: number;
  readonly vatReclaimableCents?: number;
  readonly plannedDividendsCents?: number;
  readonly plannedSalaryCents?: number;
  /** The salaries of the year, one per person; when it holds anyone, `plannedSalaryCents` is not used. */
  readonly salaries?: readonly PersonSalary[];
}

export interface TaxReserve {
  readonly taxYear: number;
  readonly taxableProfitCents: number;
  readonly corporateTaxCents: number;
  readonly vatOwedCents: number;
  readonly dividendCostCents: number;
  readonly salaryCostCents: number;
  readonly employerContributionsCents: number;
  readonly salaryWithheldCents: number;
  readonly reserveCents: number;
  readonly safeToSpendCents: number;
  readonly sourceIds: readonly string[];
}

const AMOUNT_FIELDS = ['incomeCents', 'expensesCents', 'vatChargedCents', 'vatReclaimableCents', 'plannedDividendsCents', 'plannedSalaryCents'] as const;

function isPartOutsideGross({ grossCents, holidayFundGrossCents }: PersonSalary): boolean {
  return holidayFundGrossCents !== undefined && (holidayFundGrossCents < 0 || holidayFundGrossCents > grossCents);
}

function assertAmounts(input: ReserveInput): void {
  const wrong: string[] = AMOUNT_FIELDS.filter((field) => (input[field] ?? 0) < 0);
  const wrongSalaries = (input.salaries ?? []).some(({ grossCents }) => grossCents < 0) ? ['salaries'] : [];
  const wrongParts = (input.salaries ?? []).some(isPartOutsideGross) ? [{ path: 'salaries', message: 'the part with the holiday fund must be from 0 to the gross' }] : [];
  const errors = [...[...wrong, ...wrongSalaries].map((path) => ({ path, message: 'must not be negative' })), ...wrongParts];
  if (errors.length > 0) {
    throw new InvoiceError(errors);
  }
}

function salariesOf({ salaries = [], plannedSalaryCents = 0 }: ReserveInput): readonly PersonSalary[] {
  return salaries.length > 0 ? salaries : [{ grossCents: plannedSalaryCents, role: PayRole.Director, holidayFundEnabled: true }];
}

interface DividendCost {
  readonly cents: number;
  readonly sourceIds: readonly string[];
}

function dividendCost(rules: TaxRules, dividendsCents: number, salaryCents: number): DividendCost {
  if (dividendsCents <= 0) {
    return { cents: 0, sourceIds: [] };
  }
  const { dividends, payroll } = rules;
  const gesyRoom = Math.max(0, payroll.gesyAnnualCapEur.value * CENTS_PER_UNIT - salaryCents);
  const gesyBase = dividends.gesyCapAppliesToDividends.value ? Math.min(dividendsCents, gesyRoom) : dividendsCents;
  return {
    cents: Math.round(dividendsCents * highestCost(dividends.defenceContributionRate)) + Math.round(gesyBase * highestCost(dividends.gesyRate)),
    sourceIds: [
      ...dividends.defenceContributionRate.sourceIds,
      ...dividends.gesyRate.sourceIds,
      ...dividends.gesyCapAppliesToDividends.sourceIds,
      ...payroll.gesyAnnualCapEur.sourceIds,
    ],
  };
}

/** The tax reserve and the amount safe to spend for a year; null when no rule set ships for that year; throws on a negative amount or a holiday fund part above its gross. */
export function taxReserve(input: ReserveInput): TaxReserve | null {
  assertAmounts(input);
  const rules = taxRulesFor(input.year);
  if (rules === null) {
    return null;
  }
  const { incomeCents = 0, expensesCents = 0, vatChargedCents = 0, vatReclaimableCents = 0 } = input;
  const { plannedDividendsCents = 0 } = input;
  const salary = salariesCost(rules, salariesOf(input));
  const dividend = dividendCost(rules, plannedDividendsCents, salary.dividendReceiverSalaryCents);
  const taxableProfitCents = Math.max(0, incomeCents - expensesCents - salary.grossCents - salary.employerCents);
  const corporateTaxCents = Math.round(taxableProfitCents * highestCost(rules.corporateIncomeTax.rate));
  const vatOwedCents = Math.max(0, vatChargedCents - vatReclaimableCents);
  const salaryCostCents = salary.employerCents + salary.withheldCents;
  const reserveCents = corporateTaxCents + vatOwedCents + dividend.cents + salaryCostCents;
  const cashCents = incomeCents - expensesCents + vatChargedCents - vatReclaimableCents;
  const paidOutCents = salary.grossCents - salary.withheldCents + plannedDividendsCents - dividend.cents;
  return {
    taxYear: rules.taxYear,
    taxableProfitCents,
    corporateTaxCents,
    vatOwedCents,
    dividendCostCents: dividend.cents,
    salaryCostCents,
    employerContributionsCents: salary.employerCents,
    salaryWithheldCents: salary.withheldCents,
    reserveCents,
    safeToSpendCents: cashCents - reserveCents - paidOutCents,
    sourceIds: [...new Set([...rules.corporateIncomeTax.rate.sourceIds, ...dividend.sourceIds, ...salary.sourceIds])],
  };
}
