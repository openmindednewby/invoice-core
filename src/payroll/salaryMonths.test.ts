import { describe, expect, it } from 'vitest';

import { ACCOUNT, CONTRIBUTIONS_CENTS, contributionsItem, EMPLOYEE, NET_CENTS, netItem } from '../testing/payrollFixtures';
import { payMonths } from './payMonths';
import { salaryMonths, salaryYearTotals } from './salaryMonths';
import type { SalaryPaymentItem, SalaryPayments } from './salaryPayments';
import { SalaryState } from './SalaryState';

const NET = netItem(EMPLOYEE.id, '2026-09', NET_CENTS);
const CONTRIBUTIONS = contributionsItem(EMPLOYEE.id, '2026-09', CONTRIBUTIONS_CENTS);
const LINE = { account: ACCOUNT, key: 'paid' };
const TODAY = '2026-10-01';

function paymentsOf(items: readonly SalaryPaymentItem[]): SalaryPayments {
  const [september] = payMonths(EMPLOYEE);
  return { entries: items.length === 0 ? [] : [{ ...LINE, items }], months: september === undefined ? [] : [{ ...september, personId: EMPLOYEE.id }] };
}

describe('salaryMonths', () => {
  it.each([
    ['nothing linked on its last day', [], '2026-09-30', SalaryState.Planned],
    ['nothing linked the day after it ends', [], TODAY, SalaryState.Due],
    ['only the net linked', [NET], TODAY, SalaryState.PartPaid],
    ['only the contributions linked', [CONTRIBUTIONS], TODAY, SalaryState.PartPaid],
    ['both linked but the net one cent short', [{ ...NET, cents: NET_CENTS - 1 }, CONTRIBUTIONS], TODAY, SalaryState.PartPaid],
    ['both linked', [NET, CONTRIBUTIONS], TODAY, SalaryState.Paid],
    ['both linked before it ends', [NET, CONTRIBUTIONS], '2026-09-25', SalaryState.Paid],
    ['only the payment of someone else', [{ ...NET, personId: 'director' }], TODAY, SalaryState.Due],
  ])('with %s, gives the month its state', (_case, items, today, state) => {
    const payments = paymentsOf(items);

    const [september] = salaryMonths(EMPLOYEE, { payments, lines: [LINE], today });

    expect(september?.state).toBe(state);
  });

  it('with the bank line gone, does not count the link and names the missing line', () => {
    const payments = paymentsOf([NET, CONTRIBUTIONS]);

    const [september] = salaryMonths(EMPLOYEE, { payments, lines: [{ account: 'OTHER', key: 'paid' }], today: TODAY });

    expect(september).toMatchObject({ state: SalaryState.Due, netPaidCents: 0, contributionsPaidCents: 0, missingLines: [LINE] });
  });

  it('with a month after the money is used up, gives it no state', () => {
    const payments = paymentsOf([]);

    const months = salaryMonths(EMPLOYEE, { payments, lines: [], today: '2028-01-01' });

    expect(months.map((month) => month.state).slice(-2)).toEqual([SalaryState.Due, null]);
  });
});

describe('salaryYearTotals', () => {
  it('with the net of September paid, splits the cost of 2026 in paid and unpaid', () => {
    const months = salaryMonths(EMPLOYEE, { payments: paymentsOf([NET]), lines: [LINE], today: TODAY });

    const totals = salaryYearTotals(months, 2026);

    expect(totals).toEqual({ costCents: 999999, paidCents: NET_CENTS, unpaidCents: 999999 - NET_CENTS });
  });

  it('with more linked than the net of the month, counts only the net as paid', () => {
    const months = salaryMonths(EMPLOYEE, { payments: paymentsOf([{ ...NET, cents: NET_CENTS + 500 }]), lines: [LINE], today: TODAY });

    const totals = salaryYearTotals(months, 2026);

    expect(totals.paidCents).toBe(NET_CENTS);
  });
});
