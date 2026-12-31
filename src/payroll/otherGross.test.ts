import { describe, expect, it } from 'vitest';

import { createMemoryStorage } from '../memoryStorage';
import { ACCOUNT, bankLine, DIRECTOR, EMPLOYEE, netItem, storeLines } from '../testing/payrollFixtures';
import { linkSalaryPayment } from './linkSalaryPayment';
import { normalPayMonth, payMonths } from './payMonths';
import { payPlanErrors } from './payPlan';
import type { PayPlan } from './payPlan';
import { readPayPlans, savePayPlan } from './payPlanStore';
import { salaryMonths, salaryYearTotals } from './salaryMonths';
import { readSalaryPayments } from './salaryPaymentFile';

const OTHER_NOVEMBER = { period: '2026-11', grossCents: 50000 };
const PLAN: PayPlan = { ...DIRECTOR, pay: { grossCents: 200000, otherGross: [OTHER_NOVEMBER] } };

function withOther(otherGross: unknown, change: Partial<PayPlan> = {}): PayPlan {
  return { ...DIRECTOR, ...change, pay: { grossCents: 200000, otherGross } as PayPlan['pay'] };
}

describe('payMonths', () => {
  it('with another gross in November, pays November from it to the cent and the other months from the plan', () => {
    const plan = PLAN;

    const months = payMonths(plan);

    expect(months.map(({ period, grossCents, netCents, costCents }) => [period, grossCents, netCents, costCents])).toEqual([
      ['2026-09', 200000, 177100, 230800],
      ['2026-10', 200000, 177100, 230800],
      ['2026-11', 50000, 44275, 57700],
      ['2026-12', 200000, 177100, 230800],
    ]);
  });

  it('with another gross in November, marks only that month', () => {
    const plan = PLAN;

    const months = payMonths(plan);

    expect(months.filter(({ otherGross }) => otherGross === true).map(({ period }) => period)).toEqual(['2026-11']);
  });

  it('with a double December and another gross in November, keeps each month its own rule', () => {
    const plan: PayPlan = { ...PLAN, doubleMonths: ['2026-12'] };

    const months = payMonths(plan);

    expect(months.map(({ grossCents }) => grossCents)).toEqual([200000, 200000, 50000, 400000]);
  });
});

describe('normalPayMonth', () => {
  it('with another gross in the first month, gives the gross of the plan', () => {
    const plan = withOther([{ period: '2026-09', grossCents: 50000 }]);

    const month = normalPayMonth(plan);

    expect(month.grossCents).toBe(200000);
  });
});

describe('payPlanErrors', () => {
  it.each([
    ['one inside the plan', [OTHER_NOVEMBER], {}],
    ['an empty list', [], {}],
    ['the first and the last month', [{ period: '2026-09', grossCents: 1 }, { period: '2026-12', grossCents: 1 }], {}],
    ['a far month of an open plan', [{ period: '2030-01', grossCents: 1 }], { lastMonth: null }],
  ])('with another gross as %s, finds nothing', (_case, otherGross, change) => {
    const plan = withOther(otherGross, change);

    const errors = payPlanErrors(plan);

    expect(errors).toEqual([]);
  });

  it.each([
    ['a text for the list', 'x', {}, 'pay.otherGross', 'must be a list of months with a gross'],
    ['an empty entry', [null], {}, 'pay.otherGross.0.period', 'must be a month as YYYY-MM'],
    ['a month 13', [{ period: '2026-13', grossCents: 1 }], {}, 'pay.otherGross.0.period', 'must be a month as YYYY-MM'],
    ['a second amount of zero', [OTHER_NOVEMBER, { period: '2026-10', grossCents: 0 }], {}, 'pay.otherGross.1.grossCents', 'must be a whole number of cents above 0'],
    ['an amount below zero', [{ period: '2026-10', grossCents: -100 }], {}, 'pay.otherGross.0.grossCents', 'must be a whole number of cents above 0'],
    ['a month before the first', [{ period: '2026-08', grossCents: 1 }], {}, 'pay.otherGross.0.period', 'outside the months of the plan: 2026-08'],
    ['a month after the last', [{ period: '2027-01', grossCents: 1 }], {}, 'pay.otherGross.0.period', 'outside the months of the plan: 2027-01'],
    ['a double month', [OTHER_NOVEMBER], { doubleMonths: ['2026-11'] }, 'pay.otherGross.0.period', 'is also a double month: 2026-11'],
    ['the same month twice', [OTHER_NOVEMBER, OTHER_NOVEMBER], {}, 'pay.otherGross.1.period', 'is there more than once: 2026-11'],
  ])('with another gross as %s, names the entry and why', (_case, otherGross, change, path, message) => {
    const plan = withOther(otherGross, change);

    const errors = payPlanErrors(plan);

    expect(errors.find((error) => error.path === path)).toEqual({ path, message });
  });

  it('with a budget and another gross, refuses the other gross', () => {
    const plan = { ...EMPLOYEE, pay: { ...EMPLOYEE.pay, otherGross: [OTHER_NOVEMBER] } };

    const errors = payPlanErrors(plan);

    expect(errors).toEqual([{ path: 'pay.otherGross', message: 'is only for a gross a month' }]);
  });
});

describe('savePayPlan', () => {
  it('with another gross in one month, reads the same plan back', async () => {
    const storage = createMemoryStorage();

    await savePayPlan(storage, PLAN);

    expect(await readPayPlans(storage)).toEqual({ plans: [PLAN], broken: [] });
  });
});

describe('salaryYearTotals', () => {
  it('with another gross in November, sums its cost in the year', () => {
    const months = salaryMonths(PLAN, { payments: { entries: [], months: [] }, lines: [], today: '2026-09-01' });

    const totals = salaryYearTotals(months, 2026);

    expect(totals).toEqual({ costCents: 750100, paidCents: 0, unpaidCents: 750100 });
  });
});

describe('linkSalaryPayment', () => {
  it('with a paid month whose other gross is removed later, keeps the stored amounts and the mark', async () => {
    const storage = createMemoryStorage();
    await savePayPlan(storage, PLAN);
    await storeLines(storage, [bankLine('NET', -44275)]);
    await linkSalaryPayment(storage, { account: ACCOUNT, key: 'NET', items: [netItem(DIRECTOR.id, '2026-11', 44275)] });

    const changed = await savePayPlan(storage, DIRECTOR);

    const { payments, broken } = await readSalaryPayments(storage);
    const november = payMonths(changed, { storedMonths: payments.months }).find(({ period }) => period === '2026-11');
    expect(broken).toEqual([]);
    expect(november).toMatchObject({ grossCents: 50000, netCents: 44275, otherGross: true });
  });
});
