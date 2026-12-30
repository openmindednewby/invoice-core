import { describe, expect, it } from 'vitest';

import { toJson } from '../folder';
import { createMemoryStorage } from '../memoryStorage';
import { TAX_RULES_CY_2026 } from '../tax/taxRules';
import type { TaxRules } from '../tax/taxRuleTypes';
import { DIRECTOR, EMPLOYEE } from '../testing/payrollFixtures';
import { normalPayMonth, payMonths } from './payMonths';
import type { PayPlan } from './payPlan';
import { payPlanPath, readPayPlans } from './payPlanStore';
import { payMonthRates } from './payRates';

const RATES_2026 = { employeeInsuranceRate: 0.088, employeeGesyRate: 0.0265, employerRate: 0.154, holidayFundIncluded: false, rulesYear: 2026 };

function rulesOf2027(): TaxRules {
  const { payroll } = TAX_RULES_CY_2026;
  const raised = Object.fromEntries(Object.entries(payroll.employee).map(([key, fund]) => [key, key === 'gesy' ? { ...fund, rate: { value: 0.03, verified: true, sourceIds: [] } } : fund]));
  return { ...TAX_RULES_CY_2026, taxYear: 2027, payroll: { ...payroll, employee: raised } };
}

describe('normalPayMonth', () => {
  it('with a budget and a double first month, gives the gross and cost of a month that is neither double nor last', () => {
    const plan: PayPlan = { ...EMPLOYEE, doubleMonths: ['2026-09'] };

    const month = normalPayMonth(plan);

    expect(month).toMatchObject({ period: '2026-09', grossCents: 173310, costCents: 200000, double: false, last: false, budgetLeftCents: null });
  });

  it('with a typed gross that stays open, gives its cost', () => {
    const month = normalPayMonth({ ...DIRECTOR, lastMonth: null });

    expect(month).toMatchObject({ grossCents: 200000, costCents: 230800 });
  });

  it('with a budget file without a kept gross, gives the month its budget pays', async () => {
    const storage = createMemoryStorage();
    await storage.replace(payPlanPath(EMPLOYEE.id), toJson(EMPLOYEE));
    const { plans } = await readPayPlans(storage);

    const months = plans.map((plan) => normalPayMonth(plan));

    expect(months.map(({ grossCents, costCents }) => [grossCents, costCents])).toEqual([[173310, 200000]]);
  });

  it('with a later month, uses the rules of that month and the gross of the plan', () => {
    const month = normalPayMonth(EMPLOYEE, '2027-01', [TAX_RULES_CY_2026, rulesOf2027()]);

    expect(month).toMatchObject({ period: '2027-01', grossCents: 173310, employeeGesyCents: 5199, rulesYear: 2027 });
  });

  it.each([
    ['a wrong plan', { ...EMPLOYEE, pay: { budgetCents: 0, months: 12 } }, '2026-09', /pay\.budgetCents/],
    ['a wrong month', EMPLOYEE, 'September', /period/],
  ])('with %s, refuses and names the field', (_case, plan, period, message) => {
    const act = (): unknown => normalPayMonth(plan, period);

    expect(act).toThrow(message);
  });
});

describe('payMonthRates', () => {
  it('with a month of 2026, gives 8.8%, 2.65% and 15.4%', () => {
    const rates = payMonthRates(normalPayMonth(EMPLOYEE), false);

    expect(rates).toEqual(RATES_2026);
  });

  it('with the holiday fund, adds its 8% to the employer', () => {
    const rates = payMonthRates(normalPayMonth({ ...EMPLOYEE, holidayFundEnabled: true }), true);

    expect(rates).toEqual({ ...RATES_2026, employerRate: 0.234, holidayFundIncluded: true });
  });

  it('with a month paid before the holiday fund was turned on, gives the employer rate it was paid with and no fund', () => {
    const paid = normalPayMonth(EMPLOYEE);

    const rates = payMonthRates(paid, true);

    expect(rates).toMatchObject({ employerRate: 0.154, holidayFundIncluded: false });
  });

  it('with a month paid before the holiday fund was turned off, says that the fund is in it', () => {
    const paid = normalPayMonth({ ...EMPLOYEE, holidayFundEnabled: true });

    const rates = payMonthRates(paid, false);

    expect(rates).toMatchObject({ employerRate: 0.234, holidayFundIncluded: true });
  });

  it('with a 2027 month and no 2027 rules, gives the 2026 rates and names 2026', () => {
    const rates = payMonthRates(normalPayMonth(EMPLOYEE, '2027-01'), false);

    expect(rates).toEqual(RATES_2026);
  });

  it('with rules for 2027 too, gives each month the rates it was calculated with', () => {
    const ruleSets = [TAX_RULES_CY_2026, rulesOf2027()];
    const months = payMonths({ ...DIRECTOR, firstMonth: '2026-12', lastMonth: '2027-01' }, { ruleSets });

    const rates = months.map((month) => payMonthRates(month, false, ruleSets));

    expect(rates).toEqual([RATES_2026, { ...RATES_2026, employeeGesyRate: 0.03, rulesYear: 2027 }]);
  });
});
