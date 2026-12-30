import { readJsonFile, toJson } from '../folder';
import type { InvoiceStorage } from '../storage';
import { InvoiceError } from '../types';
import type { FieldError } from '../types';
import type { TaxRules } from '../tax/taxRuleTypes';
import { paidMonthErrors, withKeptGross } from './keptGross';
import { payPlanErrors } from './payPlan';
import type { PayPlan } from './payPlan';
import { damagedFile, PAYROLL_DIR, PAYROLL_LOCK, requireSalaryPayments } from './salaryPaymentFile';
import { assertNotStale } from './stalePlan';
import type { PayPlanRead } from './stalePlan';

const JSON_SUFFIX = '.json';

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

async function readSaved(storage: InvoiceStorage, id: string): Promise<PayPlan | null> {
  const plan = await readUndamaged(storage, id);
  if (plan === null && (await storage.readText(payPlanPath(id))) !== null) {
    throw damagedFile(payPlanPath(id));
  }
  return plan;
}

function assertNone(errors: FieldError[]): void {
  if (errors.length > 0) {
    throw new InvoiceError(errors);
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

/** Creates or replaces a person's pay plan and returns it as saved; refuses a wrong plan, a damaged file and, given `read`, a person changed since that read. */
export async function savePayPlan(storage: InvoiceStorage, plan: PayPlan, ruleSets?: readonly TaxRules[], read?: PayPlanRead): Promise<PayPlan> {
  return storage.withLock(PAYROLL_LOCK, async () => {
    const { months } = await requireSalaryPayments(storage);
    const paidMonths = months.filter(({ personId }) => personId === plan.id);
    const isPaid = paidMonths.length > 0;
    if (read !== undefined) {
      assertNotStale(plan.id, read, { plan: await readSaved(storage, plan.id), paidMonths });
    }
    if (!isPaid) {
      assertNone(payPlanErrors({ ...plan, pay: { ...plan.pay, keptGrossCents: undefined } }));
    }
    const changed = withKeptGross(plan, await readSaved(storage, plan.id), isPaid, ruleSets);
    assertNone([...payPlanErrors(changed), ...paidMonthErrors(changed, paidMonths)]);
    await storage.replace(payPlanPath(plan.id), toJson(changed));
    return changed;
  });
}

/** Deletes a person's pay plan; refuses when a bank line is linked to one of their months and, given `read`, when they changed since that read. */
export async function deletePayPlan(storage: InvoiceStorage, id: string, read?: PayPlanRead): Promise<void> {
  await storage.withLock(PAYROLL_LOCK, async () => {
    const { months } = await requireSalaryPayments(storage);
    if (read !== undefined) {
      assertNotStale(id, read, { plan: await readSaved(storage, id), paidMonths: months });
    }
    if (months.some(({ personId }) => personId === id)) {
      throw new InvoiceError([{ path: 'id', message: 'has linked payments; set a last month instead' }]);
    }
    if ((await readSaved(storage, id)) !== null) {
      await storage.remove(payPlanPath(id));
    }
  });
}
