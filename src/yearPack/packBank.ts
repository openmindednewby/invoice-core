import type { LedgerLine } from '../bank/bankLine';
import { STATEMENTS_DIR } from '../bank/bankPaths';
import { listBankAccounts, readLedger } from '../bank/ledgerStore';
import { isOsFile } from '../folder';
import { addDays } from '../period';
import type { InvoiceStorage } from '../storage';
import { monthOf } from './packDocuments';

const PERIOD_NAME = /\/(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})\.[^./]+$/;

export interface DateRange {
  from: string;
  to: string;
}

export interface StatementCoverage {
  account: string;
  ranges: DateRange[];
}

export interface PackStatement {
  path: string;
  period: DateRange;
  lineMonths: string[];
}

export interface PackAccount {
  folder: string;
  account: string;
  lines: LedgerLine[];
  statements: PackStatement[];
}

function statementOf(path: string, lines: LedgerLine[]): PackStatement[] {
  const dates = lines.filter((line) => line.statementFile === path).map((line) => line.date);
  const [, from = dates[0], to = dates[dates.length - 1]] = PERIOD_NAME.exec(path) ?? [];
  return from === undefined || to === undefined ? [] : [{ path, period: { from, to }, lineMonths: dates.map(monthOf) }];
}

async function loadAccount(storage: InvoiceStorage, folder: string): Promise<PackAccount> {
  const lines = (await readLedger(storage, folder)).sort((a, b) => a.date.localeCompare(b.date));
  const kept = (await storage.list(`${STATEMENTS_DIR}/${folder}`)).filter((name) => !isOsFile(name)).map((name) => `${STATEMENTS_DIR}/${folder}/${name}`);
  const paths = [...new Set([...kept, ...lines.map((line) => line.statementFile)])].filter((path) => path !== '');
  return { folder, account: lines[0]?.account ?? folder, lines, statements: paths.flatMap((path) => statementOf(path, lines)) };
}

/** Every bank account with its lines, oldest first, and its original statements. */
export async function loadAccounts(storage: InvoiceStorage): Promise<PackAccount[]> {
  return Promise.all((await listBankAccounts(storage)).map((folder) => loadAccount(storage, folder)));
}

/** Whether a statement covers any day of a YYYY-MM month. */
export function coversMonth({ period, lineMonths }: PackStatement, month: string): boolean {
  return (monthOf(period.from) <= month && month <= monthOf(period.to)) || lineMonths.includes(month);
}

function joined(ranges: DateRange[]): DateRange[] {
  return [...ranges].sort((a, b) => a.from.localeCompare(b.from)).reduce<DateRange[]>((done, range) => {
    const last = done[done.length - 1];
    if (last === undefined || range.from > addDays(last.to, 1)) {
      return [...done, range];
    }
    return [...done.slice(0, -1), { from: last.from, to: range.to > last.to ? range.to : last.to }];
  }, []);
}

/** The dates of one year that each account's statements cover, with touching periods joined. */
export function coverageOf(accounts: readonly PackAccount[], year: string): StatementCoverage[] {
  const first = `${year}-01-01`;
  const last = `${year}-12-31`;
  return accounts.map(({ account, statements }) => {
    const inYear = statements.map(({ period }) => period).filter(({ from, to }) => from <= last && to >= first)
      .map(({ from, to }) => ({ from: from < first ? first : from, to: to > last ? last : to }));
    return { account, ranges: joined(inYear) };
  }).filter(({ ranges }) => ranges.length > 0);
}
