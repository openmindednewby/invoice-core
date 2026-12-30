import { describe, expect, it } from 'vitest';

import { ACCOUNT, DIRECTOR, EMPLOYEE, netItem } from '../testing/payrollFixtures';
import { budgetUse } from './budgetUse';
import { payMonths } from './payMonths';
import type { PayPlan } from './payPlan';
import { salaryMonths } from './salaryMonths';
import type { SalaryMonth } from './salaryMonths';
import type { SalaryPayments } from './salaryPayments';

const LINE = { account: ACCOUNT, key: 'paid' };
const NO_PAYMENTS: SalaryPayments = { entries: [], months: [] };

function budgetOf(budgetCents: number, change: Partial<PayPlan> = {}): PayPlan {
  return { ...EMPLOYEE, doubleMonths: [], pay: { budgetCents, months: 12 }, ...change };
}

function monthsOf(plan: PayPlan, payments = NO_PAYMENTS, through?: string): SalaryMonth[] {
  return salaryMonths(plan, { payments, lines: [LINE], today: '2026-10-01', through });
}

describe('budgetUse', () => {
  it.each([
    ['1,000.00, 1 cent over', 100000, 1],
    ['1,001.00, nothing over', 100100, 0],
    ['1,079.00, 1 cent under', 107900, -1],
  ])('with a budget of %s after 12 months, is used up in the twelfth', (_case, budgetCents, leftAfterCents) => {
    const plan = budgetOf(budgetCents);
    const months = monthsOf(plan);

    const use = budgetUse(plan, months);

    expect(months.at(-1)?.budgetLeftCents).toBe(leftAfterCents);
    expect(use).toEqual({ spentCents: 0, leftCents: budgetCents, usedUp: true, runsOutIn: '2027-08' });
  });

  it('with a double month that uses the money a month early, runs out in the last month with pay', () => {
    const months = monthsOf(EMPLOYEE);

    const use = budgetUse(EMPLOYEE, months);

    expect(use?.runsOutIn).toBe('2027-07');
  });

  it('with a last month before the money is used, is not used up', () => {
    const plan = budgetOf(100000, { lastMonth: '2026-12' });

    const use = budgetUse(plan, monthsOf(plan));

    expect(use).toMatchObject({ usedUp: false, runsOutIn: null });
  });

  it.each([
    ['1.00', 100, false],
    ['0.99', 99, true],
  ])('with %s left after the last month, applies the limit of 1.00', (_case, budgetLeftCents, usedUp) => {
    const plan = budgetOf(100000);
    const months = monthsOf(plan).map((month) => ({ ...month, budgetLeftCents }));

    const use = budgetUse(plan, months);

    expect(use?.usedUp).toBe(usedUp);
  });

  it('with 50.00 more linked than a net, spends only the net', () => {
    const plan = budgetOf(100000);
    const [first] = payMonths(plan);
    const netCents = first?.netCents ?? 0;
    const payments = { entries: [{ ...LINE, items: [netItem(plan.id, '2026-09', netCents + 5000)] }], months: [] };

    const use = budgetUse(plan, monthsOf(plan, payments));

    expect(netCents).toBeGreaterThan(0);
    expect(use).toMatchObject({ spentCents: netCents, leftCents: 100000 - netCents });
  });

  it('with a typed gross, has no budget to use', () => {
    const use = budgetUse(DIRECTOR, monthsOf(DIRECTOR));

    expect(use).toBeNull();
  });
});
