import { describe, expect, it } from 'vitest';

import { createMemoryStorage } from '../memoryStorage';
import type { PayPlan } from './payPlan';
import { payPlanPath, readPayPlans, savePayPlan } from './payPlanStore';
import { PayRole } from './PayRole';

const EMPLOYEE: PayPlan = {
  id: 'employee-a', name: 'Employee A', role: PayRole.Employee, firstMonth: '2026-09', lastMonth: null,
  pay: { budgetCents: 2400000, months: 12 }, doubleMonths: ['2026-12'], holidayFundEnabled: false,
};
const DIRECTOR: PayPlan = {
  id: 'director', name: 'Director', role: PayRole.Director, firstMonth: '2026-08', lastMonth: '2026-12',
  pay: { grossCents: 200000 }, doubleMonths: [], holidayFundEnabled: true,
};
const DAMAGED = [
  ['cut off', '{"id": "employee-a", "na'],
  ['a list', '[]'],
  ['missing its fields', '{"id":"employee-a"}'],
  ['the plan of someone else', JSON.stringify(DIRECTOR)],
];

describe('savePayPlan', () => {
  it('with two plans, reads both back, the budget with its gross, earliest first month first', async () => {
    const storage = createMemoryStorage();

    await savePayPlan(storage, EMPLOYEE);
    await savePayPlan(storage, DIRECTOR);

    expect(await readPayPlans(storage)).toEqual({ plans: [DIRECTOR, { ...EMPLOYEE, pay: { ...EMPLOYEE.pay, keptGrossCents: 173310 } }], broken: [] });
  });

  it('with a changed plan, replaces the saved one', async () => {
    const storage = createMemoryStorage();
    const changed: PayPlan = { ...EMPLOYEE, pay: { grossCents: 180000 } };
    await savePayPlan(storage, EMPLOYEE);

    await savePayPlan(storage, changed);

    expect((await readPayPlans(storage)).plans).toEqual([changed]);
  });

  it('with an invalid plan, refuses and writes nothing', async () => {
    const storage = createMemoryStorage();

    const act = savePayPlan(storage, { ...EMPLOYEE, firstMonth: 'November' });

    await expect(act).rejects.toThrow(/firstMonth/);
    expect(await storage.readText(payPlanPath(EMPLOYEE.id))).toBeNull();
  });

  it.each(DAMAGED)('with a file that is %s in its place, refuses and leaves the file as it was', async (_case, text) => {
    const storage = createMemoryStorage();
    await storage.replace(payPlanPath(EMPLOYEE.id), text ?? '');

    const act = savePayPlan(storage, EMPLOYEE);

    await expect(act).rejects.toThrow(/payroll\/employee-a\.json/);
    expect(await storage.readText(payPlanPath(EMPLOYEE.id))).toBe(text);
  });
});

describe('readPayPlans', () => {
  it('with no payroll folder, returns no plans', async () => {
    const storage = createMemoryStorage();

    const list = await readPayPlans(storage);

    expect(list).toEqual({ plans: [], broken: [] });
  });

  it.each(DAMAGED)('with a file that is %s, reports its path and still returns the other plan', async (_case, text) => {
    const storage = createMemoryStorage();
    await savePayPlan(storage, DIRECTOR);
    await storage.replace(payPlanPath(EMPLOYEE.id), text ?? '');

    const list = await readPayPlans(storage);

    expect(list).toEqual({ plans: [DIRECTOR], broken: ['payroll/employee-a.json'] });
  });

  it('with a folder that cannot be read, fails instead of reporting a damaged file', async () => {
    const storage = createMemoryStorage();
    await savePayPlan(storage, DIRECTOR);
    const offline = { ...storage, readText: (): Promise<string | null> => Promise.reject(new Error('offline')) };

    const act = readPayPlans(offline);

    await expect(act).rejects.toThrow('offline');
  });
});
