import { describe, expect, it } from 'vitest';

import { leastBudgetCents, payPlanErrors } from './payPlan';
import type { PayPlan } from './payPlan';
import { PayRole } from './PayRole';

const PLAN: PayPlan = {
  id: 'employee-a', name: 'Employee A', role: PayRole.Employee, firstMonth: '2026-09', lastMonth: null,
  pay: { budgetCents: 2400000, months: 12 }, doubleMonths: ['2026-12'], holidayFundEnabled: false,
};

function pathsOf(change: Partial<Record<keyof PayPlan, unknown>>): string[] {
  return payPlanErrors({ ...PLAN, ...change }).map((error) => error.path);
}

describe('payPlanErrors', () => {
  it('with a complete budget plan, finds nothing', () => {
    const plan = PLAN;

    const errors = payPlanErrors(plan);

    expect(errors).toEqual([]);
  });

  it.each([
    ['a blank name', { name: ' ' }, 'name'],
    ['an id with a path separator', { id: '../x' }, 'id'],
    ['an unknown role', { role: 'boss' }, 'role'],
    ['a month 13', { firstMonth: '2026-13' }, 'firstMonth'],
    ['a last month before the first', { lastMonth: '2026-08', doubleMonths: [] }, 'lastMonth'],
    ['zero gross', { pay: { grossCents: 0 } }, 'pay.grossCents'],
    ['gross with a fraction of a cent', { pay: { grossCents: 100.5 } }, 'pay.grossCents'],
    ['no pay', { pay: null }, 'pay'],
    ['both gross and budget', { pay: { grossCents: 100, budgetCents: 100000, months: 1 } }, 'pay'],
    ['a budget over zero months', { pay: { budgetCents: 100000, months: 0 } }, 'pay.months'],
    ['less than 1.00 of budget a month', { pay: { budgetCents: 1199, months: 12 } }, 'pay.budgetCents'],
    ['a double month before the first', { doubleMonths: ['2026-08'] }, 'doubleMonths'],
    ['a double month after the budget months', { doubleMonths: ['2027-09'] }, 'doubleMonths'],
    ['double months that are not a list', { doubleMonths: '2026-12' }, 'doubleMonths'],
    ['no holiday fund choice', { holidayFundEnabled: undefined }, 'holidayFundEnabled'],
  ])('with %s, names the field', (_case, change, path) => {
    const broken = change;

    const paths = pathsOf(broken);

    expect(paths).toEqual([path]);
  });

  it('with exactly 1.00 of budget a month, finds nothing', () => {
    const change = { pay: { budgetCents: 1200, months: 12 } };

    const paths = pathsOf(change);

    expect(paths).toEqual([]);
  });
});

describe('leastBudgetCents', () => {
  it('with 12 months, gives the smallest budget that payPlanErrors accepts', () => {
    const least = leastBudgetCents(12);

    expect(least).toBe(1200);
    expect(pathsOf({ pay: { budgetCents: least, months: 12 } })).not.toContain('pay.budgetCents');
    expect(pathsOf({ pay: { budgetCents: least - 1, months: 12 } })).toEqual(['pay.budgetCents']);
  });
});
