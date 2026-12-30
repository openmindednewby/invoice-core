import { describe, expect, it } from 'vitest';

import { TAX_RULES_CY_2026 } from '../tax/taxRules';
import type { TaxRules } from '../tax/taxRuleTypes';
import { payMonths } from './payMonths';
import type { PayMonth } from './payMonths';
import type { PayPlan } from './payPlan';
import { PayRole } from './PayRole';

const EMPLOYEE: PayPlan = {
  id: 'employee-a', name: 'Employee A', role: PayRole.Employee, firstMonth: '2026-09', lastMonth: null,
  pay: { budgetCents: 2400000, months: 12 }, doubleMonths: ['2026-12'], holidayFundEnabled: false,
};
const DIRECTOR: PayPlan = {
  id: 'director', name: 'Director', role: PayRole.Director, firstMonth: '2026-11', lastMonth: '2026-12',
  pay: { grossCents: 200000 }, doubleMonths: [], holidayFundEnabled: false,
};
const FULL_MONTH_CENTS = [173310, 153466, 26690, 200000];

function amounts(month: PayMonth): (number | string | null)[] {
  return [month.period, month.grossCents, month.netCents, month.employerCents, month.costCents, month.budgetLeftCents];
}

function rulesOf(taxYear: number, socialInsurance: number): TaxRules {
  const { payroll } = TAX_RULES_CY_2026;
  const rate = { value: socialInsurance, verified: true, sourceIds: [] };
  const cap = payroll.employer.socialInsurance?.cap ?? payroll.employer.gesy?.cap;
  return { ...TAX_RULES_CY_2026, taxYear, payroll: { ...payroll, employer: { ...payroll.employer, ...(cap === undefined ? {} : { socialInsurance: { rate, cap } }) } } };
}

