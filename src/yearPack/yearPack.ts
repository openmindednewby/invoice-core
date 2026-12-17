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
import type { FileCopy } from '../zipFiles';
import { coversMonth } from './packBank';
import type { PackAccount } from './packBank';
import { loadPackData } from './packData';
import type { PackData, PackLine } from './packData';
import { bankOnlyCsv } from './packBankOnly';
import { monthOf } from './packDocuments';
import { documentFileGap, gapsOfMonth, lineFileGap, recordGapsOf, statementGap, undatedStatementGap, unreadableGaps, withoutRepeats } from './packGaps';
import { personalList } from './packPersonal';
import { previewOf } from './packPreview';
import { summaryXlsx } from './packSummary';
import type { YearPackGap, YearPackPreview } from './previewTypes';

const MISSING_COLUMNS = ['problem', 'date', 'account', 'description', 'amount', 'currency', 'file'];
const MISSING_CSV = 'missing.csv';
const ACCOUNT_CURRENCY = 'account currency';
const SEPARATOR = ' ; ';
const UNDATED_DIR = 'undated-statements';

export interface YearPackZip {
  fileName: string;
  bytes: Uint8Array;
  gapCount: number;
  missingFiles: string[];
}

interface PackContent {
  data: PackData;
  entries: ZipEntry[];
  gaps: YearPackGap[];
  missingFiles: string[];
}

interface MonthFolder {
  month: string;
  entries: ZipEntry[];
  fileGaps: YearPackGap[];
}

interface CheckedFile {
  copy: FileCopy;
  gap: YearPackGap;
}

function bankFolder(month: string, accountFolder: string): string {
  return `${month}/bank/${accountFolder}`;
}

function filesOfMonth({ documents, accounts }: PackData, month: string): CheckedFile[] {
  const ofDocuments = documents.filter(({ date }) => monthOf(date) === month)
    .flatMap((document) => document.files.map((copy) => ({ copy, gap: documentFileGap(copy.from, document) })));
  const ofStatements = accounts.flatMap((account) => account.statements.filter((statement) => coversMonth(statement, month)).map((statement) => ({
    copy: { from: statement.path, to: `${bankFolder(month, account.folder)}/${folderName(statement.path)}` }, gap: statementGap(statement, account, month),
  })));
  return [...ofDocuments, ...ofStatements];
}

function bankCsv({ folder }: PackAccount, month: string, lines: PackLine[], categories: ExpenseCategory[]): ZipEntry[] {
  const inPack = lines.filter(({ accountFolder }) => accountFolder === folder)
    .map(({ line }) => ({ ...line, statementFile: `${bankFolder(month, folder)}/${folderName(line.statementFile)}` }));
  const { fileName, csv } = bankProofPack(inPack, month, categories);
  return inPack.length === 0 ? [] : [{ path: `${bankFolder(month, folder)}/${fileName}`, bytes: new TextEncoder().encode(csv) }];
}

function gapRow({ reason, date, account, name, amountCents, currency, path, unknownInvoices }: YearPackGap): string {
  const amount = amountCents === null ? ['', ''] : [centsToAmount(amountCents), textCell(currency ?? ACCOUNT_CURRENCY)];
  return [reason, date ?? '', textCell(account ?? ''), textCell(name), ...amount, textCell(path ?? unknownInvoices.join(SEPARATOR))].join(',');
}

function missingCsv(path: string, gaps: YearPackGap[]): ZipEntry[] {
  return gaps.length === 0 ? [] : [{ path, bytes: new TextEncoder().encode(csvText(MISSING_COLUMNS, gaps.map(gapRow))) }];
}

async function monthFolder(storage: InvoiceStorage, data: PackData, month: string, categories: ExpenseCategory[]): Promise<MonthFolder> {
  const lines = data.lines.filter(({ line }) => monthOf(line.date) === month);
  const files = filesOfMonth(data, month);
  const linked = lines.flatMap((line) => line.filesToCheck.map((path): CheckedFile => ({ copy: { from: path, to: path }, gap: lineFileGap(path, line) })));
  const copied = await copyFiles(storage, files.map(({ copy }) => copy));
  const checked = await copyFiles(storage, linked.map(({ copy }) => copy));
  const missing = new Set([...copied.missing, ...checked.missing]);
  return {
    month, entries: [...copied.entries, ...data.accounts.flatMap((account) => bankCsv(account, month, lines, categories))],
    fileGaps: [...files, ...linked].filter(({ copy }) => missing.has(copy.from)).map(({ gap }) => gap),
  };
}

function undatedCopies(accounts: PackAccount[]): Array<FileCopy & { account: string }> {
  return accounts.flatMap(({ account, folder, undated }) => undated.map((path) => ({ account, from: path, to: `${UNDATED_DIR}/${folder}/${folderName(path)}` })));
}

async function packContent(storage: InvoiceStorage, year: string, today: string): Promise<PackContent> {
  const data = await loadPackData(storage, year, today);
  const categories = await readCategories(storage);
  const folders = await Promise.all(data.months.map((month) => monthFolder(storage, data, month, categories)));
  const undatedFiles = undatedCopies(data.accounts);
  const undated = await copyFiles(storage, undatedFiles);
  const undatedGaps = undatedFiles.filter(({ from }) => undated.missing.includes(from)).map(({ from, account }) => undatedStatementGap(from, account));
  const ofRecords = recordGapsOf(data);
  const ofFiles = withoutRepeats([...folders.flatMap(({ fileGaps }) => fileGaps), ...undatedGaps, ...unreadableGaps(data)]);
  const all = [...ofRecords.map(({ subject: _subject, ...gap }): YearPackGap => gap), ...ofFiles];
  const months = folders.map(({ month, entries }) => ({ month, entries, gaps: gapsOfMonth(all, month) }));
  const inNoMonth = all.filter(({ date }) => date === null);
  const summary = { path: `summary-${year}.xlsx`, bytes: summaryXlsx(data, categories, { ofRecords, ofFiles }, undatedFiles.map(({ account, to }) => ({ account, path: to }))) };
  return {
    data, gaps: [...months.flatMap(({ gaps }) => gaps), ...inNoMonth], missingFiles: ofFiles.flatMap(({ path }) => path ?? []),
    entries: [
      summary, ...(await personalList(storage, data)), ...months.flatMap(({ month, entries, gaps }) => [...entries, ...missingCsv(`${month}/${MISSING_CSV}`, gaps), ...bankOnlyCsv(data, month)]),
      ...undated.entries, ...missingCsv(MISSING_CSV, inNoMonth),
    ],
  };
}

/** What the screen shows before saving: the year, its twelve months and the gaps the pack will name. */
export async function yearPackPreview(storage: InvoiceStorage, year: string, today: string): Promise<YearPackPreview> {
  const { data, gaps, missingFiles } = await packContent(storage, year, today);
  return previewOf(data, gaps, missingFiles, today);
}

/** One year's documents, bank lines and statements as a zip with a folder per month and a summary. */
export async function exportYearPack(storage: InvoiceStorage, year: string, today: string): Promise<YearPackZip> {
  const { entries, gaps, missingFiles } = await packContent(storage, year, today);
  return { fileName: `year-pack-${year}.zip`, bytes: createZip(entries), gapCount: gaps.length, missingFiles };
}
