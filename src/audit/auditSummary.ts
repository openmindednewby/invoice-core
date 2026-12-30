import type { LedgerLine } from '../bank/bankLine';
import { LineKind } from '../bank/LineKind';
import { missingProof, needsProof } from '../bank/proof';
import { isSameLine } from '../payroll/salaryPayments';
import type { LinkedSalaryLine } from '../payroll/salaryPayments';
import { taxReserve } from '../tax/reserve';
import type { TaxReserve } from '../tax/reserve';
import type { PersonSalary } from '../tax/salariesCost';
import { totalsByCategory, totalsByKind, totalsByMethod } from './auditTotals';
import type { CategoryTotal, KindTotal, MethodTotal } from './auditTotals';

export interface ReservePlan {
  readonly plannedDividendsCents?: number;
  readonly plannedSalaryCents?: number;
  /** The salaries of the year, one per person; when it holds anyone, `plannedSalaryCents` is not used. */
  readonly salaries?: readonly PersonSalary[];
  /** Bank lines linked as salary payments; the linked cents are never an expense, the rest of the line stays one. */
  readonly salaryLines?: readonly LinkedSalaryLine[];
}

export interface ProofCoverage {
  readonly neededCount: number;
  readonly provenCount: number;
  readonly missing: LedgerLine[];
}

export interface AuditMonth {
  readonly month: string;
  readonly incomeCents: number;
  readonly expensesCents: number;
  readonly reserveToDateCents: number | null;
  readonly proof: ProofCoverage;
}

export interface AuditSummary {
  readonly year: number;
  readonly lineCount: number;
  readonly months: AuditMonth[];
  readonly byKind: KindTotal[];
  readonly byCategory: CategoryTotal[];
  readonly byMethod: MethodTotal[];
  readonly reserve: TaxReserve | null;
}

const MONTHS_IN_YEAR = 12;
const MONTH_DIGITS = 2;
const EXPENSE_KINDS = new Set<string>([LineKind.Expense, LineKind.BankFee]);

interface MonthMoney {
  readonly incomeCents: number;
  readonly expensesCents: number;
}

function expenseCents(line: LedgerLine, salaryLines: readonly LinkedSalaryLine[]): number {
  const linkedCents = salaryLines.find((salaryLine) => isSameLine(salaryLine, line))?.cents ?? 0;
  return -line.amountCents - Math.min(linkedCents, Math.max(0, -line.amountCents));
}

function moneyOf(lines: readonly LedgerLine[], salaryLines: readonly LinkedSalaryLine[] = []): MonthMoney {
  const incomeCents = lines.filter((line) => line.kind === LineKind.Income).reduce((total, line) => total + line.amountCents, 0);
  const expensesCents = lines.filter((line) => EXPENSE_KINDS.has(line.kind)).reduce((total, line) => total + expenseCents(line, salaryLines), 0);
  return { incomeCents, expensesCents };
}

function proofOf(lines: LedgerLine[], month: string): ProofCoverage {
  const missing = missingProof(lines, month);
  const neededCount = lines.filter(needsProof).length;
  return { neededCount, provenCount: neededCount - missing.length, missing };
}

function monthsOf(lines: LedgerLine[], year: number, { salaryLines, ...plan }: ReservePlan): AuditMonth[] {
  return Array.from({ length: MONTHS_IN_YEAR }, (_, index) => {
    const month = `${String(year)}-${String(index + 1).padStart(MONTH_DIGITS, '0')}`;
    const inMonth = lines.filter((line) => line.date.startsWith(`${month}-`));
    const toDate = moneyOf(lines.filter((line) => line.date.slice(0, month.length) <= month), salaryLines);
    const reserveToDate = taxReserve({ year, ...toDate, ...plan });
    return { month, ...moneyOf(inMonth, salaryLines), reserveToDateCents: reserveToDate === null ? null : reserveToDate.reserveCents, proof: proofOf(inMonth, month) };
  });
}

/** One year's audit numbers from ledger lines: months, totals by kind, category and payment method, and the reserve. */
export function auditSummary(lines: readonly LedgerLine[], year: number, plan: ReservePlan = {}): AuditSummary {
  const { salaryLines, ...planned } = plan;
  const yearLines = lines.filter((line) => line.date.startsWith(`${String(year)}-`));
  return {
    year,
    lineCount: yearLines.length,
    months: monthsOf(yearLines, year, plan),
    byKind: totalsByKind(yearLines),
    byCategory: totalsByCategory(yearLines),
    byMethod: totalsByMethod(yearLines),
    reserve: taxReserve({ year, ...moneyOf(yearLines, salaryLines), ...planned }),
  };
}
