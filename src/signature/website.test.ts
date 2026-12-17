import { describe, expect, it } from 'vitest';

import { companyShape } from '../schema';
import { InvoiceError } from '../types';
import { checkWebsite } from './website';

const REFUSAL = [{ path: 'company.website', message: 'must be a web address such as example.com' }];

function refusalOf(value: string): unknown {
  try {
    checkWebsite(value);
  } catch (error) {
    return error instanceof InvoiceError ? error.errors : error;
  }
  return 'accepted';
}

describe('checkWebsite AC-01', () => {
  it.each([
    ['example.com', 'https://example.com'],
    ['www.example.com', 'https://www.example.com'],
    ['https://example.com/x', 'https://example.com/x'],
    ['http://example.com', 'http://example.com'],
    ['  example.com  ', 'https://example.com'],
  ])('with %s, links to %s', (value, href) => {
    const linked = checkWebsite(value);

    expect(linked).toBe(href);
  });

  it.each([
    'example .com', 'ftp://example.com', 'javascript:alert(1)', 'JavaScript://example.com/%0aalert(1)',
    'mailto:a@example.com', 'example', '', 'https://', 'example.com/"><b>x</b>', 'data:text/html,<b>x</b>', '//example.com',
  ])('with %s, refuses with a plain message', (value) => {
    const refusal = refusalOf(value);

    expect(refusal).toEqual(REFUSAL);
  });
});

describe('companyShape AC-01', () => {
  it('with no website, has no website error', () => {
    const company = { name: 'N', regNo: 'R', vatNumber: 'V', bank: 'B', iban: 'I', bic: 'C', addressLines: [] };

    const errors = companyShape(company);

    expect(errors).toEqual([]);
  });

  it('with a website that is not a web address, refuses it', () => {
    const company = { name: 'N', regNo: 'R', vatNumber: 'V', bank: 'B', iban: 'I', bic: 'C', addressLines: [], website: 'not a site' };

    const errors = companyShape(company);

    expect(errors).toEqual(REFUSAL);
  });

  it('with a web address, accepts it', () => {
    const company = { name: 'N', regNo: 'R', vatNumber: 'V', bank: 'B', iban: 'I', bic: 'C', addressLines: [], website: 'example.com' };

    const errors = companyShape(company);

    expect(errors).toEqual([]);
  });

  it.each(['', '   '])('with a blank website %j, treats it as none', (website) => {
    const company = { name: 'N', regNo: 'R', vatNumber: 'V', bank: 'B', iban: 'I', bic: 'C', addressLines: [], website };

    const errors = companyShape(company);

    expect(errors).toEqual([]);
  });
});
