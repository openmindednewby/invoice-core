import { describe, expect, it } from 'vitest';

import { Cadence } from './Cadence';
import { addMonthsToDate, addMonthsToPeriod, cadenceMonths, shiftPeriodText } from './recurringPeriod';

describe('addMonthsToPeriod', () => {
  it('with a month crossing a year end, moves into the next year', () => {
    const period = '2030-11';

    const shifted = addMonthsToPeriod(period, 3);

    expect(shifted).toBe('2031-02');
  });
});

describe('addMonthsToDate', () => {
  it('with a day past the end of the target month, clamps to its last day', () => {
    const date = '2031-01-31';

    const shifted = addMonthsToDate(date, 1);

    expect(shifted).toBe('2031-02-28');
  });
});

describe('cadenceMonths', () => {
  it('with each cadence, returns 1, 3 and 12 months', () => {
    const cadences = [Cadence.Monthly, Cadence.Quarterly, Cadence.Yearly];

    const months = cadences.map(cadenceMonths);

    expect(months).toEqual([1, 3, 12]);
  });
});

describe('shiftPeriodText', () => {
  it('with an English month and year, moves it forward', () => {
    const text = 'Consulting for March 2026';

    const shifted = shiftPeriodText(text, 1);

    expect(shifted).toBe('Consulting for April 2026');
  });

  it('with a Greek accusative month crossing a year end, keeps the case and moves the year', () => {
    const text = 'Υπηρεσίες για Δεκέμβριο 2030';

    const shifted = shiftPeriodText(text, 1);

    expect(shifted).toBe('Υπηρεσίες για Ιανουάριο 2031');
  });

  it('with a Greek nominative month, keeps the nominative form', () => {
    const text = 'Μάρτιος 2030';

    const shifted = shiftPeriodText(text, 3);

    expect(shifted).toBe('Ιούνιος 2030');
  });

  it('with no month and year in the text, returns it unchanged', () => {
    const text = 'Setup fee';

    const shifted = shiftPeriodText(text, 1);

    expect(shifted).toBe('Setup fee');
  });
});
