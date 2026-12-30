import { toJson } from '../folder';
import { InvoiceError } from '../types';
import type { StoredPayMonth } from './payMonths';
import type { PayPlan } from './payPlan';

/** The error path of a save or delete refused because the person changed after the caller read them. */
export const STALE_PAY_PLAN_PATH = 'plan';

/** What the caller read before a change: the saved plan, null for a new person, and the stored paid months. */
export interface PayPlanRead {
  readonly plan: PayPlan | null;
  /** The stored months of anyone; only those of the plan's person are compared. */
  readonly paidMonths: readonly StoredPayMonth[];
}

function withSortedFields(value: object): object {
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));
}

function textOf({ plan, paidMonths }: PayPlanRead, id: string): string {
  const own = paidMonths.filter(({ personId }) => personId === id).sort((a, b) => a.period.localeCompare(b.period));
  return toJson([plan === null ? null : withSortedFields({ ...plan, pay: withSortedFields(plan.pay) }), own.map(withSortedFields)]);
}

/** Throws InvoiceError on `STALE_PAY_PLAN_PATH` when a person's plan or paid months are no longer what the caller read. */
export function assertNotStale(id: string, read: PayPlanRead, saved: PayPlanRead): void {
  if (textOf(read, id) !== textOf(saved, id)) {
    throw new InvoiceError([{ path: STALE_PAY_PLAN_PATH, message: 'changed since it was read; nothing was written' }]);
  }
}
