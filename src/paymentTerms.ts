import { addDays } from './period';
import type { Client, InvoiceRequest } from './types';

/** The payment terms in days for an invoice: the request's own, else the client's; null means no terms. */
export function termsOf(request: Pick<InvoiceRequest, 'paymentTermsDays'>, client: Pick<Client, 'paymentTermsDays'>): number | null {
  return request.paymentTermsDays === undefined ? client.paymentTermsDays : request.paymentTermsDays;
}

/** The due date as YYYY-MM-DD, or null when the invoice has no payment terms. */
export function dueDateOf(request: Pick<InvoiceRequest, 'date' | 'paymentTermsDays'>, client: Pick<Client, 'paymentTermsDays'>): string | null {
  const terms = termsOf(request, client);
  return terms === null ? null : addDays(request.date, terms);
}
