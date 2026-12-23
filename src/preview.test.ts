import { describe, expect, it } from 'vitest';

import { renderDraftPdf } from './issue';
import { BUILT_IN_LAYOUTS } from './layouts';
import { renderPreviewPdf } from './preview';
import { makeStorage, REQUEST } from './testing/fixtures';
import { extractPdfText } from './testing/pdfText';
import { buildInvoiceView } from './view';
import type { RenderInput } from './view';

const FRESH_DRAFT = { ...REQUEST, amounts: [], lines: [{ description: '', amount: '0.00' }], layout: 'compact' };

function spyRender(seen: RenderInput[]): (input: RenderInput) => Promise<Uint8Array> {
  return (input) => {
    seen.push(input);
    return Promise.resolve(new Uint8Array([1]));
  };
}

describe('renderPreviewPdf INV-PREVIEW-LAYOUT-1', () => {
  it('with a fresh draft whose line is 0.00, prints a draft with 0,00', async () => {
    const storage = makeStorage();

    const pdf = await renderPreviewPdf(storage, FRESH_DRAFT);

    const text = await extractPdfText(pdf);
    expect(text).toContain('DRAFT');
    expect(text).toContain('0,00');
  });

  it('with a fresh draft that picks a layout, renders with that layout and no number', async () => {
    const seen: RenderInput[] = [];

    await renderPreviewPdf(makeStorage(), FRESH_DRAFT, { render: spyRender(seen) });

    expect(seen.map((input) => ({ layout: input.request.layout, number: input.number, draft: input.request.draft }))).toEqual([{ layout: 'compact', number: null, draft: true }]);
  });

  it('with unreadable amounts and a blank period, prints each amount as 0.00', async () => {
    const seen: RenderInput[] = [];
    const request = { ...REQUEST, period: '', amounts: ['abc'], lines: [{ description: 'Support', amount: '' }] };

    await renderPreviewPdf(makeStorage(), request, { render: spyRender(seen) });

    expect(seen.map((input) => ({ amounts: input.request.amounts, lines: input.request.lines?.map((line) => line.amount) }))).toEqual([{ amounts: ['0.00'], lines: ['0.00'] }]);
  });

  it('with a malformed period that is not blank, refuses on the period', async () => {
    const request = { ...FRESH_DRAFT, period: '2030-13' };

    const attempt = renderPreviewPdf(makeStorage(), request, { render: spyRender([]) });

    await expect(attempt).rejects.toMatchObject({ errors: [{ path: 'period' }] });
  });

  it('with a client file of the wrong shape, still refuses on the client', async () => {
    const storage = makeStorage({}, { addressLines: 'not a list' });

    const attempt = renderPreviewPdf(storage, FRESH_DRAFT, { render: spyRender([]) });

    await expect(attempt).rejects.toMatchObject({ errors: [{ path: 'client.addressLines' }] });
  });

  it('with an unknown layout, refuses on the layout', async () => {
    const request = { ...FRESH_DRAFT, layout: 'nope' };

    const attempt = renderPreviewPdf(makeStorage(), request);

    await expect(attempt).rejects.toMatchObject({ errors: [{ path: 'layout' }] });
  });
});

describe('renderDraftPdf', () => {
  it('with a 0.00 line, still refuses on the amount', async () => {
    const attempt = renderDraftPdf(makeStorage(), FRESH_DRAFT, { render: spyRender([]) });

    await expect(attempt).rejects.toMatchObject({ errors: [{ path: 'lines[0].amount' }] });
  });
});

describe('buildInvoiceView due date INV-TERMS-1', () => {
  async function dueDateFor(client: object, request: object): Promise<string | null> {
    const seen: RenderInput[] = [];
    await renderPreviewPdf(makeStorage({}, client), { ...REQUEST, ...request }, { render: spyRender(seen) });
    return buildInvoiceView(seen[0]).dueDate;
  }

  it('with a client that has no payment terms, prints a blank due date', async () => {
    const client = { paymentTermsDays: null };

    const dueDate = await dueDateFor(client, {});

    expect(dueDate).toBeNull();
  });

  it('with a request override, prints the due date from the override', async () => {
    const client = { paymentTermsDays: 30 };

    const dueDate = await dueDateFor(client, { paymentTermsDays: 60 });

    expect(dueDate).toBe('07/12/2030');
  });

  it('with a null request override, prints a blank due date', async () => {
    const client = { paymentTermsDays: 30 };

    const dueDate = await dueDateFor(client, { paymentTermsDays: null });

    expect(dueDate).toBeNull();
  });
});

describe('renderPreviewPdf without payment terms INV-TERMS-1', () => {
  it.each(Object.keys(BUILT_IN_LAYOUTS))('with the %s layout, prints no due-date label', async (layout) => {
    const storage = makeStorage({}, { paymentTermsDays: null });

    const pdf = await renderPreviewPdf(storage, { ...REQUEST, layout });

    const text = await extractPdfText(pdf);
    expect(text).not.toMatch(/Due date|Ημ\. Πληρωμής|terms/i);
    expect(text).toContain('IBAN');
  });

  it('with a null override on a client with terms, prints no due-date label', async () => {
    const storage = makeStorage({}, { paymentTermsDays: 30 });

    const pdf = await renderPreviewPdf(storage, { ...REQUEST, paymentTermsDays: null });

    expect(await extractPdfText(pdf)).not.toMatch(/Due date|Ημ\. Πληρωμής/);
  });

  it('with client terms, still prints the due-date row', async () => {
    const storage = makeStorage({}, { paymentTermsDays: 30 });

    const pdf = await renderPreviewPdf(storage, REQUEST);

    expect(await extractPdfText(pdf)).toContain('07/11/2030');
  });
});
