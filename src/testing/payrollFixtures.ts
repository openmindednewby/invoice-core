import type { LedgerLine } from '../bank/bankLine';
import { ledgerPath } from '../bank/bankPaths';
import { LineKind } from '../bank/LineKind';
import { toJson } from '../folder';
import { auditLine } from '../audit/auditFixtures';
import type { PayPlan } from '../payroll/payPlan';
import { PayRole } from '../payroll/PayRole';
import { SalaryPart } from '../payroll/SalaryPart';
import type { SalaryPaymentItem } from '../payroll/salaryPayments';
import type { InvoiceStorage } from '../storage';

export const ACCOUNT = 'SAMPLE-ACCOUNT';
export const NET_CENTS = 153466;
export const CONTRIBUTIONS_CENTS = 46534;
export const DIRECTOR_NET_CENTS = 177100;
export const DIRECTOR_CONTRIBUTIONS_CENTS = 53700;

export const EMPLOYEE: PayPlan = {
  id: 'employee-a', name: 'Employee A', role: PayRole.Employee, firstMonth: '2026-09', lastMonth: null,
  pay: { budgetCents: 2400000, months: 12 }, doubleMonths: ['2026-12'], holidayFundEnabled: false,
};

export const DIRECTOR: PayPlan = {
  id: 'director', name: 'Director', role: PayRole.Director, firstMonth: '2026-09', lastMonth: '2026-12',
  pay: { grossCents: 200000 }, doubleMonths: [], holidayFundEnabled: false,
};

/** A made-up bank line of the sample account. */
export function bankLine(key: string, amountCents: number, kind = LineKind.Salary, date = '2026-10-01'): LedgerLine {
  return { ...auditLine({ date, kind, amountCents }), key, account: ACCOUNT };
}

/** Stores the bank lines of the sample account. */
export async function storeLines(storage: InvoiceStorage, lines: readonly LedgerLine[]): Promise<void> {
  await storage.replace(ledgerPath(ACCOUNT), toJson(lines));
}

/** The net pay of one month as an item of a payment. */
export function netItem(personId: string, period: string, cents: number): SalaryPaymentItem {
  return { personId, period, part: SalaryPart.Net, cents };
}

/** The contributions of one month as an item of a payment. */
export function contributionsItem(personId: string, period: string, cents: number): SalaryPaymentItem {
  return { personId, period, part: SalaryPart.Contributions, cents };
}
