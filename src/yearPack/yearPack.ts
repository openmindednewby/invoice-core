import { createZip } from '@dloizides/utils/zip';
import type { ZipEntry } from '@dloizides/utils/zip';

import { bankProofPack } from '../bank/proofPack';
import { folderName } from '../bills/billExport';
import { csvText } from '../csvText';
import { readCategories } from '../expenses/categories';
import type { ExpenseCategory } from '../expenses/categories';
import { textCell } from '../exportCsv';
import { centsToAmount } from '../money';
import type { InvoiceStorage } from '../storage';
import { copyFiles } from '../zipFiles';
import type { CopiedFiles, FileCopy } from '../zipFiles';
import { coverageOf, coversMonth } from './packBank';
import type { PackAccount, StatementCoverage } from './packBank';
import { gapsOf, loadPackData } from './packData';
import type { PackData, PackLine } from './packData';
import { monthOf } from './packDocuments';
import { summaryXlsx } from './packSummary';

const MISSING_COLUMNS = ['problem', 'date', 'account', 'description', 'amount', 'file'];

export interface YearPackPreview {
  gapCount: number;
  coverage: StatementCoverage[];
}

export interface YearPackZip {
  fileName: string;
  bytes: Uint8Array;
  gapCount: number;
  missingFiles: string[];
}

function bankFolder(month: string, accountFolder: string): string {
  return `${month}/bank/${accountFolder}`;
}

function statementCopies(account: PackAccount, month: string): FileCopy[] {
  return account.statements.filter((statement) => coversMonth(statement, month))
    .map(({ path }) => ({ from: path, to: `${bankFolder(month, account.folder)}/${folderName(path)}` }));
}

function bankCsv({ folder }: PackAccount, month: string, lines: PackLine[], categories: ExpenseCategory[]): ZipEntry[] {
  const inPack = lines.filter(({ accountFolder }) => accountFolder === folder)
    .map(({ line }) => ({ ...line, statementFile: `${bankFolder(month, folder)}/${folderName(line.statementFile)}` }));
  const { fileName, csv } = bankProofPack(inPack, month, categories);
  return inPack.length === 0 ? [] : [{ path: `${bankFolder(month, folder)}/${fileName}`, bytes: new TextEncoder().encode(csv) }];
}

function missingCsv(month: string, lines: PackLine[], missing: string[]): ZipEntry[] {
  const gaps = gapsOf(lines).map(({ line }) => ['no-document', line.date, textCell(line.account), textCell(line.description), centsToAmount(line.amountCents), ''].join(','));
  const rows = [...gaps, ...missing.map((path) => ['missing-file', '', '', '', '', textCell(path)].join(','))];
  return rows.length === 0 ? [] : [{ path: `${month}/missing.csv`, bytes: new TextEncoder().encode(csvText(MISSING_COLUMNS, rows)) }];
}

async function monthFolder(storage: InvoiceStorage, data: PackData, month: string, categories: ExpenseCategory[]): Promise<CopiedFiles> {
  const lines = data.lines.filter(({ line }) => monthOf(line.date) === month);
  const copied = await copyFiles(storage, [
    ...data.documents.filter(({ date }) => monthOf(date) === month).flatMap(({ files }) => files),
    ...data.accounts.flatMap((account) => statementCopies(account, month)),
  ]);
  const lost = await copyFiles(storage, lines.flatMap(({ lostFiles }) => lostFiles).map((path) => ({ from: path, to: path })));
  const missing = [...new Set([...copied.missing, ...lost.missing])];
  return { entries: [...copied.entries, ...data.accounts.flatMap((account) => bankCsv(account, month, lines, categories)), ...missingCsv(month, lines, missing)], missing };
}

/** What the screen shows before saving: the lines with no document and the dates the statements cover. */
export async function yearPackPreview(storage: InvoiceStorage, year: string): Promise<YearPackPreview> {
  const data = await loadPackData(storage, year);
  return { gapCount: gapsOf(data.lines).length, coverage: coverageOf(data.accounts, year) };
}

/** One year's documents, bank lines and statements as a zip with a folder per month and a summary. */
export async function exportYearPack(storage: InvoiceStorage, year: string): Promise<YearPackZip> {
  const data = await loadPackData(storage, year);
  const categories = await readCategories(storage);
  const months = await Promise.all(data.months.map((month) => monthFolder(storage, data, month, categories)));
  const missingFiles = [...new Set([...months.flatMap(({ missing }) => missing), ...data.unreadable])];
  const summary = { path: `summary-${year}.xlsx`, bytes: summaryXlsx(data, categories, missingFiles) };
  return { fileName: `year-pack-${year}.zip`, bytes: createZip([summary, ...months.flatMap(({ entries }) => entries)]), gapCount: gapsOf(data.lines).length, missingFiles };
}
