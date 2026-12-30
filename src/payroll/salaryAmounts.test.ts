import { describe, expect, it } from 'vitest';

import { ACCOUNT, CONTRIBUTIONS_CENTS, contributionsItem, DIRECTOR, DIRECTOR_CONTRIBUTIONS_CENTS, DIRECTOR_NET_CENTS, EMPLOYEE, NET_CENTS, netItem } from '../testing/payrollFixtures';
import { salaryMonthAmounts, salaryMonths, salaryYearTotals } from './salaryMonths';
import type { SalaryMonth } from './salaryMonths';
import type { SalaryPaymentItem } from './salaryPayments';

const LINE = { account: ACCOUNT, key: 'paid' };
const TODAY = '2026-10-01';
const COST_CENTS = NET_CENTS + CONTRIBUTIONS_CENTS;
const DIRECTOR_COST_CENTS = DIRECTOR_NET_CENTS + DIRECTOR_CONTRIBUTIONS_CENTS;

function monthsOf(items: readonly SalaryPaymentItem[], plan = EMPLOYEE): SalaryMonth[] {
  return salaryMonths(plan, { payments: { entries: items.length === 0 ? [] : [{ ...LINE, items }], months: [] }, lines: [LINE], today: TODAY });
}

function september(items: readonly SalaryPaymentItem[]): SalaryMonth {
  const [first] = monthsOf(items);
  if (first === undefined) {
    throw new Error('no first month');
  }
  return first;
}

describe('salaryMonthAmounts', () => {
  it('with 500.00 of the net paid, splits each part in paid and open', () => {
    const month = september([netItem(EMPLOYEE.id, '2026-09', 50000)]);

    const amounts = salaryMonthAmounts(month, TODAY);

    expect(amounts).toEqual({
      net: { amountCents: NET_CENTS, paidCents: 50000, openCents: NET_CENTS - 50000, overCents: 0 },
      contributions: { amountCents: CONTRIBUTIONS_CENTS, paidCents: 0, openCents: CONTRIBUTIONS_CENTS, overCents: 0 },
      paidCents: 50000, openCents: COST_CENTS - 50000, dueCents: COST_CENTS - 50000, paidShare: 50000 / COST_CENTS,
    });
  });

  it('with 5.00 more linked than the net, counts the net as paid and names the 5.00', () => {
    const month = september([netItem(EMPLOYEE.id, '2026-09', NET_CENTS + 500)]);

    const { net, openCents } = salaryMonthAmounts(month, TODAY);

    expect(net).toEqual({ amountCents: NET_CENTS, paidCents: NET_CENTS, openCents: 0, overCents: 500 });
    expect(openCents).toBe(CONTRIBUTIONS_CENTS);
  });

  it.each([
    ['its last day', '2026-09-30', 0],
    ['the day after it ends', '2026-10-01', COST_CENTS],
  ])('with an unpaid month on %s, is due only once it has ended', (_case, today, dueCents) => {
    const month = september([]);

    const amounts = salaryMonthAmounts(month, today);

    expect(amounts).toMatchObject({ openCents: COST_CENTS, dueCents });
  });

  it('with a month after the money is used up, has nothing to pay', () => {
    const withoutPay = monthsOf([]).filter(({ grossCents }) => grossCents === 0);

    const amounts = withoutPay.map((month) => salaryMonthAmounts(month, '2030-01-01'));

    expect(amounts).toHaveLength(1);
    expect(amounts[0]).toMatchObject({ paidCents: 0, openCents: 0, dueCents: 0, paidShare: 0 });
  });
});

describe('salaryYearTotals with today', () => {
  it('with the months of two people, adds everyone and what is due', () => {
    const items = [netItem(EMPLOYEE.id, '2026-09', NET_CENTS), contributionsItem(DIRECTOR.id, '2026-09', DIRECTOR_CONTRIBUTIONS_CENTS)];
    const everyone = [EMPLOYEE, DIRECTOR].flatMap((plan) => monthsOf(items, plan));
    const costCents = 999999 + 4 * DIRECTOR_COST_CENTS;
    const paidCents = NET_CENTS + DIRECTOR_CONTRIBUTIONS_CENTS;

    const totals = salaryYearTotals(everyone, 2026, TODAY);

    expect(totals).toEqual({ costCents, paidCents, unpaidCents: costCents - paidCents, dueCents: CONTRIBUTIONS_CENTS + DIRECTOR_NET_CENTS });
  });

  it('with no year, adds the months of every year', () => {
    const months = monthsOf([]);

    const totals = salaryYearTotals(months, null, '2027-02-01');

    expect(totals).toEqual({ costCents: 2400000, paidCents: 0, unpaidCents: 2400000, dueCents: 999999 + 200000 });
  });

  it('with the year after the due months, has nothing due', () => {
    const totals = salaryYearTotals(monthsOf([]), 2027, TODAY);

    expect(totals.dueCents).toBe(0);
  });
});
