import { readJsonFile, toJson } from '../folder';
import type { InvoiceStorage } from '../storage';
import { InvoiceError } from '../types';
import { payPlanErrors } from './payPlan';
import type { PayPlan } from './payPlan';

export const PAYROLL_DIR = 'payroll';
const JSON_SUFFIX = '.json';
const LOCK = 'payroll';

export interface PayPlanList {
  plans: PayPlan[];
  broken: string[];
}

async function readUndamaged(storage: InvoiceStorage, id: string): Promise<PayPlan | null> {
  try {
    const plan = await readJsonFile<PayPlan>(storage, payPlanPath(id), PAYROLL_DIR);
    return plan.id === id && payPlanErrors(plan).length === 0 ? plan : null;
  } catch (error) {
    if (error instanceof InvoiceError) {
      return null;
    }
    throw error;
  }
}

/** Where a person's pay plan is stored. */
export function payPlanPath(id: string): string {
  return `${PAYROLL_DIR}/${id}${JSON_SUFFIX}`;
}

/** Reads every pay plan in the folder, earliest first month first; damaged files are listed by path. */
export async function readPayPlans(storage: InvoiceStorage): Promise<PayPlanList> {
  const ids = (await storage.list(PAYROLL_DIR)).filter((name) => name.endsWith(JSON_SUFFIX)).map((name) => name.slice(0, -JSON_SUFFIX.length));
  const read = await Promise.all(ids.map(async (id) => ({ id, plan: await readUndamaged(storage, id) })));
  const plans = read.flatMap(({ plan }) => plan ?? []);
  plans.sort((a, b) => a.firstMonth.localeCompare(b.firstMonth) || a.id.localeCompare(b.id));
  return {
    plans,
    broken: read.filter(({ plan }) => plan === null).map(({ id }) => payPlanPath(id)),
  };
}

/** Creates or replaces a person's pay plan; refuses a wrong plan and never overwrites a damaged file. */
export async function savePayPlan(storage: InvoiceStorage, plan: PayPlan): Promise<void> {
  const errors = payPlanErrors(plan);
  if (errors.length > 0) {
    throw new InvoiceError(errors);
  }
  const path = payPlanPath(plan.id);
  await storage.withLock(LOCK, async () => {
    if ((await storage.readText(path)) !== null && (await readUndamaged(storage, plan.id)) === null) {
      throw new InvoiceError([{ path: PAYROLL_DIR, message: `damaged file, not overwritten: ${path}` }]);
    }
    await storage.replace(path, toJson(plan));
  });
}
