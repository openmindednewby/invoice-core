import { describe, expect, it } from 'vitest';

import { billFromJson, billToJson } from './billFile';

const namedPayTo = { accountName: 'Example Holder Ltd', bank: 'Example Bank', iban: 'CY13005001510001510187657401', swift: 'EXBKCY2N' };

describe('billFromJson', () => {
  it('with a filed bill.json carrying payTo.accountName, reads the account name back', () => {
    const json = {
      supplier: 'Example Ltd', supplierVat: '10228447U', number: '02291', issueDate: '2026-12-14', dueDate: '2027-01-13', currency: 'EUR',
      net: 120, vat: 22.8, notSubjectToVat: 0, total: 142.8, payTo: namedPayTo, status: 'unpaid', paidOn: null, proofFiles: [],
    };

    const bill = billFromJson('bills/2026/example-02291', json);

    expect(bill.payTo).toEqual(namedPayTo);
  });

  it('with an old payTo that has no account name, reads it without one', () => {
    const json = { supplier: 'Example Ltd', payTo: { bank: 'Example Bank', iban: 'CY17', swift: 'EXBKCY2N' } };

    const bill = billFromJson('bills/2026/x-1', json);

    expect(bill.payTo).toEqual({ bank: 'Example Bank', iban: 'CY17', swift: 'EXBKCY2N' });
  });
});

describe('billToJson', () => {
  it('with an account name, writes it in payTo', () => {
    const bill = billFromJson('bills/2026/x-1', { payTo: namedPayTo });

    const json = billToJson(bill);

    expect(json.payTo).toEqual(namedPayTo);
  });
});
