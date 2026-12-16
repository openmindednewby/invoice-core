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
import { coversMonth } from './packBank';
import type { PackAccount, StatementCoverage } from './packBank';
import { loadPackData } from './packData';
import type { PackData, PackLine } from './packData';
import { monthOf } from './packDocuments';
import { gapsOf } from './packGaps';
import type { PackGap } from './packGaps';
import { personalList } from './packPersonal';
import { summaryXlsx } from './packSummary';

const MISSING_COLUMNS = ['problem', 'date', 'account', 'description', 'amount', 'currency', 'file'];
const UNDATED_DIR = 'undated-statements';

export interface YearPackPreview {
  gapCount: number;
  missingFiles: string[];
  coverage: StatementCoverage[];
}

export interface YearPackZip {
  fileName: string;
  bytes: Uint8Array;
  gapCount: number;
  missingFiles: string[];
}

interface PackContent {
  data: PackData;
  entries: ZipEntry[];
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

function gapRow({ reason, date, account, description, amountCents, currency, file }: PackGap): string {
  return [reason, date, textCell(account), textCell(description), centsToAmount(amountCents), textCell(currency), textCell(file)].join(',');
}

function missingCsv(month: string, gaps: PackGap[], missing: string[]): ZipEntry[] {
  const rows = [...gaps.map(gapRow), ...missing.map((path) => ['missing-file', '', '', '', '', '', textCell(path)].join(','))];
  return rows.length === 0 ? [] : [{ path: `${month}/missing.csv`, bytes: new TextEncoder().encode(csvText(MISSING_COLUMNS, rows)) }];
}

async function monthFolder(storage: InvoiceStorage, data: PackData, month: string, categories: ExpenseCategory[]): Promise<CopiedFiles> {
  const lines = data.lines.filter(({ line }) => monthOf(line.date) === month);
  const copied = await copyFiles(storage, [
    ...data.documents.filter(({ date }) => monthOf(date) === month).flatMap(({ files }) => files),
    ...data.accounts.flatMap((account) => statementCopies(account, month)),
  ]);
  const checked = await copyFiles(storage, lines.flatMap(({ filesToCheck }) => filesToCheck).map((path) => ({ from: path, to: path })));
  const missing = [...new Set([...copied.missing, ...checked.missing])];
  const gaps = gapsOf(data).filter(({ date }) => monthOf(date) === month);
  return { entries: [...copied.entries, ...data.accounts.flatMap((account) => bankCsv(account, month, lines, categories)), ...missingCsv(month, gaps, missing)], missing };
}

function undatedCopies(accounts: PackAccount[]): Array<FileCopy & { account: string }> {
  return accounts.flatMap(({ account, folder, undated }) => undated.map((path) => ({ account, from: path, to: `${UNDATED_DIR}/${folder}/${folderName(path)}` })));
}

async function packContent(storage: InvoiceStorage, year: string, today: string): Promise<PackContent> {
  const data = await loadPackData(storage, year, today);
  const categories = await readCategories(storage);
  const months = await Promise.all(data.months.map((month) => monthFolder(storage, data, month, categories)));
  const undatedFiles = undatedCopies(data.accounts);
  const undated = await copyFiles(storage, undatedFiles);
  const missingFiles = [...new Set([...months.flatMap(({ missing }) => missing), ...undated.missing, ...data.unreadable])];
  const summary = { path: `summary-${year}.xlsx`, bytes: summaryXlsx(data, categories, missingFiles, undatedFiles.map(({ account, to }) => ({ account, path: to }))) };
  return {
    data, entries: [summary, ...(await personalList(storage, data)), ...months.flatMap(({ entries }) => entries), ...undated.entries], gapCount: gapsOf(data).length + missingFiles.length, missingFiles,
  };
}

/** What the screen shows before saving: the gaps the pack will name, the missing files and the covered dates. */
export async function yearPackPreview(storage: InvoiceStorage, year: string, today: string): Promise<YearPackPreview> {
  const { data, gapCount, missingFiles } = await packContent(storage, year, today);
  return { gapCount, missingFiles, coverage: data.coverage };
}

/** One year's documents, bank lines and statements as a zip with a folder per month and a summary. */
export async function exportYearPack(storage: InvoiceStorage, year: string, today: string): Promise<YearPackZip> {
  const { entries, gapCount, missingFiles } = await packContent(storage, year, today);
  return { fileName: `year-pack-${year}.zip`, bytes: createZip(entries), gapCount, missingFiles };
}
