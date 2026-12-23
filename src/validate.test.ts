import { describe, expect, it } from 'vitest';

import { clientJson, companyJson, REQUEST } from './testing/fixtures';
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
