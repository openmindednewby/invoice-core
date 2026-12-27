import { describe, expect, it } from 'vitest';

import { issueCreditNote } from './creditNote';
import { editInvoice } from './editInvoice';
import { readEditLog } from './editLog';
import { pdfPath } from './folder';
import { isInvoiceSentError } from './InvoiceSentError';
import { issueInvoice, readInvoice } from './issue';
import { formatCents } from './money';
import { dueDateOf } from './paymentTerms';
import { markSent } from './sentStatus';
import type { InvoiceStorage } from './storage';
import { fakePdf, makeStorage, REQUEST } from './testing/fixtures';
import { extractPdfText } from './testing/pdfText';
import type { InvoiceRequest, Totals } from './types';

const NUMBER = '2030-001';
const DOMESTIC = 'cy-domestic-19';
const EXEMPT = 'cy-exempt';
const WITH_VAT: Totals = { netCents: 100000, vatCents: 19000, totalCents: 119000 };
const WITHOUT_VAT: Totals = { netCents: 100000, vatCents: 0, totalCents: 100000 };
const GROSS_TEXT = formatCents(WITH_VAT.totalCents);

async function issuedWith(own: Partial<InvoiceRequest>, clientRule: string): Promise<InvoiceStorage> {
  const storage = makeStorage({}, { vatRule: clientRule });
  await issueInvoice(storage, { ...REQUEST, amounts: ['1000.00'], ...own });
  return storage;
}

async function savedTotals(storage: InvoiceStorage): Promise<Totals> {
  return (await readInvoice(storage, NUMBER)).totals;
}

async function printsGross(storage: InvoiceStorage): Promise<boolean> {
  return (await extractPdfText((await storage.readBytes(pdfPath(NUMBER))) ?? new Uint8Array())).includes(GROSS_TEXT);
}

describe('editInvoice with a VAT rule', () => {
  it('with 19 percent changed to exempt, saves and prints the total without VAT', async () => {
    const storage = await issuedWith({ vatRule: DOMESTIC }, DOMESTIC);

    await editInvoice(storage, NUMBER, { vatRule: EXEMPT });

    expect(await savedTotals(storage)).toEqual(WITHOUT_VAT);
    expect(await printsGross(storage)).toBe(false);
  });

  it('with exempt changed to 19 percent, saves and prints the total with VAT', async () => {
    const storage = await issuedWith({ vatRule: EXEMPT }, EXEMPT);

    await editInvoice(storage, NUMBER, { vatRule: DOMESTIC });

    expect(await savedTotals(storage)).toEqual(WITH_VAT);
    expect(await printsGross(storage)).toBe(true);
  });

  it('with an undefined VAT rule, drops the own rule, uses the rule of the client and logs the change', async () => {
    const storage = await issuedWith({ vatRule: EXEMPT }, DOMESTIC);

    await editInvoice(storage, NUMBER, { vatRule: undefined });

    const record = await readInvoice(storage, NUMBER);
    expect(record.totals).toEqual(WITH_VAT);
    expect(record.request).not.toHaveProperty('vatRule');
    expect((await readEditLog(storage, NUMBER)).map((entry) => entry.fields)).toEqual([['vatRule']]);
  });

  it('with no VAT rule among the changes, keeps the own rule', async () => {
    const storage = await issuedWith({ vatRule: EXEMPT }, DOMESTIC);

    await editInvoice(storage, NUMBER, { period: '2030-08' });

    expect(await savedTotals(storage)).toEqual(WITHOUT_VAT);
    expect((await readInvoice(storage, NUMBER)).request.vatRule).toBe(EXEMPT);
  });

  it('with an unknown VAT rule, refuses by path and keeps the totals', async () => {
    const storage = await issuedWith({ vatRule: EXEMPT }, DOMESTIC);

    const edit = editInvoice(storage, NUMBER, { vatRule: 'no-such-rule' });

    await expect(edit).rejects.toThrow('vatRule: unknown VAT rule "no-such-rule"');
    expect(await savedTotals(storage)).toEqual(WITHOUT_VAT);
  });

  it('with a sent invoice, refuses the VAT rule with InvoiceSentError', async () => {
    const storage = await issuedWith({ vatRule: EXEMPT }, DOMESTIC);
    await markSent(storage, NUMBER, '2030-10-09');

    const error = await editInvoice(storage, NUMBER, { vatRule: DOMESTIC }).catch((caught: unknown) => caught);

    expect(isInvoiceSentError(error)).toBe(true);
    expect(await savedTotals(storage)).toEqual(WITHOUT_VAT);
  });

  it.each([
    [`CN-${NUMBER}`, 'is a credit note'],
    [NUMBER, `has credit note CN-${NUMBER}`],
  ])('with a credit note issued, refuses a VAT rule on %s', async (number, reason) => {
    const storage = await issuedWith({ vatRule: EXEMPT }, DOMESTIC);
    await issueCreditNote(storage, { invoiceNumber: NUMBER, date: '2030-10-20', reason: 'wrong month' }, { render: fakePdf });

    const edit = editInvoice(storage, number, { vatRule: DOMESTIC });

    await expect(edit).rejects.toThrow(reason);
  });
});

describe('editInvoice with payment terms', () => {
  it('with undefined terms, drops the own terms and uses the terms of the client', async () => {
    const storage = await issuedWith({ paymentTermsDays: 7 }, DOMESTIC);

    await editInvoice(storage, NUMBER, { paymentTermsDays: undefined });

    const record = await readInvoice(storage, NUMBER);
    expect(record.request).not.toHaveProperty('paymentTermsDays');
    expect(dueDateOf(record.request, record.client)).toBe('2030-11-07');
  });
});
