import { readJsonFile, toJson } from '../folder';
import type { InvoiceStorage } from '../storage';
import { InvoiceError } from '../types';
import type { RecurringPlan } from './recurringPlan';

export const RECURRING_DIR = 'recurring';
const JSON_SUFFIX = '.json';
const SAFE_ID = /^[\w-]+$/;

function checkId(id: string): void {
  if (!SAFE_ID.test(id)) {
    throw new InvoiceError([{ path: 'id', message: 'must hold only letters, digits, - and _' }]);
  }
}

/** Where a recurring plan is stored. */
export function recurringPlanPath(id: string): string {
  return `${RECURRING_DIR}/${id}${JSON_SUFFIX}`;
}

/** Reads every recurring plan in the folder, oldest first. */
export async function readPlans(storage: InvoiceStorage): Promise<RecurringPlan[]> {
  const ids = (await storage.list(RECURRING_DIR)).filter((name) => name.endsWith(JSON_SUFFIX)).map((name) => name.slice(0, -JSON_SUFFIX.length));
  const plans = await Promise.all(ids.map(async (id) => readJsonFile<RecurringPlan>(storage, recurringPlanPath(id), RECURRING_DIR)));
  return plans.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

/** Creates or overwrites a recurring plan file. */
export async function savePlan(storage: InvoiceStorage, plan: RecurringPlan): Promise<void> {
  checkId(plan.id);
  await storage.replace(recurringPlanPath(plan.id), toJson(plan));
}

/** Deletes a recurring plan file; does nothing if it does not exist. */
export async function deletePlan(storage: InvoiceStorage, id: string): Promise<void> {
  checkId(id);
  await storage.remove(recurringPlanPath(id));
}
