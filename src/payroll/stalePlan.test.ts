import { describe, expect, it } from 'vitest';

import { hasFieldErrors } from '../fieldErrors';
import { createMemoryStorage } from '../memoryStorage';
import type { InvoiceStorage } from '../storage';
import { ACCOUNT, bankLine, EMPLOYEE, NET_CENTS, netItem, storeLines } from '../testing/payrollFixtures';
import { linkSalaryPayment, unlinkSalaryPayment } from './linkSalaryPayment';
import type { PayPlan } from './payPlan';
import { deletePayPlan, payPlanPath, readPayPlans, savePayPlan } from './payPlanStore';
import { readSalaryPayments } from './salaryPaymentFile';
import { STALE_PAY_PLAN_PATH } from './stalePlan';
import type { PayPlanRead } from './stalePlan';

const RENAMED: PayPlan = { ...EMPLOYEE, name: 'Employee A, renamed' };
const MINE: PayPlan = { ...EMPLOYEE, name: 'Employee A, my change' };
const NEW_PERSON: PayPlanRead = { plan: null, paidMonths: [] };
const LINE = { account: ACCOUNT, key: 'net' };

async function folder(): Promise<InvoiceStorage> {
  const storage = createMemoryStorage();
  await savePayPlan(storage, EMPLOYEE);
  await storeLines(storage, [bankLine(LINE.key, -NET_CENTS)]);
  return storage;
}

async function readOf(storage: InvoiceStorage): Promise<PayPlanRead> {
  const [plan] = (await readPayPlans(storage)).plans;
  return { plan: plan ?? null, paidMonths: (await readSalaryPayments(storage)).payments.months };
}

function reversed<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).reverse()) as T;
}

async function pay(storage: InvoiceStorage): Promise<void> {
  await linkSalaryPayment(storage, { ...LINE, items: [netItem(EMPLOYEE.id, '2026-09', NET_CENTS)] });
}

async function refusedPaths(act: Promise<unknown>): Promise<string[]> {
  const error: unknown = await act.then(() => null, (reason: unknown) => reason);
  return hasFieldErrors(error) ? error.errors.map(({ path }) => path) : [];
}

const CHANGES: [string, (storage: InvoiceStorage) => Promise<unknown>][] = [
  ['the plan changed', (storage) => savePayPlan(storage, RENAMED)],
  ['the person deleted', (storage) => deletePayPlan(storage, EMPLOYEE.id)],
  ['a month paid', pay],
];

