import type { LedgerLine } from '../bank/bankLine';
import { STATEMENTS_DIR } from '../bank/bankPaths';
import { listBankAccounts, readLedger } from '../bank/ledgerStore';
import { readStatementImports } from '../bank/statementImports';
import { isOsFile } from '../folder';
import { addDays } from '../period';
import { addMonthsToPeriod } from '../recurring/recurringPeriod';
import type { InvoiceStorage } from '../storage';
import { isRealDate } from '../validate';
import { MonthCoverage } from './MonthCoverage';
import { monthOf } from './packDocuments';

const MONTHS_IN_YEAR = 12;
const PERIOD_NAME = /\/(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})(?:-\d+)?\.[^./]+$/;

export interface DateRange {
  from: string;
  to: string;
}

export interface StatementCoverage {
  account: string;
  ranges: DateRange[];
  uncovered: DateRange[];
  lastLineDate: string | null;
}

export interface PackStatement {
  path: string;
  period: DateRange;
  coveredTo: string;
  lineMonths: string[];
}

export interface PackAccount {
  folder: string;
  account: string;
  lines: LedgerLine[];
  statements: PackStatement[];
  undated: string[];
}

function earlier(a: string, b: string): string {
  return a < b ? a : b;
}

function later(a: string, b: string): string {
  return a > b ? a : b;
}

function namedPeriod(path: string): DateRange | null {
  const [, from = '', to = ''] = PERIOD_NAME.exec(path) ?? [];
  return isRealDate(from) && isRealDate(to) && from <= to ? { from, to } : null;
}

function statementOf(path: string, lines: LedgerLine[], knownTo: string | undefined): PackStatement | null {
  const dates = lines.filter((line) => line.statementFile === path).map((line) => line.date);
  const [first] = dates;
  const last = dates[dates.length - 1];
  const period = namedPeriod(path) ?? (first === undefined || last === undefined ? null : { from: first, to: last });
  if (period === null) {
    return null;
  }
  return { path, period, coveredTo: earlier(period.to, knownTo ?? last ?? ''), lineMonths: dates.map(monthOf) };
}

async function loadAccount(storage: InvoiceStorage, folder: string, today: string): Promise<PackAccount> {
  const lines = (await readLedger(storage, folder)).sort((a, b) => a.date.localeCompare(b.date));
  const kept = (await storage.list(`${STATEMENTS_DIR}/${folder}`)).filter((name) => !isOsFile(name)).map((name) => `${STATEMENTS_DIR}/${folder}/${name}`);
  const paths = [...new Set([...kept, ...lines.map((line) => line.statementFile)])].filter((path) => path !== '');
  const importDays = new Map((await readStatementImports(storage, folder)).map(({ file, importedOn }) => [file, earlier(importedOn, today)]));
  const read = paths.map((path) => ({ path, statement: statementOf(path, lines, importDays.get(path)) }));
  return {
    folder, account: lines[0]?.account ?? folder, lines, statements: read.flatMap(({ statement }) => statement ?? []),
    undated: read.filter(({ statement }) => statement === null).map(({ path }) => path),
  };
}

/** Every bank account with lines or statements: its lines, oldest first, and its original statements. */
export async function loadAccounts(storage: InvoiceStorage, today: string): Promise<PackAccount[]> {
  const withStatements = (await storage.list(STATEMENTS_DIR)).filter((name) => !name.includes('.') && !isOsFile(name));
  const folders = [...new Set([...(await listBankAccounts(storage)), ...withStatements])].sort((a, b) => a.localeCompare(b));
  return Promise.all(folders.map((folder) => loadAccount(storage, folder, today)));
}

/** Whether a statement covers any day of a YYYY-MM month. */
export function coversMonth({ period, lineMonths }: PackStatement, month: string): boolean {
  return (monthOf(period.from) <= month && month <= monthOf(period.to)) || lineMonths.includes(month);
}

/** The twelve YYYY-MM months of a year. */
export function monthsOfYear(year: string): string[] {
  return Array.from({ length: MONTHS_IN_YEAR }, (_, index) => `${year}-${String(index + 1).padStart(2, '0')}`);
}

