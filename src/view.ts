import { InvoiceKind } from './InvoiceKind';
import type { LineQuantity } from './lineQuantity';
import { computeTotals, grossCentsOf, resolveLines } from './lines';
import { formatCents, formatDecimal } from './money';
import { dueDateOf } from './paymentTerms';
import { displayDate, periodTexts } from './period';
import type { InvoiceRequest, Parties, ResolvedLine, Totals } from './types';
import { isBlank } from './validate';

/** What a blank required field prints as on a draft. */
export const BLANK_MARK = '[________]';

const DRAFT_NUMBER = 'DRAFT';
const PRICE_DECIMALS = 2;

export interface RenderInput {
  request: InvoiceRequest; number: string | null; parties: Parties;
  lines?: ResolvedLine[]; totals?: Totals; kind?: InvoiceKind; creditFor?: string; reason?: string;
}

export interface InvoiceView {
  draft: boolean; creditNote: boolean; number: string; date: string; dueDate: string | null; periodEn: string; periodEl: string; periodShown: boolean;
  company: { name: string; addressLines: string[]; regNo: string; vatNumber: string; bank: string; iban: string; bic: string };
  client: { name: string; addressLines: string[]; taxLines: string[] };
  rows: { description: string; amount: string; quantity?: LineQuantity }[];
  net: string; vat: string; total: string; vatLabel: string; noteEn: string; noteEl: string;
  creditFor?: string; reason?: string;
}

function shown(value: unknown): string {
  return isBlank(value) ? BLANK_MARK : String(value);
}

function shownQuantity({ qty = '', unitPrice = '' }: ResolvedLine): LineQuantity | undefined {
  const texts = { qty: formatDecimal(qty), unitPrice: formatDecimal(unitPrice, PRICE_DECIMALS) };
  return texts.qty === null || texts.unitPrice === null ? undefined : { qty: texts.qty, unitPrice: texts.unitPrice };
}

/** Formats a request into what the PDF prints. */
export function buildInvoiceView(input: RenderInput): InvoiceView {
  const { request, number, parties: { company, client, rule } } = input;
  const lines = input.lines ?? resolveLines(request, client);
  const totals = input.totals ?? computeTotals(lines, rule.ratePercent, grossCentsOf(request));
  const period = periodTexts(request.period);
  const due = dueDateOf(request, client);
  return {
    draft: number === null,
    creditNote: input.kind === InvoiceKind.CreditNote,
    number: number ?? DRAFT_NUMBER,
    date: displayDate(request.date),
    dueDate: due === null ? null : displayDate(due),
    periodEn: period.en,
    periodEl: period.el,
    periodShown: client.periodShownEnabled !== false,
    company: {
      name: shown(company.name), addressLines: company.addressLines, regNo: shown(company.regNo), vatNumber: shown(company.vatNumber),
      bank: shown(company.bank), iban: shown(company.iban), bic: shown(company.bic),
    },
    client: { name: shown(client.name), addressLines: client.addressLines, taxLines: client.taxLines },
    rows: lines.map((line) => ({ description: shown(line.description), amount: formatCents(line.cents), quantity: shownQuantity(line) })),
    net: formatCents(totals.netCents),
    vat: formatCents(totals.vatCents),
    total: formatCents(totals.totalCents),
    vatLabel: `${rule.labelEn} / ${rule.labelEl} (${rule.rateTextEn} / ${rule.rateTextEl})`,
    noteEn: rule.noteEn,
    noteEl: rule.noteEl,
    creditFor: input.creditFor,
    reason: input.reason,
  };
}
