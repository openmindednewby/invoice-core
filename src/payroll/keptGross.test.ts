import { describe, expect, it } from 'vitest';

import { createMemoryStorage } from '../memoryStorage';
import type { InvoiceStorage } from '../storage';
import { bankLine, DIRECTOR, DIRECTOR_NET_CENTS, EMPLOYEE, NET_CENTS, netItem, storeLines } from '../testing/payrollFixtures';
import { linkSalaryPayment } from './linkSalaryPayment';
import { payMonths } from './payMonths';
import type { PayMonth } from './payMonths';
import type { PayPlan } from './payPlan';
import { deletePayPlan, payPlanPath, readPayPlans, savePayPlan } from './payPlanStore';
import { readSalaryPayments, SALARY_PAYMENTS_PATH } from './salaryPaymentFile';

const RAISED: PayPlan = { ...EMPLOYEE, pay: { budgetCents: 2900000, months: 12 } };

async function folderWithPaidMonths(periods: readonly string[]): Promise<InvoiceStorage> {
  const storage = createMemoryStorage();
  await savePayPlan(storage, EMPLOYEE);
  await storeLines(storage, [bankLine('net', -NET_CENTS * Math.max(1, periods.length))]);
  if (periods.length > 0) {
    await linkSalaryPayment(storage, { account: 'SAMPLE-ACCOUNT', key: 'net', items: periods.map((period) => netItem(EMPLOYEE.id, period, NET_CENTS)) });
  }
  return storage;
}

async function monthsIn(storage: InvoiceStorage): Promise<PayMonth[]> {
  const [plan] = (await readPayPlans(storage)).plans;
  const { payments } = await readSalaryPayments(storage);
  return plan === undefined ? [] : payMonths(plan, { storedMonths: payments.months });
}

function amounts({ period, grossCents, netCents, employerCents, costCents }: PayMonth): unknown[] {
  return [period, grossCents, netCents, employerCents, costCents];
}

describe('savePayPlan with paid months', () => {
  it('with two months paid and 5,000.00 more budget, keeps the paid months and the gross and moves the last month', async () => {
    const storage = await folderWithPaidMonths(['2026-09', '2026-10']);
    const before = await monthsIn(storage);

    await savePayPlan(storage, RAISED);

    const after = await monthsIn(storage);
    expect(after.slice(0, 2).map(amounts)).toEqual(before.slice(0, 2).map(amounts));
    expect(after.filter((month) => !month.double).slice(0, 12).map((month) => month.grossCents)).toEqual(Array.from({ length: 12 }, () => 173310));
    expect(after.filter((month) => month.last).map((month) => [...amounts(month), month.budgetLeftCents])).toEqual([['2027-10', 86656, 76734, 13345, 100001, 0]]);
  });

  it('with no month paid and a changed budget, calculates the gross again', async () => {
    const storage = await folderWithPaidMonths([]);

    const saved = await savePayPlan(storage, RAISED);

    expect(saved.pay).toEqual({ budgetCents: 2900000, months: 12, keptGrossCents: 209417 });
  });

  it('with a month paid and more budget, accepts a double month after the old end', async () => {
    const storage = await folderWithPaidMonths(['2026-09']);

    const saved = await savePayPlan(storage, { ...EMPLOYEE, pay: { budgetCents: 4000000, months: 12 }, doubleMonths: ['2026-12', '2027-09'] });

    expect(saved).toMatchObject({ pay: { keptGrossCents: 173310 }, doubleMonths: ['2026-12', '2027-09'] });
  });

  it('with a typed gross changed to a budget after a month is paid, keeps the typed gross', async () => {
    const storage = createMemoryStorage();
    await savePayPlan(storage, { ...DIRECTOR, lastMonth: null });
    await storeLines(storage, [bankLine('net', -DIRECTOR_NET_CENTS)]);
    await linkSalaryPayment(storage, { account: 'SAMPLE-ACCOUNT', key: 'net', items: [netItem(DIRECTOR.id, '2026-09', DIRECTOR_NET_CENTS)] });

    const saved = await savePayPlan(storage, { ...DIRECTOR, lastMonth: null, pay: { budgetCents: 2400000, months: 12 } });

    expect(saved.pay).toEqual({ budgetCents: 2400000, months: 12, keptGrossCents: 200000 });
  });

  it('with a gross sent along and no month paid, ignores it and calculates', async () => {
    const storage = createMemoryStorage();

    const saved = await savePayPlan(storage, { ...EMPLOYEE, pay: { budgetCents: 2400000, months: 12, keptGrossCents: 1 } });

    expect(saved.pay).toEqual({ budgetCents: 2400000, months: 12, keptGrossCents: 173310 });
  });

  it.each([
    ['a first month after a paid month', { firstMonth: '2026-10' }, /firstMonth/],
    ['a last month before a paid month', { lastMonth: '2026-09', doubleMonths: [] }, /lastMonth/],
    ['a budget below what the paid months cost', { pay: { budgetCents: 300000, months: 12 } }, /pay\.budgetCents/],
  ])('with %s, refuses and keeps the saved plan', async (_case, change, message) => {
    const storage = await folderWithPaidMonths(['2026-09', '2026-10']);
    const before = await storage.readText(payPlanPath(EMPLOYEE.id));

    const act = savePayPlan(storage, { ...EMPLOYEE, ...change });

    await expect(act).rejects.toThrow(message);
    expect(await storage.readText(payPlanPath(EMPLOYEE.id))).toBe(before);
  });

  it('with a damaged payments file, refuses because the paid months are unknown', async () => {
    const storage = await folderWithPaidMonths([]);
    await storage.replace(SALARY_PAYMENTS_PATH, '{"entries": [');

    const act = savePayPlan(storage, RAISED);

    await expect(act).rejects.toThrow(/payroll\/payments\/payments\.json/);
  });
});

