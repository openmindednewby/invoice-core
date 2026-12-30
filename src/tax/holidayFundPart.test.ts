import { describe, expect, it } from 'vitest';

import { PayRole } from '../payroll/PayRole';
import { normalPayMonth } from '../payroll/payMonths';
import { DIRECTOR as PLAN } from '../testing/payrollFixtures';
import { taxReserve } from './reserve';
import type { PersonSalary } from './salariesCost';

const EUR = 100;
const DIRECTOR: PersonSalary = { grossCents: 6000 * EUR, role: PayRole.Director, holidayFundEnabled: true };
const EMPLOYEE: PersonSalary = { ...DIRECTOR, role: PayRole.Employee };

function employerCentsOf(...salaries: readonly PersonSalary[]): number | undefined {
  return taxReserve({ year: 2026, salaries })?.employerContributionsCents;
}

describe('taxReserve with a part of the gross in the holiday fund', () => {
  it('with November 2,000 in the fund and December 4,000 not, adds 160 of fund to the 924 of the others, as the months do', () => {
    const november = normalPayMonth({ ...PLAN, pay: { grossCents: 2000 * EUR }, holidayFundEnabled: true }, '2026-11');
    const december = normalPayMonth({ ...PLAN, pay: { grossCents: 4000 * EUR }, holidayFundEnabled: false }, '2026-12');

    const employerCents = employerCentsOf({ ...DIRECTOR, holidayFundGrossCents: 2000 * EUR });

    expect(employerCents).toBe((924 + 160) * EUR);
    expect(employerCents).toBe(november.employerCents + december.employerCents);
  });

  it.each([[true, 924 + 480], [false, 924]])('without the part and the flag %s, gives %d as before', (holidayFundEnabled, expectedEur) => {
    const salary = { ...DIRECTOR, holidayFundEnabled };

    const employerCents = employerCentsOf(salary);

    expect(employerCents).toBe(expectedEur * EUR);
  });

  it.each([[6000 * EUR, true], [0, false]])('with a part of %d cents, gives the whole reserve of the flag %s', (holidayFundGrossCents, holidayFundEnabled) => {
    const salaries = [{ ...DIRECTOR, holidayFundEnabled: !holidayFundEnabled, holidayFundGrossCents }];

    const reserve = taxReserve({ year: 2026, salaries });

    expect(reserve).toEqual(taxReserve({ year: 2026, salaries: [{ ...DIRECTOR, holidayFundEnabled }] }));
  });

  it('with two people, uses the part of each alone', () => {
    const salaries = [{ ...DIRECTOR, holidayFundGrossCents: 2000 * EUR }, { ...EMPLOYEE, holidayFundGrossCents: 1000 * EUR }];

    const employerCents = employerCentsOf(...salaries);

    expect(employerCents).toBe((2 * 924 + 160 + 80) * EUR);
  });

  it('with 80,000 of 100,000 in the fund, caps the part at 68,904', () => {
    const salary = { ...DIRECTOR, grossCents: 100000 * EUR, holidayFundEnabled: false, holidayFundGrossCents: 80000 * EUR };

    const employerCents = employerCentsOf(salary);

    expect(employerCents).toBe(606355 + 82685 + 34452 + 551232 + 200000 + 290000);
  });

  it.each([-1, 6000 * EUR + 1])('with a part of %d cents of a 6,000 gross, refuses the salaries', (holidayFundGrossCents) => {
    const salaries = [EMPLOYEE, { ...DIRECTOR, holidayFundGrossCents }];

    const act = (): unknown => taxReserve({ year: 2026, salaries });

    expect(act).toThrow('salaries: the part with the holiday fund must be from 0 to the gross');
  });
});
