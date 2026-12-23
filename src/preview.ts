import { rendererFor } from './issue';
import type { IssueOptions } from './issue';
import { toCents } from './money';
import { checkParties } from './parties';
import type { InvoiceStorage } from './storage';
import { InvoiceError } from './types';
import type { FieldError, InvoiceLine, InvoiceRequest } from './types';
import { isBlank, validateRequest } from './validate';

const ZERO_AMOUNT = '0.00';
const AMOUNT_PATH = /^(amounts\[\d+\]|lines\[\d+\]\.amount)$/;
const PERIOD_PATH = 'period';

function previewAmount(amount: string): string {
  return toCents(amount) === null ? ZERO_AMOUNT : amount;
}

function previewLine(line: InvoiceLine): InvoiceLine {
  return { ...line, amount: previewAmount(line.amount) };
}

function previewRequest(request: InvoiceRequest): InvoiceRequest {
  const lines = request.lines?.map(previewLine);
  return { ...request, draft: true, amounts: request.amounts.map(previewAmount), ...(lines ? { lines } : {}) };
}

function isTolerated(error: FieldError, request: InvoiceRequest): boolean {
  return AMOUNT_PATH.test(error.path) || (error.path === PERIOD_PATH && isBlank(request.period));
}

/** Renders a draft in its layout while edited; bad amounts print as 0.00, a blank period passes. */
export async function renderPreviewPdf(storage: InvoiceStorage, request: InvoiceRequest, options: IssueOptions = {}): Promise<Uint8Array> {
  const preview = previewRequest(request);
  const errors = validateRequest(preview).filter((error) => !isTolerated(error, preview));
  if (errors.length > 0) {
    throw new InvoiceError(errors);
  }
  const parties = await checkParties(storage, preview);
  return rendererFor(storage, options)({ request: preview, number: null, parties });
}
