import { describe, expect, it } from 'vitest';

import { issueInvoice, readInvoice } from './issue';
import { checkRequest } from './parties';
import { renderPreviewPdf } from './preview';
import { fakePdf, makeStorage, REQUEST } from './testing/fixtures';
import { extractPdfText } from './testing/pdfText';

describe('checkRequest with a VAT rule on the request', () => {
  it('with a rule override, uses the request rule over the client rule', async () => {
    const storage = makeStorage({}, { vatRule: 'cy-to-eu-b2b-services' });

    const parties = await checkRequest(storage, { ...REQUEST, vatRule: 'cy-domestic-19' });

    expect(parties.rule.id).toBe('cy-domestic-19');
  });

  it('with no rule on the request, keeps the client rule', async () => {
    const storage = makeStorage({}, { vatRule: 'cy-domestic-19' });

    const parties = await checkRequest(storage, REQUEST);

    expect(parties.rule.id).toBe('cy-domestic-19');
  });

  it('with an unknown rule override, refuses on the request rule', async () => {
    const storage = makeStorage();

    const attempt = checkRequest(storage, { ...REQUEST, vatRule: 'no-such-rule' });

    await expect(attempt).rejects.toMatchObject({ errors: [{ path: 'vatRule' }] });
  });
});

describe('issueInvoice with a VAT rule on the request', () => {
  it('with a 19% override on a reverse-charge client, charges 19% and records the rule used', async () => {
    const storage = makeStorage({}, { vatRule: 'cy-to-eu-b2b-services' });

    const issued = await issueInvoice(storage, { ...REQUEST, amounts: ['100.00'], vatRule: 'cy-domestic-19' }, { render: fakePdf });

    const record = await readInvoice(storage, issued.number);
    expect({ rule: record.rule.id, vat: record.totals.vatCents, total: record.totals.totalCents }).toEqual({ rule: 'cy-domestic-19', vat: 1900, total: 11900 });
  });

  it('with the exempt rule on a 19% client, charges no VAT', async () => {
    const storage = makeStorage({}, { vatRule: 'cy-domestic-19' });

    const issued = await issueInvoice(storage, { ...REQUEST, amounts: ['100.00'], vatRule: 'cy-exempt' }, { render: fakePdf });

    const record = await readInvoice(storage, issued.number);
    expect({ rule: record.rule.id, vat: record.totals.vatCents, total: record.totals.totalCents }).toEqual({ rule: 'cy-exempt', vat: 0, total: 10000 });
  });
});

describe('renderPreviewPdf with the exempt rule', () => {
  it('with the exempt rule, prints VAT exempt and the exemption note', async () => {
    const storage = makeStorage({}, { vatRule: 'cy-domestic-19' });

    const pdf = await renderPreviewPdf(storage, { ...REQUEST, draft: true, vatRule: 'cy-exempt' });

    const text = await extractPdfText(pdf);
    expect(text).toContain('VAT exempt');
    expect(text).toContain('section 26');
  });
});
