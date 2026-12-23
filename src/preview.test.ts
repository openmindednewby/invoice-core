import { describe, expect, it } from 'vitest';

import { renderDraftPdf } from './issue';
import { renderPreviewPdf } from './preview';
import { makeStorage, REQUEST } from './testing/fixtures';
import { extractPdfText } from './testing/pdfText';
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