describe('savePayPlan with what the caller read', () => {
  it.each(CHANGES)('with %s meanwhile, refuses by name and writes nothing', async (_case, change) => {
    const storage = await folder();
    const read = await readOf(storage);
    await change(storage);
    const before = await storage.readText(payPlanPath(EMPLOYEE.id));

    const paths = await refusedPaths(savePayPlan(storage, MINE, undefined, read));

    expect(paths).toEqual([STALE_PAY_PLAN_PATH]);
    expect(await storage.readText(payPlanPath(EMPLOYEE.id))).toBe(before);
  });

  it('with the payment of a month removed meanwhile, refuses by name', async () => {
    const storage = await folder();
    await pay(storage);
    const read = await readOf(storage);
    await unlinkSalaryPayment(storage, LINE);

    const paths = await refusedPaths(savePayPlan(storage, MINE, undefined, read));

    expect(paths).toEqual([STALE_PAY_PLAN_PATH]);
  });

  it('with two saves started together from the same read, keeps the first and refuses the second', async () => {
    const storage = await folder();
    const read = await readOf(storage);

    const results = await Promise.allSettled([savePayPlan(storage, RENAMED, undefined, read), savePayPlan(storage, MINE, undefined, read)]);

    expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'rejected']);
    expect((await readOf(storage)).plan?.name).toBe(RENAMED.name);
  });

  it('with nothing changed, saves, and saves again from the plan it returned', async () => {
    const storage = await folder();
    await pay(storage);
    const read = await readOf(storage);

    const saved = await savePayPlan(storage, RENAMED, undefined, read);
    await savePayPlan(storage, MINE, undefined, { ...read, plan: saved });

    expect((await readOf(storage)).plan?.name).toBe(MINE.name);
  });

  it('with the plan, its pay and a paid month read with their fields in another order, saves', async () => {
    const storage = await folder();
    await pay(storage);
    const { plan, paidMonths } = await readOf(storage);
    const read = { plan: reversed({ ...(plan ?? EMPLOYEE), pay: reversed(plan?.pay ?? EMPLOYEE.pay) }), paidMonths: paidMonths.map(reversed) };

    const saved = await savePayPlan(storage, MINE, undefined, read);

    expect(paidMonths).toHaveLength(1);
    expect(saved.name).toBe(MINE.name);
  });

  it('with a month of someone else paid meanwhile, saves', async () => {
    const storage = await folder();
    const read = await readOf(storage);
    await savePayPlan(storage, { ...EMPLOYEE, id: 'employee-b', firstMonth: '2026-10' });
    await linkSalaryPayment(storage, { ...LINE, items: [netItem('employee-b', '2026-10', NET_CENTS)] });

    const saved = await savePayPlan(storage, MINE, undefined, read);

    expect(saved.name).toBe(MINE.name);
  });

  it('with a new person, saves', async () => {
    const storage = createMemoryStorage();

    await savePayPlan(storage, EMPLOYEE, undefined, NEW_PERSON);

    expect((await readOf(storage)).plan?.name).toBe(EMPLOYEE.name);
  });

  it('with a new person whose id has a file already, refuses by name and keeps the file', async () => {
    const storage = await folder();

    const paths = await refusedPaths(savePayPlan(storage, MINE, undefined, NEW_PERSON));

    expect(paths).toEqual([STALE_PAY_PLAN_PATH]);
    expect((await readOf(storage)).plan?.name).toBe(EMPLOYEE.name);
  });
});

describe('deletePayPlan with what the caller read', () => {
  it.each(CHANGES)('with %s meanwhile, refuses by name and removes nothing', async (_case, change) => {
    const storage = await folder();
    const read = await readOf(storage);
    await change(storage);
    const before = await storage.readText(payPlanPath(EMPLOYEE.id));

    const paths = await refusedPaths(deletePayPlan(storage, EMPLOYEE.id, read));

    expect(paths).toEqual([STALE_PAY_PLAN_PATH]);
    expect(await storage.readText(payPlanPath(EMPLOYEE.id))).toBe(before);
  });

  it('with a save started just before from the same read, refuses by name and keeps the person', async () => {
    const storage = await folder();
    const read = await readOf(storage);

    const save = savePayPlan(storage, RENAMED, undefined, read);
    const paths = await refusedPaths(deletePayPlan(storage, EMPLOYEE.id, read));
    await save;

    expect(paths).toEqual([STALE_PAY_PLAN_PATH]);
    expect((await readOf(storage)).plan?.name).toBe(RENAMED.name);
  });

  it('with nothing changed, removes the person', async () => {
    const storage = await folder();
    const read = await readOf(storage);

    await deletePayPlan(storage, EMPLOYEE.id, read);

    expect(await storage.readText(payPlanPath(EMPLOYEE.id))).toBeNull();
  });

  it('with a month of someone else paid meanwhile, removes the person', async () => {
    const storage = await folder();
    const read = await readOf(storage);
    await savePayPlan(storage, { ...EMPLOYEE, id: 'employee-b', firstMonth: '2026-10' });
    await linkSalaryPayment(storage, { ...LINE, items: [netItem('employee-b', '2026-10', NET_CENTS)] });

    await deletePayPlan(storage, EMPLOYEE.id, read);

    expect(await storage.readText(payPlanPath(EMPLOYEE.id))).toBeNull();
  });

  it('with a paid month and nothing changed, still refuses because of the payment', async () => {
    const storage = await folder();
    await pay(storage);
    const read = await readOf(storage);

    const paths = await refusedPaths(deletePayPlan(storage, EMPLOYEE.id, read));

    expect(paths).toEqual(['id']);
  });
});
