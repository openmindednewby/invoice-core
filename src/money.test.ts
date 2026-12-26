import { describe, expect, it } from 'vitest';

import { computeTotals } from './lines';
import { formatCents, formatDecimal, toCents, vatCents } from './money';

describe('toCents AC-12', () => {
  it('with 0.10 and 0.20, adds to exactly 30 cents', () => {
    const sum = (toCents('0.10') ?? 0) + (toCents('0.20') ?? 0);

    expect(sum).toBe(30);
  });

  it('with three decimals, returns null', () => {
    const result = toCents('1.999');

    expect(result).toBeNull();
  });
});

describe('formatCents AC-12', () => {
  it('with thousands and small cents, uses the Greek format', () => {
    const formatted = [formatCents(295200), formatCents(5)];

    expect(formatted).toEqual(['2.952,00', '0,05']);
  });
});

describe('formatDecimal D-IR3-1', () => {
  it.each([['2', 0, '2'], ['1240', 0, '1.240'], ['0.125', 0, '0,125'], ['8.5', 2, '8,50'], ['0.125', 2, '0,125']])('with %s and at least %i decimals, gives %s', (text, minDecimals, expected) => {
    const formatted = formatDecimal(text, minDecimals);

    expect(formatted).toBe(expected);
  });

  it.each(['', 'abc', '-1', '1,5', '2.'])('with the malformed "%s", returns null', (text) => {
    const formatted = formatDecimal(text);

    expect(formatted).toBeNull();
  });
});

describe('computeTotals AC-12', () => {
  it('with a 19% rate, rounds VAT half up in whole cents', () => {
    const lines = [{ description: 'x', cents: 123450 }];

    const totals = computeTotals(lines, 19);

    expect(vatCents(123450, 19)).toBe(23456);
    expect(totals).toEqual({ netCents: 123450, vatCents: 23456, totalCents: 146906 });
  });
});

describe('formatCents with a negative amount', () => {
  it('with -40.50, puts one sign in front of the whole amount', () => {
    const cents = -4050;

    const text = formatCents(cents);

    expect(text).toBe('-40,50');
  });

  it('with thousands, groups them after the sign', () => {
    const cents = -295250;

    const text = formatCents(cents);

    expect(text).toBe('-2.952,50');
  });
});
