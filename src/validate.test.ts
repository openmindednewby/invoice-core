import { describe, expect, it } from 'vitest';

import { checkRequest } from './parties';
import { clientJson, companyJson, makeStorage, REQUEST } from './testing/fixtures';
import type { Client, Company } from './types';
import { missingForFinal, validateRequest } from './validate';

const COMPANY = JSON.parse(companyJson()) as Company;
const CLIENT = JSON.parse(clientJson()) as Client;

describe('missingForFinal INV-TERMS-1', () => {
  it('with a client that has no payment terms, lists nothing missing', () => {
    const client = { ...CLIENT, paymentTermsDays: null };

    const errors = missingForFinal(COMPANY, client);

    expect(errors).toEqual([]);
  });
});

describe('checkRequest INV-NOVAT-1', () => {
  const noVat = { vatNumber: '', taxLines: [] };

  it('with a Cyprus 19% client that has no VAT number, accepts a final invoice', async () => {
    const storage = makeStorage({}, { ...noVat, vatRule: 'cy-domestic-19' });

    const parties = await checkRequest(storage, REQUEST);

    expect(parties.client.vatNumber).toBe('');
  });

  it.each([['cy-to-eu-b2b-services'], ['cy-exempt']])('with rule %s and no VAT number, refuses it', async (vatRule) => {
    const storage = makeStorage({}, { ...noVat, vatRule });

    const checking = checkRequest(storage, REQUEST);

    await expect(checking).rejects.toMatchObject({ errors: [{ path: 'client.vatNumber' }] });
  });

  it('when the invoice picks reverse charge over a 19% client, refuses a blank VAT number', async () => {
    const storage = makeStorage({}, { ...noVat, vatRule: 'cy-domestic-19' });

    const checking = checkRequest(storage, { ...REQUEST, vatRule: 'cy-to-eu-b2b-services' });

    await expect(checking).rejects.toMatchObject({ errors: [{ path: 'client.vatNumber' }] });
  });
});

describe('validateRequest INV-TERMS-1', () => {
  it.each([[null], [0], [45]])('with payment terms %s, accepts them', (days) => {
    const request = { ...REQUEST, paymentTermsDays: days };

    const errors = validateRequest(request);

    expect(errors).toEqual([]);
  });

  it.each([[-1], [1.5]])('with payment terms %s, refuses them', (days) => {
    const request = { ...REQUEST, paymentTermsDays: days };

    const errors = validateRequest(request);

    expect(errors.map((error) => error.path)).toEqual(['paymentTermsDays']);
  });
});