describe('payMonths with stored months', () => {
  it('with the paid month after an unpaid one, leaves its money out of what the unpaid month can use', () => {
    const plan: PayPlan = { ...EMPLOYEE, doubleMonths: [], pay: { budgetCents: 300000, months: 2, keptGrossCents: 173310 } };
    const [first] = payMonths({ ...DIRECTOR, id: EMPLOYEE.id, pay: { grossCents: 173310 } });
    const stored = first === undefined ? [] : [{ ...first, personId: EMPLOYEE.id, period: '2026-10' }];

    const months = payMonths(plan, { storedMonths: stored });

    expect(months.map((month) => [month.period, month.costCents, month.budgetLeftCents, month.last])).toEqual([['2026-09', 100000, 200000, false], ['2026-10', 200000, 0, true]]);
  });

  it('with the stored months of someone else, calculates every month', () => {
    const [other] = payMonths(DIRECTOR);
    const storedMonths = other === undefined ? [] : [{ ...other, personId: DIRECTOR.id }];

    const months = payMonths(EMPLOYEE, { storedMonths });

    expect(months).toEqual(payMonths(EMPLOYEE));
  });

  it('with a kept gross so small that the budget lasts over 50 years, refuses and names the budget', () => {
    const plan: PayPlan = { ...EMPLOYEE, pay: { budgetCents: 2400000, months: 12, keptGrossCents: 1 } };

    const act = (): unknown => payMonths(plan);

    expect(act).toThrow(/pay\.budgetCents/);
  });
});

describe('deletePayPlan', () => {
  it('with no linked payment, removes the person', async () => {
    const storage = await folderWithPaidMonths([]);

    await deletePayPlan(storage, EMPLOYEE.id);

    expect((await readPayPlans(storage)).plans).toEqual([]);
  });

  it('with a linked payment, refuses and keeps the person', async () => {
    const storage = await folderWithPaidMonths(['2026-09']);

    const act = deletePayPlan(storage, EMPLOYEE.id);

    await expect(act).rejects.toThrow(/id: .*linked payments/);
    expect((await readPayPlans(storage)).plans).toHaveLength(1);
  });
});
