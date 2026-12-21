import { describe, expect, it } from 'vitest';

import { issueInvoice, readInvoice } from '../issue';
import { readPaymentStatus } from '../paymentStatus';
import type { InvoiceStorage } from '../storage';
import { makeStorage, REQUEST } from '../testing/fixtures';
import { numberedPdf, packLine } from '../testing/yearPackFixtures';
import type { LedgerLine } from './bankLine';
import { incomeCandidates, linkPaidIncome } from './incomeMatch';
import { LineKind } from './LineKind';
import { ProofKind } from './ProofKind';

const PAID_ON = '2026-12-04';
const EURO = 'EUR';
const FIRST = '2026-001';

async function issuedOn(dates: string[]): Promise<InvoiceStorage> {
  const storage = makeStorage();
  for (const date of dates) {
    await issueInvoice(storage, { ...REQUEST, period: '2026-09', date, amounts: ['5166.67'] }, { render: numberedPdf });
  }
  return storage;
}

async function lineFor(storage: InvoiceStorage, centsOff = 0): Promise<LedgerLine> {
  const amountCents = (await readInvoice(storage, FIRST)).totals.totalCents + centsOff;
  return packLine({ date: PAID_ON, kind: LineKind.Income, amountCents }, { key: 'IN1', invoiceNumbers: [] });
}

async function paidOn(storage: InvoiceStorage): Promise<string | null> {
  return (await readPaymentStatus(storage, FIRST)).paidOn;
}

describe('linkPaidIncome with one unpaid invoice of that amount', () => {
  it.each(['2026-11-06', PAID_ON, '2026-09-05'])('AC-10 with the invoice issued on %s, links the line and marks the invoice paid on the payment day', async (date) => {
    const storage = await issuedOn([date]);
    const line = await lineFor(storage);

    const [linked] = await linkPaidIncome(storage, [line], EURO);

    expect({ kind: linked?.proof?.kind, ref: linked?.proof?.ref, paid: await paidOn(storage) }).toEqual({ kind: ProofKind.Invoice, ref: FIRST, paid: PAID_ON });
  });
});

describe('linkPaidIncome with two unpaid invoices of that amount', () => {
  it('AC-11 links nothing and suggests both', async () => {
    const storage = await issuedOn(['2026-11-06', '2026-11-20']);
    const line = await lineFor(storage);

    const [linked] = await linkPaidIncome(storage, [line], EURO);

    expect({ proof: linked?.proof, suggested: await incomeCandidates(storage, line, EURO), paid: await paidOn(storage) }).toEqual({ proof: null, suggested: [FIRST, '2026-002'], paid: null });
  });
});

describe('linkPaidIncome with no invoice that fits', () => {
  it('AC-12 with the amount one cent off, links nothing', async () => {
    const storage = await issuedOn(['2026-11-06']);
    const line = await lineFor(storage, 1);

    const [linked] = await linkPaidIncome(storage, [line], EURO);

    expect({ proof: linked?.proof, paid: await paidOn(storage) }).toEqual({ proof: null, paid: null });
  });

  it.each(['2026-12-05', '2026-09-04'])('AC-12 with the invoice issued on %s, outside 0 to 90 days before the payment, links nothing', async (date) => {
    const storage = await issuedOn([date]);
    const line = await lineFor(storage);

    const [linked] = await linkPaidIncome(storage, [line], EURO);

    expect({ proof: linked?.proof, paid: await paidOn(storage) }).toEqual({ proof: null, paid: null });
  });

  it('AC-12 with the account in another currency, links nothing', async () => {
    const storage = await issuedOn(['2026-11-06']);
    const line = await lineFor(storage);

    const [linked] = await linkPaidIncome(storage, [line], 'USD');

    expect(linked?.proof).toBeNull();
  });

  it('AC-12 with the invoice already paid by an earlier line, links nothing', async () => {
    const storage = await issuedOn(['2026-11-06']);
    const line = await lineFor(storage);
    await linkPaidIncome(storage, [line], EURO);

    const [linked] = await linkPaidIncome(storage, [{ ...line, key: 'IN2' }], EURO);

    expect(linked?.proof).toBeNull();
  });
});
