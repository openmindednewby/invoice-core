import { describe, expect, it } from 'vitest';

import { InvoiceKind } from '../InvoiceKind';
import type { InvoiceRecord, InvoiceRequest } from '../types';
import { Cadence } from './Cadence';
import { draftForPeriod, nextPeriod, planFromInvoice, repeatInvoice } from './recurringPlan';

const CREATED = '2030-10-08T09:00:00.000Z';

function record(overrides: Partial<InvoiceRequest> = {}): InvoiceRecord {
  const request: InvoiceRequest = {
    clientId: 'acme', period: '2030-09', date: '2030-10-08', amounts: ['1000'], draft: false,
    lines: [{ description: 'Support September 2030', amount: '1000.00' }, { description: 'Hosting', amount: '50.50' }], ...overrides,
  };
  return {
    kind: InvoiceKind.Invoice, number: '2030-007', request, totals: { netCents: 105050, vatCents: 0, totalCents: 105050 },
    lines: [{ description: 'Support September 2030', cents: 100000 }, { description: 'Hosting', cents: 5050 }],
  } as unknown as InvoiceRecord;
}

describe('planFromInvoice', () => {
  it('with an issued invoice, copies client and lines and starts the period after it', () => {
    const source = record();

    const plan = planFromInvoice(source, Cadence.Monthly, null, CREATED);

    expect(plan).toMatchObject({
      id: 'from-2030-007', sourceInvoiceNumber: '2030-007', client: 'acme', cadence: Cadence.Monthly,
      firstPeriod: '2030-10', endPeriod: null, createdAt: CREATED, sourcePeriod: '2030-09', sourceDate: '2030-10-08',
    });
    expect(plan.lines).toEqual([{ description: 'Support September 2030', amount: '1000.00' }, { description: 'Hosting', amount: '50.50' }]);
  });

  it('with a quarterly cadence, starts one quarter after the invoice period', () => {
    const source = record();

    const plan = planFromInvoice(source, Cadence.Quarterly, null, CREATED);

    expect(plan.firstPeriod).toBe('2030-12');
  });

  it('with an end period before the first period, refuses and names endPeriod', () => {
    const source = record();

    const act = (): unknown => planFromInvoice(source, Cadence.Monthly, '2030-09', CREATED);

    expect(act).toThrow(/endPeriod/);
  });

  it('with a malformed end period, refuses and names endPeriod', () => {
    const source = record();

    const act = (): unknown => planFromInvoice(source, Cadence.Monthly, '2030-13', CREATED);

    expect(act).toThrow(/endPeriod/);
  });
});

describe('nextPeriod', () => {
  it('with the first two periods taken for the client, returns the third', () => {
    const plan = planFromInvoice(record(), Cadence.Monthly, null, CREATED);
    const existing = [record({ period: '2030-10' }).request, record({ period: '2030-11' }).request, record({ clientId: 'other', period: '2030-12' }).request];

    const next = nextPeriod(plan, existing);

    expect(next).toBe('2030-12');
  });

  it('with every period up to the end taken, returns null', () => {
    const plan = planFromInvoice(record(), Cadence.Quarterly, '2031-03', CREATED);
    const existing = [record({ period: '2030-12' }).request, record({ period: '2031-03' }).request];

    const next = nextPeriod(plan, existing);

    expect(next).toBeNull();
  });
});

describe('draftForPeriod', () => {
  it('with a period three months on, returns an unnumbered draft with shifted date and period text', () => {
    const plan = planFromInvoice(record(), Cadence.Monthly, null, CREATED);

    const draft = draftForPeriod(plan, '2030-12');

    expect(draft).toEqual({
      clientId: 'acme', period: '2030-12', date: '2031-01-08', draft: true, amounts: ['1000.00', '50.50'],
      lines: [{ description: 'Support December 2030', amount: '1000.00' }, { description: 'Hosting', amount: '50.50' }],
    });
  });
});

describe('repeatInvoice', () => {
  it('with an invoice, returns one unnumbered draft one month on', () => {
    const source = record();

    const draft = repeatInvoice(source);

    expect(draft).toMatchObject({ clientId: 'acme', period: '2030-10', date: '2030-11-08', draft: true });
    expect(draft.lines?.[0]?.description).toBe('Support October 2030');
  });
});

describe('qty and unit price', () => {
  const twoByHundred = (): InvoiceRecord => ({
    ...record({ lines: [{ description: 'Support September 2030', amount: '200.00', qty: '2', unitPrice: '100.00' }] }),
    lines: [{ description: 'Support September 2030', cents: 20000, qty: '2', unitPrice: '100.00' }],
  });

  it('planFromInvoice with a 2 x 100 line, keeps qty and unit price on the plan line', () => {
    const source = twoByHundred();

    const plan = planFromInvoice(source, Cadence.Monthly, null, CREATED);

    expect(plan.lines).toEqual([{ description: 'Support September 2030', amount: '200.00', qty: '2', unitPrice: '100.00' }]);
  });

  it('draftForPeriod with a 2 x 100 plan line, keeps qty and unit price on the draft line', () => {
    const plan = planFromInvoice(twoByHundred(), Cadence.Monthly, null, CREATED);

    const draft = draftForPeriod(plan, '2030-10');

    expect(draft.lines).toEqual([{ description: 'Support October 2030', amount: '200.00', qty: '2', unitPrice: '100.00' }]);
  });

  it('repeatInvoice with a 2 x 100 line, keeps qty and unit price on the draft line', () => {
    const source = twoByHundred();

    const draft = repeatInvoice(source);

    expect(draft.lines?.[0]).toMatchObject({ qty: '2', unitPrice: '100.00' });
  });
});