/** The months of statements that cover none of the months already in the pack. */
export function quietMonths(accounts: readonly PackAccount[], months: string[], year: string): string[] {
  const ofYear = monthsOfYear(year);
  return accounts.flatMap(({ statements }) => statements).filter((statement) => !months.some((month) => coversMonth(statement, month)))
    .flatMap((statement) => ofYear.filter((month) => coversMonth(statement, month)));
}

function joined(ranges: DateRange[]): DateRange[] {
  return [...ranges].sort((a, b) => a.from.localeCompare(b.from)).reduce<DateRange[]>((done, range) => {
    const last = done[done.length - 1];
    if (last === undefined || range.from > addDays(last.to, 1)) {
      return [...done, range];
    }
    return [...done.slice(0, -1), { from: last.from, to: later(range.to, last.to) }];
  }, []);
}

function within(ranges: DateRange[], first: string, last: string): DateRange[] {
  return ranges.map(({ from, to }) => ({ from: later(from, first), to: earlier(to, last) })).filter(({ from, to }) => from <= to);
}

function holesIn(covered: DateRange[], first: string, last: string): DateRange[] {
  const starts = [first, ...covered.map(({ to }) => addDays(to, 1))];
  const ends = [...covered.map(({ from }) => addDays(from, -1)), last];
  return within(starts.map((from, index) => ({ from, to: ends[index] ?? last })), first, last);
}

/** The dates of one year, up to today, that each account's statements cover and do not cover. */
export function coverageOf(accounts: readonly PackAccount[], year: string, today: string): StatementCoverage[] {
  const firstDay = `${year}-01-01`;
  const lastDay = `${year}-12-31`;
  return accounts.map(({ account, lines, statements }) => {
    const ranges = joined(within(statements.map(({ period, coveredTo }) => ({ from: period.from, to: coveredTo })), firstDay, lastDay));
    const firstLine = lines[0]?.date;
    const uncovered = firstLine === undefined ? [] : holesIn(ranges, later(firstLine, firstDay), earlier(today, lastDay));
    return { account, ranges, uncovered, lastLineDate: lines[lines.length - 1]?.date ?? null };
  });
}

function startOf({ lines, statements }: PackAccount): string | undefined {
  return lines[0]?.date ?? statements.map(({ period }) => period.from).sort((a, b) => a.localeCompare(b))[0];
}

function coverageBetween(ranges: DateRange[], first: string, last: string): MonthCoverage {
  const covered = within(ranges, first, last);
  if (covered.length === 0) {
    return MonthCoverage.None;
  }
  return holesIn(covered, first, last).length === 0 ? MonthCoverage.Full : MonthCoverage.Partly;
}

function coverageOfStarted(found: Set<MonthCoverage>, isOver: boolean): MonthCoverage {
  const [only = MonthCoverage.None] = found;
  if (found.size > 1) {
    return MonthCoverage.Partly;
  }
  return only === MonthCoverage.Full && !isOver ? MonthCoverage.SoFar : only;
}

/** Whether statements cover a month up to today, for each account from its first bank line on. */
export function monthCoverage(accounts: readonly PackAccount[], coverage: readonly StatementCoverage[], month: string, today: string): MonthCoverage {
  const first = `${month}-01`;
  if (first > today) {
    return MonthCoverage.NotYet;
  }
  const monthEnd = addDays(`${addMonthsToPeriod(month, 1)}-01`, -1);
  const last = earlier(monthEnd, today);
  const rangesOf = new Map(coverage.map(({ account, ranges }) => [account, ranges]));
  const started = accounts.flatMap((account) => {
    const start = startOf(account);
    return start === undefined || start > last ? [] : [coverageBetween(rangesOf.get(account.account) ?? [], later(start, first), last)];
  });
  if (started.length === 0 && accounts.some(({ lines }) => lines.length > 0)) {
    return MonthCoverage.BeforeFirstLine;
  }
  return coverageOfStarted(new Set(started), monthEnd <= today);
}
