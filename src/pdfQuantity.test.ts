import { describe, expect, it } from 'vitest';

import { InvoiceKind } from './InvoiceKind';
import { BUILT_IN_LAYOUTS } from './layouts';
import type { InvoiceLayout } from './layouts';
import { checkRequest } from './parties';
import { renderInvoicePdf } from './pdf';
import { buildPdfDefinition } from './pdfDefinition';
import { makeStorage, REQUEST } from './testing/fixtures';
import { extractPdfText } from './testing/pdfText';
import type { InvoiceLine, InvoiceRequest } from './types';
import { netLinesFromGross } from './vatIncluded';
import { buildInvoiceView } from './view';
import type { RenderInput } from './view';

type Cell = { text?: string; stack?: string[]; noWrap?: boolean };
type Table = { widths: (string | number)[]; body: Cell[][] };

const LAYOUT_NAMES = Object.keys(BUILT_IN_LAYOUTS);
const { standard, classic } = BUILT_IN_LAYOUTS;
const LARGEST_BODY_SIZE = 14;
const COUNTED: InvoiceLine = { description: 'Travel', qty: '1240.5', unitPrice: '1250.00', amount: '1550625.00' };
const UNCOUNTED: InvoiceLine = { description: 'Hosting', amount: '180.00' };
const TWO_HEADINGS = ['DESCRIPTION / ΠΕΡΙΓΡΑΦΗ', 'AMOUNT / ΠΟΣΟ (€)'];
const FOUR_HEADINGS = ['DESCRIPTION / ΠΕΡΙΓΡΑΦΗ', 'QTY / ΠΟΣ.', 'UNIT PRICE / ΤΙΜΗ ΜΟΝ. (€)', 'AMOUNT / ΠΟΣΟ (€)'];

async function inputFor(lines: InvoiceLine[], request: Partial<InvoiceRequest> = {}): Promise<RenderInput> {
  const full = { ...REQUEST, amounts: [], lines, ...request };
  return { request: full, number: '2030-001', parties: await checkRequest(makeStorage(), full) };
}

function tableOf(input: RenderInput, layout: InvoiceLayout, id = 'items'): Table {
  const content = buildPdfDefinition(buildInvoiceView(input), layout).content as { id?: string; table?: Table }[];
  const table = content.find((node) => node.id === id)?.table;
  if (!table) {
    throw new Error(`no table ${id}`);
  }
  return table;
}

function textsOf(row: Cell[] = []): string[] {
  return row.map((cell) => cell.stack?.join(' ') ?? cell.text ?? '');
}

describe('buildPdfDefinition quantity D-IR3-1 "Two columns"', () => {
  it.each(Object.values(BUILT_IN_LAYOUTS))('with a counted line in the $name layout, prints quantity and unit price in their own columns', async (layout) => {
    const input = await inputFor([COUNTED]);

    const { body, widths } = tableOf(input, layout);

    expect(textsOf(body[0])).toEqual(FOUR_HEADINGS);
    expect(textsOf(body[1])).toEqual(['Travel', '1.240,5', '1.250,00', '1.550.625,00']);
    expect(widths).toHaveLength(FOUR_HEADINGS.length);
  });

  it.each(Object.values(BUILT_IN_LAYOUTS))('with a line saved without a quantity in the $name layout, leaves both cells empty', async (layout) => {
    const input = await inputFor([COUNTED, UNCOUNTED]);

    const { body } = tableOf(input, layout);

    expect(textsOf(body[2])).toEqual(['Hosting', '', '', '180,00']);
  });

  it.each([{ qty: '2' }, { unitPrice: '90.00' }, { qty: 'abc', unitPrice: '90.00' }, { qty: '2', unitPrice: '' }])('with the unusable quantity %j, leaves both cells empty', async (quantity) => {
    const input = await inputFor([COUNTED, { ...UNCOUNTED, ...quantity }]);

    const { body } = tableOf(input, standard);

    expect(textsOf(body[2])).toEqual(['Hosting', '', '', '180,00']);
  });

  it.each(Object.values(BUILT_IN_LAYOUTS))('with no quantity on any line in the $name layout, keeps the two-column table', async (layout) => {
    const input = await inputFor([UNCOUNTED]);

    const { body } = tableOf(input, layout);

    expect(textsOf(body[0])).toEqual(TWO_HEADINGS);
    expect(textsOf(body[1])).toEqual(['Hosting', '180,00']);
  });

  it('with a counted line in the boxed layout, keeps three empty rows across all four columns', async () => {
    const input = await inputFor([COUNTED]);

    const { body } = tableOf(input, standard);

    expect(body.slice(2).map(textsOf)).toEqual(Array.from({ length: 3 }, () => ['', '', '', '']));
  });

  it('with a counted line in the boxed layout, keeps the totals under the amount column', async () => {
    const input = await inputFor([COUNTED]);

    const totals = tableOf(input, standard, 'totals');

    expect(totals.widths.at(-1)).toBe(tableOf(input, standard).widths.at(-1));
  });

  it('with the largest text size a layout file allows, widens the number columns with the text', async () => {
    const input = await inputFor([COUNTED]);
    const scale = LARGEST_BODY_SIZE / classic.bodySize;

    const { widths } = tableOf(input, { ...classic, bodySize: LARGEST_BODY_SIZE });

    const usual = tableOf(input, classic).widths;
    expect(widths.slice(1)).toEqual(usual.slice(1).map((width) => Number(width) * scale));
  });
});

describe('renderInvoicePdf quantity D-IR3-1 "Two columns"', () => {
  it.each(LAYOUT_NAMES)('with a counted line in the %s layout, the PDF text holds the headings and numbers', async (layout) => {
    const input = await inputFor([COUNTED, UNCOUNTED], { layout });

    const text = await extractPdfText(await renderInvoicePdf(makeStorage(), input));

    expect(text).toContain('QTY / ΠΟΣ.');
    expect(text).toContain('ΤΙΜΗ ΜΟΝ. (€)');
    expect(text).toMatch(/Travel\s+1\.240,5\s+1\.250,00\s+1\.550\.625,00/);
    expect(text).toMatch(/Hosting\s+180,00/);
  });
});

describe('buildPdfDefinition documents without quantities', () => {
  it('with a credit note for a counted invoice, prints only the credited amount', async () => {
    const invoice = await inputFor([COUNTED]);
    const credit = { ...invoice, kind: InvoiceKind.CreditNote, creditFor: '2030-001', reason: 'Late', lines: [{ description: 'Credit', cents: 5000 }] };

    const { body } = tableOf(credit, classic);

    expect(body.map(textsOf)).toEqual([TWO_HEADINGS, ['Credit', '50,00']]);
  });

  it('with a VAT-included invoice, prints the net amount and the entered total', async () => {
    const net = netLinesFromGross([{ ...COUNTED, amount: '5166.67' }], 19);
    const input = await inputFor(net.lines, { grossTotal: net.grossTotal });

    const { body } = tableOf(input, classic);

    expect(body.map(textsOf)).toEqual([TWO_HEADINGS, ['Travel', '4.341,74']]);
    expect(buildInvoiceView(input).total).toBe('5.166,67');
  });
});
