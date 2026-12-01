import { quantityFields } from '../lineQuantity';
import { centsToAmount } from '../money';
import { InvoiceError } from '../types';
import type { InvoiceLine, InvoiceRecord, InvoiceRequest } from '../types';
import type { Cadence } from './Cadence';
import { addMonthsToDate, addMonthsToPeriod, cadenceMonths, monthsBetween, shiftPeriodText } from './recurringPeriod';

const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const MAX_STEPS = 1200;

export interface RecurringPlan {
  id: string;
  sourceInvoiceNumber: string;
  client: string;
  lines: InvoiceLine[];
  cadence: Cadence;
  firstPeriod: string;
  endPeriod: string | null;
  createdAt: string;
  sourcePeriod: string;
  sourceDate: string;
}

export type PeriodHolder = Pick<InvoiceRequest, 'clientId' | 'period'>;

interface DraftSource { client: string; lines: readonly InvoiceLine[]; sourcePeriod: string; sourceDate: string; }

function linesOf(record: InvoiceRecord): InvoiceLine[] {
  return record.lines.map((line) => ({ description: line.description, amount: centsToAmount(line.cents), ...quantityFields(line) }));
}

function shiftedDraft(source: DraftSource, period: string): InvoiceRequest {
  const months = monthsBetween(source.sourcePeriod, period);
  const lines = source.lines.map((line) => ({ ...line, description: shiftPeriodText(line.description, months) }));
  return { clientId: source.client, period, date: addMonthsToDate(source.sourceDate, months), amounts: lines.map((line) => line.amount), lines, draft: true };
}

function checkEndPeriod(endPeriod: string | null, firstPeriod: string): void {
  if (endPeriod === null) {
    return;
  }
  if (!PERIOD.test(endPeriod)) {
    throw new InvoiceError([{ path: 'endPeriod', message: 'must be YYYY-MM' }]);
  }
  if (endPeriod < firstPeriod) {
    throw new InvoiceError([{ path: 'endPeriod', message: `must not be before the first period ${firstPeriod}` }]);
  }
}

/** Makes a recurring plan from an issued invoice, starting one cadence after its period. */
export function planFromInvoice(record: InvoiceRecord, cadence: Cadence, endPeriod: string | null, createdAt: string = new Date().toISOString()): RecurringPlan {
  const firstPeriod = addMonthsToPeriod(record.request.period, cadenceMonths(cadence));
  checkEndPeriod(endPeriod, firstPeriod);
  return {
    id: `from-${record.number.replace(/[^\w-]/g, '-')}`, sourceInvoiceNumber: record.number, client: record.request.clientId, lines: linesOf(record),
    cadence, firstPeriod, endPeriod, createdAt, sourcePeriod: record.request.period, sourceDate: record.request.date,
  };
}

/** The first plan period the client has no invoice or draft for; null when it is past the end period. */
export function nextPeriod(plan: RecurringPlan, existing: readonly PeriodHolder[]): string | null {
  const taken = new Set(existing.filter((item) => item.clientId === plan.client).map((item) => item.period));
  const step = cadenceMonths(plan.cadence);
  for (let i = 0, period = plan.firstPeriod; i < MAX_STEPS; i += 1, period = addMonthsToPeriod(period, step)) {
    if (plan.endPeriod !== null && period > plan.endPeriod) {
      return null;
    }
    if (!taken.has(period)) {
      return period;
    }
  }
  return null;
}

/** An unnumbered draft of the plan for a period, with dates and month texts moved forward. */
export function draftForPeriod(plan: RecurringPlan, period: string): InvoiceRequest {
  return shiftedDraft(plan, period);
}

/** One unnumbered draft copying an invoice's client and lines, one month on; no plan is saved. */
export function repeatInvoice(record: InvoiceRecord): InvoiceRequest {
  const source = { client: record.request.clientId, lines: linesOf(record), sourcePeriod: record.request.period, sourceDate: record.request.date };
  return shiftedDraft(source, addMonthsToPeriod(record.request.period, 1));
}
