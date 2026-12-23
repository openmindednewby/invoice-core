import { describe, expect, it } from 'vitest';

import { clientCodeErrors, isValidClientCode, suggestClientCode } from './clientCode';
import { issueCreditNote } from './creditNote';
import { pdfPath } from './folder';
import { InvoiceKind } from './InvoiceKind';
import { issueInvoice, listIssued, readInvoice, reprintInvoice } from './issue';
import { createMemoryStorage } from './memoryStorage';
import { nextNumber } from './numbering';
import { issueDueMonths, prepareYearSchedule } from './schedule';
import type { InvoiceStorage } from './storage';
import { clientJson, companyJson, fakePdf, REQUEST } from './testing/fixtures';

const ACME = { ...REQUEST, clientId: 'acme', date: '2030-10-08' };
const BETA = { ...ACME, clientId: 'beta' };
const PLAIN = { ...ACME, clientId: 'plain' };

function codedStorage(): InvoiceStorage {
  return createMemoryStorage({
    'company.json': companyJson(),
    'clients/acme.json': clientJson({ code: 'ACM' }),
    'clients/beta.json': clientJson({ name: 'Beta Ltd', code: 'BET' }),
    'clients/plain.json': clientJson({ name: 'Plain Ltd' }),
  });
}

describe('isValidClientCode AC-1', () => {
  it.each(['ACM', 'AB12', 'ABCDEF'])('with %s, accepts it', (code) => {
    const valid = isValidClientCode(code);

    expect(valid).toBe(true);
  });

  it.each(['AC', 'ABCDEFG', '1AB', 'acm', 'A-B', ''])('with %s, refuses it', (code) => {
    const valid = isValidClientCode(code);

    expect(valid).toBe(false);
  });
});

describe('suggestClientCode AC-1', () => {
  it.each([
    ['Acme S.A.', 'ACM'], ['Blue Ocean Shipping Ltd', 'BOS'], ['42 Studios', 'STU'], ['Café Noir', 'CAF'], ['Ωμέγα', ''],
  ])('with %s, suggests %s', (name, expected) => {
    const code = suggestClientCode(name);

    expect(code).toBe(expected);
  });
});

describe('clientCodeErrors AC-1 AC-4', () => {
  it('with a code another client has, refuses it and names the client', async () => {
    const storage = codedStorage();

    const errors = await clientCodeErrors(storage, 'plain', 'acm');

    expect(errors).toEqual([{ path: 'client.code', message: 'ACM is already used by client acme' }]);
  });

  it('with the code the client itself has, accepts it', async () => {
    const storage = codedStorage();

    const errors = await clientCodeErrors(storage, 'acme', 'ACM');

    expect(errors).toEqual([]);
  });

  it('with a badly shaped code, refuses its shape', async () => {
    const storage = codedStorage();

    const errors = await clientCodeErrors(storage, 'plain', '9XY');

    expect(errors).toEqual([{ path: 'client.code', message: 'must be 3 to 6 capital letters or digits, starting with a letter' }]);
  });

  it('with no code, accepts it', async () => {
    const storage = codedStorage();

    const errors = await clientCodeErrors(storage, 'plain', '');

    expect(errors).toEqual([]);
  });
});

describe('nextNumber with a client code AC-2', () => {
  it('with a code and no invoices, starts at 001', async () => {
    const storage = codedStorage();

    const number = await nextNumber(storage, '2030', InvoiceKind.Invoice, 'ACM');

    expect(number).toBe('ACM-2030-001');
  });
});

describe('issueInvoice with client codes AC-2 AC-3', () => {
  it('with two coded clients and a plain one, each counts gap-free on its own', async () => {
    const storage = codedStorage();
    await issueInvoice(storage, ACME, { render: fakePdf });
    await issueInvoice(storage, BETA, { render: fakePdf });
    await issueInvoice(storage, PLAIN, { render: fakePdf });

    const second = await issueInvoice(storage, ACME, { render: fakePdf });

    expect(second.number).toBe('ACM-2030-002');
    expect((await listIssued(storage, '2030')).map((record) => record.number).sort()).toEqual(['2030-001', 'ACM-2030-001', 'ACM-2030-002', 'BET-2030-001']);
  });

  it('with a coded client in a new year, starts that year at 001', async () => {
    const storage = codedStorage();
    await issueInvoice(storage, ACME, { render: fakePdf });

    const next = await issueInvoice(storage, { ...ACME, period: '2031-01', date: '2031-01-05' }, { render: fakePdf });

    expect(next.number).toBe('ACM-2031-001');
  });

  it('with a badly shaped code on the client file, refuses to issue', async () => {
    const storage = createMemoryStorage({ 'company.json': companyJson(), 'clients/acme.json': clientJson({ code: 'a' }) });

    const attempt = issueInvoice(storage, ACME, { render: fakePdf });

    await expect(attempt).rejects.toMatchObject({ errors: [{ path: 'client.code' }] });
  });
});

describe('coded invoices read, reprint, credit and schedule AC-3 AC-5', () => {
  it('with a coded invoice, reads it back and reprints a missing PDF', async () => {
    const storage = codedStorage();
    await issueInvoice(storage, ACME, { render: fakePdf });
    await storage.replace(pdfPath('ACM-2030-001'), new Uint8Array());

    const reprinted = await reprintInvoice(storage, 'ACM-2030-001', { render: fakePdf });

    expect(reprinted.pdfPath).toBe(pdfPath('ACM-2030-001'));
    expect(reprinted.pdfPath.startsWith('invoices/2030/ACM-2030-001/')).toBe(true);
    expect((await readInvoice(storage, 'ACM-2030-001')).client.name).toBe('Acme S.A.');
  });

  it('with a coded invoice credited, the credit note keeps the CN series', async () => {
    const storage = codedStorage();
    await issueInvoice(storage, ACME, { render: fakePdf });

    const credit = await issueCreditNote(storage, { invoiceNumber: 'ACM-2030-001', date: '2030-11-01', reason: 'Billed twice' }, { render: fakePdf });

    expect(credit.number).toBe('CN-2030-001');
    expect((await readInvoice(storage, 'CN-2030-001')).creditFor).toBe('ACM-2030-001');
  });

  it('with a schedule for a coded client, issues the due month with the client code', async () => {
    const storage = codedStorage();
    await prepareYearSchedule(storage, { clientId: 'acme', year: '2030', monthlyAmount: '1000' });

    const result = await issueDueMonths(storage, 'acme-2030', { today: '2030-02-05', render: fakePdf });

    expect(JSON.stringify(result)).toContain('ACM-2030-001');
  });
});