describe('payMonths', () => {
  it('with a 24,000.00 budget over 12 months and a double December, pays 11 months to the cent and the last takes what is left', () => {
    const plan = EMPLOYEE;

    const months = payMonths(plan);

    expect(months.map(amounts)).toEqual([
      ['2026-09', ...FULL_MONTH_CENTS, 2200000],
      ['2026-10', ...FULL_MONTH_CENTS, 2000000],
      ['2026-11', ...FULL_MONTH_CENTS, 1800000],
      ['2026-12', 346620, 306932, 53379, 399999, 1400001],
      ['2027-01', ...FULL_MONTH_CENTS, 1200001],
      ['2027-02', ...FULL_MONTH_CENTS, 1000001],
      ['2027-03', ...FULL_MONTH_CENTS, 800001],
      ['2027-04', ...FULL_MONTH_CENTS, 600001],
      ['2027-05', ...FULL_MONTH_CENTS, 400001],
      ['2027-06', ...FULL_MONTH_CENTS, 200001],
      ['2027-07', 173311, 153467, 26690, 200001, 0],
      ['2027-08', 0, 0, 0, 0, 0],
    ]);
  });

  it('with a double December and a budget used up in July, marks only those two months', () => {
    const plan = EMPLOYEE;

    const months = payMonths(plan);

    expect({
      double: months.filter((month) => month.double).map((month) => month.period),
      last: months.filter((month) => month.last).map((month) => month.period),
    }).toEqual({ double: ['2026-12'], last: ['2027-07'] });
  });

  it('with 1,733.10 gross, takes social insurance and GESY rounded one by one', () => {
    const plan = EMPLOYEE;

    const [first] = payMonths(plan);

    expect({ insurance: first?.employeeInsuranceCents, gesy: first?.employeeGesyCents }).toEqual({ insurance: 15251, gesy: 4593 });
  });

  it('with 2,000.00 typed for two months, costs 2,308.00 a month, 4,616.00 together and has no budget', () => {
    const plan = DIRECTOR;

    const months = payMonths(plan);

    expect(months.map(amounts)).toEqual([
      ['2026-11', 200000, 177100, 30800, 230800, null],
      ['2026-12', 200000, 177100, 30800, 230800, null],
    ]);
    expect(months.reduce((sum, month) => sum + month.costCents, 0)).toBe(461600);
  });

  it('with two people, gives each the months they have when calculated alone', () => {
    const alone = [payMonths(DIRECTOR), payMonths(EMPLOYEE)];

    const together = [EMPLOYEE, DIRECTOR].map((plan) => payMonths(plan)).reverse();

    expect(together).toEqual(alone);
  });

  it('with a budget too small for one month, refuses and names the budget', () => {
    const plan: PayPlan = { ...EMPLOYEE, pay: { budgetCents: 1199, months: 12 } };

    const act = (): unknown => payMonths(plan);

    expect(act).toThrow(/pay\.budgetCents: is too small for one month/);
  });

  it('with months in 2027, uses the 2026 rates and names 2026', () => {
    const plan = EMPLOYEE;

    const months = payMonths(plan);

    expect(months.map((month) => month.rulesYear)).toEqual(Array.from({ length: 12 }, () => 2026));
  });

  it('with a 2027 rule set, uses its rate from January 2027', () => {
    const plan: PayPlan = { ...DIRECTOR, lastMonth: '2027-01' };
    const ruleSets = [rulesOf(2027, 0.098), TAX_RULES_CY_2026];

    const months = payMonths(plan, { ruleSets });

    expect(months.map((month) => [month.rulesYear, month.employerCents])).toEqual([[2026, 30800], [2026, 30800], [2027, 32800]]);
  });

  it('with a first month before every rule set, refuses and names the year', () => {
    const plan: PayPlan = { ...DIRECTOR, firstMonth: '2025-12' };

    const act = (): unknown => payMonths(plan);

    expect(act).toThrow(/firstMonth: .*2025/);
  });

  it('with the holiday fund on, adds its 8% to the employer cost', () => {
    const plan: PayPlan = { ...DIRECTOR, holidayFundEnabled: true };

    const [first] = payMonths(plan);

    expect(first?.employerCents).toBe(46800);
  });

  it('with 10,000.00 gross, caps the insurable funds at 5,742.00 a month and leaves cohesion and GESY uncapped', () => {
    const plan: PayPlan = { ...DIRECTOR, pay: { grossCents: 1000000 } };

    const [first] = payMonths(plan);

    expect({ employer: first?.employerCents, insurance: first?.employeeInsuranceCents, gesy: first?.employeeGesyCents })
      .toEqual({ employer: 109291, insurance: 50530, gesy: 26500 });
  });

  it.each([
    ['84,000.00', 8400000, 609827],
    ['240,000.00', 24000000, 1849103],
  ])('with a budget of %s over 12 months, above the insurable cap, pays 12 months and uses the money up', (_case, budgetCents, grossCents) => {
    const plan: PayPlan = { ...EMPLOYEE, doubleMonths: [], pay: { budgetCents, months: 12 } };

    const months = payMonths(plan);

    expect(months.filter((month) => month.grossCents > 0)).toHaveLength(12);
    expect(months).toHaveLength(12);
    expect(months[0]?.grossCents).toBe(grossCents);
    expect(Math.abs(months[11]?.budgetLeftCents ?? Infinity)).toBeLessThan(100);
  });

  it('with an exact half cent of employer cost, rounds it up', () => {
    const plan: PayPlan = { ...DIRECTOR, pay: { grossCents: 100250 } };

    const [first] = payMonths(plan);

    expect(first?.employerCents).toBe(15439);
  });

  it('with an open typed plan, stops at the month asked for and marks no last month', () => {
    const plan: PayPlan = { ...DIRECTOR, lastMonth: null };

    const months = payMonths(plan, { through: '2027-01' });

    expect(months.map((month) => [month.period, month.last])).toEqual([['2026-11', false], ['2026-12', false], ['2027-01', false]]);
  });

  it('with an open typed plan and no month to stop at, refuses and names lastMonth', () => {
    const plan: PayPlan = { ...DIRECTOR, lastMonth: null };

    const act = (): unknown => payMonths(plan);

    expect(act).toThrow(/lastMonth/);
  });

  it('with a budget and an earlier last month, stops there and keeps the rest of the budget', () => {
    const plan: PayPlan = { ...EMPLOYEE, lastMonth: '2026-12' };

    const months = payMonths(plan);

    expect(months.map((month) => [month.period, month.budgetLeftCents, month.last])).toEqual([['2026-09', 2200000, false], ['2026-10', 2000000, false], ['2026-11', 1800000, false], ['2026-12', 1400001, true]]);
  });
});
