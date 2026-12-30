import { describe, expect, it } from 'vitest';

import type { LedgerLine } from '../bank/bankLine';
import { LineKind } from '../bank/LineKind';
import {
  ACCOUNT, bankLine, CONTRIBUTIONS_CENTS, contributionsItem, DIRECTOR, DIRECTOR_CONTRIBUTIONS_CENTS, DIRECTOR_NET_CENTS, EMPLOYEE, NET_CENTS, netItem,
} from '../testing/payrollFixtures';
import { payMonths } from './payMonths';
import type { PayPlan } from './payPlan';
import { salaryMonths } from './salaryMonths';
import type { SalaryPayments } from './salaryPayments';
import { salarySuggestions } from './salarySuggestions';
import type { SalarySuggestion } from './salarySuggestions';

const NONE: SalaryPayments = { entries: [], months: [] };
const TWIN: PayPlan = { ...DIRECTOR, id: 'twin', name: 'Twin' };

function suggest(plans: readonly PayPlan[], lines: readonly LedgerLine[], payments = NONE): SalarySuggestion[] {
  const people = plans.map((plan) => ({ personId: plan.id, months: salaryMonths(plan, { payments, lines, today: '2026-11-01' }) }));
  return salarySuggestions({ people, lines, payments });
}

describe('salarySuggestions', () => {
  it('with the exact net of several open months, suggests the oldest', () => {
    const lines = [bankLine('a', -NET_CENTS)];

    const suggestions = suggest([EMPLOYEE, DIRECTOR], lines);

    expect(suggestions).toEqual([{ line: { account: ACCOUNT, key: 'a' }, choices: [[netItem(EMPLOYEE.id, '2026-09', NET_CENTS)]] }]);
  });

  it('with two equal lines, suggests the oldest month for the earlier line and the next month for the later one', () => {
    const lines = [bankLine('late', -NET_CENTS, LineKind.Salary, '2026-10-30'), bankLine('early', -NET_CENTS, LineKind.Salary, '2026-09-30')];

    const suggestions = suggest([EMPLOYEE], lines);

    expect(suggestions.map(({ line, choices }) => [line.key, choices[0]?.[0]?.period])).toEqual([['early', '2026-09'], ['late', '2026-10']]);
  });

  it('with the oldest net already linked, suggests the next month and nothing for the linked line', () => {
    const [september] = payMonths(EMPLOYEE);
    const payments: SalaryPayments = {
      entries: [{ account: ACCOUNT, key: 'a', items: [netItem(EMPLOYEE.id, '2026-09', NET_CENTS)] }],
      months: september === undefined ? [] : [{ ...september, personId: EMPLOYEE.id }],
    };

    const suggestions = suggest([EMPLOYEE], [bankLine('a', -NET_CENTS), bankLine('b', -NET_CENTS)], payments);

    expect(suggestions.map(({ line, choices }) => [line.key, choices])).toEqual([['b', [[netItem(EMPLOYEE.id, '2026-10', NET_CENTS)]]]]);
  });

  it('with two people whose net is the same, gives both choices to ask about', () => {
    const lines = [bankLine('a', -DIRECTOR_NET_CENTS)];

    const suggestions = suggest([DIRECTOR, TWIN], lines);

    expect(suggestions[0]?.choices).toEqual([[netItem(DIRECTOR.id, '2026-09', DIRECTOR_NET_CENTS)], [netItem(TWIN.id, '2026-09', DIRECTOR_NET_CENTS)]]);
  });

  it.each([
    ['one person', CONTRIBUTIONS_CENTS, [contributionsItem(EMPLOYEE.id, '2026-09', CONTRIBUTIONS_CENTS)]],
    ['everyone', CONTRIBUTIONS_CENTS + DIRECTOR_CONTRIBUTIONS_CENTS, [
      contributionsItem(EMPLOYEE.id, '2026-09', CONTRIBUTIONS_CENTS), contributionsItem(DIRECTOR.id, '2026-09', DIRECTOR_CONTRIBUTIONS_CENTS),
    ]],
  ])('with a tax payment equal to the contributions of %s, suggests that month', (_case, cents, items) => {
    const lines = [bankLine('tax', -cents, LineKind.TaxPayment)];

    const suggestions = suggest([EMPLOYEE, DIRECTOR], lines);

    expect(suggestions.map(({ choices }) => choices)).toEqual([[items]]);
  });

  it.each([
    ['the day before the month starts', '2026-08-31', []],
    ['the day the month starts', '2026-09-01', ['2026-09']],
  ])('with a line dated %s, suggests only a month that has started', (_case, date, periods) => {
    const lines = [bankLine('a', -NET_CENTS, LineKind.Salary, date)];

    const suggestions = suggest([EMPLOYEE], lines);

    expect(suggestions.flatMap(({ choices }) => choices.flat()).map((item) => item.period)).toEqual(periods);
  });

  it.each([
    ['one cent less than the net', bankLine('a', -NET_CENTS + 1)],
    ['the net as an expense', bankLine('a', -NET_CENTS, LineKind.Expense)],
    ['the net as a tax payment', bankLine('a', -NET_CENTS, LineKind.TaxPayment)],
    ['the net coming in', bankLine('a', NET_CENTS)],
  ])('with %s, suggests nothing', (_case, line) => {
    const lines = [line];

    const suggestions = suggest([EMPLOYEE], lines);

    expect(suggestions).toEqual([]);
  });
});
