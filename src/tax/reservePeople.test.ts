import { describe, expect, it } from 'vitest';

import { auditLine } from '../audit/auditFixtures';
import { auditSummary } from '../audit/auditSummary';
import { LineKind } from '../bank/LineKind';
import { PayRole } from '../payroll/PayRole';
import { taxReserve } from './reserve';
import type { PersonSalary } from './salariesCost';

const EUR = 100;
const DIRECTOR: PersonSalary = { grossCents: 20000 * EUR, role: PayRole.Director, holidayFundEnabled: true };
const EMPLOYEE: PersonSalary = { ...DIRECTOR, role: PayRole.Employee };
const INCOME = auditLine({ date: '2026-01-10', kind: LineKind.Income, amountCents: 100000 * EUR });

describe('taxReserve with people', () => {
  it('with two people of 20,000 each, taxes each alone under the 22,000 tax-free band', () => {
    const salaries = [DIRECTOR, EMPLOYEE];

    const reserve = taxReserve({ year: 2026, incomeCents: 100000 * EUR, salaries });

    expect(reserve).toMatchObject({
      salaryWithheldCents: 2 * (1760 + 530) * EUR, employerContributionsCents: 2 * 4680 * EUR, taxableProfitCents: (100000 - 40000 - 9360) * EUR,
    });
  });

  it('with two people of 60,000 each, applies the insurable cap to each alone', () => {
    const salaries = [DIRECTOR, EMPLOYEE].map((person) => ({ ...person, grossCents: 60000 * EUR }));

    const reserve = taxReserve({ year: 2026, salaries });

    expect(reserve?.employerContributionsCents).toBe(2 * 14040 * EUR);
  });

  it('with the holiday fund off for one person, leaves out only the 8% of that person', () => {
    const salaries = [DIRECTOR, { ...EMPLOYEE, holidayFundEnabled: false }];

    const reserve = taxReserve({ year: 2026, salaries });

    expect(reserve?.employerContributionsCents).toBe((4680 + 3080) * EUR);
  });

  it('with an employee of 170,000 and a dividend, takes the GESY room from the director only', () => {
    const salaries = [DIRECTOR, { ...EMPLOYEE, grossCents: 170000 * EUR }];

    const reserve = taxReserve({ year: 2026, plannedDividendsCents: 20000 * EUR, salaries });

    expect(reserve?.dividendCostCents).toBe((1000 + 530) * EUR);
  });

  it('with an empty list, gives the numbers of the typed yearly salary', () => {
    const input = { year: 2026, incomeCents: 100000 * EUR, plannedSalaryCents: 30000 * EUR };

    const reserve = taxReserve({ ...input, salaries: [] });

    expect(reserve).toEqual(taxReserve(input));
  });

  it('with people and a typed yearly salary, counts only the people', () => {
    const salaries = [DIRECTOR];

    const reserve = taxReserve({ year: 2026, plannedSalaryCents: 30000 * EUR, salaries });

    expect(reserve).toEqual(taxReserve({ year: 2026, salaries }));
  });

  it('with a negative salary, refuses the input', () => {
    const salaries = [{ ...DIRECTOR, grossCents: -1 }];

    const act = (): unknown => taxReserve({ year: 2026, salaries });

    expect(act).toThrow('salaries: must not be negative');
  });
});

describe('auditSummary with people', () => {
  it.each([LineKind.Salary, LineKind.Expense])('with a paid salary filed as %s, takes it from safe to spend only once', (kind) => {
    const paid = auditLine({ date: '2026-02-01', kind, amountCents: -1500 * EUR });
    const salaries = [DIRECTOR];

    const summary = auditSummary([INCOME, paid], 2026, { salaries, salaryLines: [{ ...paid, cents: 1500 * EUR }] });

    expect(summary.reserve?.safeToSpendCents).toBe((100000 - 20000 - 4680 - 11298) * EUR);
    expect(summary.months.map((month) => month.expensesCents)).toEqual(Array.from({ length: 12 }, () => 0));
  });

  it('with 1,534.66 of a 5,000.00 expense line linked, keeps the other 3,465.34 as an expense', () => {
    const expense = auditLine({ date: '2026-02-01', kind: LineKind.Expense, amountCents: -500000 });

    const summary = auditSummary([INCOME, expense], 2026, { salaryLines: [{ account: expense.account, key: expense.key, cents: 153466 }] });

    expect([summary.months[1]?.expensesCents, summary.reserve?.taxableProfitCents]).toEqual([346534, 100000 * EUR - 346534]);
  });

  it('with an expense that has the key of a salary line in another account, still counts it', () => {
    const expense = auditLine({ date: '2026-02-01', kind: LineKind.Expense, amountCents: -1500 * EUR });

    const summary = auditSummary([INCOME, expense], 2026, { salaryLines: [{ account: 'OTHER', key: expense.key, cents: 1500 * EUR }] });

    expect(summary.months[1]?.expensesCents).toBe(1500 * EUR);
  });
});
