import { describe, expect, it } from 'vitest';

import { createMemoryStorage } from '../memoryStorage';
import { Cadence } from './Cadence';
import type { RecurringPlan } from './recurringPlan';
import { deletePlan, readPlans, recurringPlanPath, savePlan } from './recurringStore';

const PLAN: RecurringPlan = {
  id: 'from-2030-007', sourceInvoiceNumber: '2030-007', client: 'acme', lines: [{ description: 'Hosting', amount: '50.50' }],
  cadence: Cadence.Monthly, firstPeriod: '2030-10', endPeriod: null, createdAt: '2030-10-08T09:00:00.000Z', sourcePeriod: '2030-09', sourceDate: '2030-10-08',
};

describe('savePlan', () => {
  it('with a plan, stores it at recurring/<id>.json and reads it back', async () => {
    const storage = createMemoryStorage();

    await savePlan(storage, PLAN);

    expect(await readPlans(storage)).toEqual([PLAN]);
    expect(await storage.readText(recurringPlanPath(PLAN.id))).not.toBeNull();
  });

  it('with an id holding a path separator, refuses and names id', async () => {
    const storage = createMemoryStorage();

    const act = savePlan(storage, { ...PLAN, id: '../x' });

    await expect(act).rejects.toThrow(/id/);
  });
});

describe('deletePlan', () => {
  it('with a stored plan, removes it from the list', async () => {
    const storage = createMemoryStorage();
    await savePlan(storage, PLAN);

    await deletePlan(storage, PLAN.id);

    expect(await readPlans(storage)).toEqual([]);
  });
});

describe('readPlans', () => {
  it('with no recurring folder, returns an empty list', async () => {
    const storage = createMemoryStorage();

    const plans = await readPlans(storage);

    expect(plans).toEqual([]);
  });
});
