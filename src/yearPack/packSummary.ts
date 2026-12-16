import type { ExpenseCategory } from '../expenses/categories';
import { amountCell, createXlsx } from '../xlsxWrite';
import type { XlsxCell } from '../xlsxWrite';
import type { PackData, PackLine } from './packData';
import { yearOf } from './packDocuments';
import type { PackDocument } from './packDocuments';
import type { RecordGap } from './packGaps';
import { isPaidUnseen } from './packPreview';
import type { YearPackGap } from './previewTypes';

const COLUMNS = [
  'row', 'bank_date', 'account', 'description', 'kind', 'category', 'amount_in_account_currency', 'document', 'document_date', 'party', 'net', 'vat', 'reclaimable_vat',
  'not_subject_to_vat', 'total', 'document_currency', 'payment_date', 'files', 'note', 'gap',
] as const;
const SEPARATOR = ' ; ';

type SummaryRow = Partial<Record<(typeof COLUMNS)[number], XlsxCell>>;

export interface PackGaps {
  ofRecords: RecordGap[];
  ofFiles: YearPackGap[];
}

export interface NamedFile {
  account: string;
  path: string;
}

function list(values: string[]): string | null {
  return values.length === 0 ? null : values.join(SEPARATOR);
}

function sumOf(documents: PackDocument[], pick: (document: PackDocument) => number | null): number | null {
  const amounts = documents.map(pick).filter((amount): amount is number => amount !== null);
  const oneCurrency = new Set(documents.map(({ currency }) => currency)).size === 1;
  return oneCurrency && amounts.length === documents.length ? amounts.reduce((total, amount) => total + amount, 0) : null;
}

function amountCells(documents: PackDocument[]): SummaryRow {
  return {
    net: amountCell(sumOf(documents, ({ netCents }) => netCents)), vat: amountCell(sumOf(documents, ({ vatCents }) => vatCents)),
    reclaimable_vat: amountCell(sumOf(documents, ({ reclaimableVatCents }) => reclaimableVatCents)),
    not_subject_to_vat: amountCell(sumOf(documents, ({ notSubjectToVatCents }) => notSubjectToVatCents)),
    total: amountCell(sumOf(documents, ({ totalCents }) => totalCents)),
  };
}

function documentCells(documents: PackDocument[]): SummaryRow {
  return {
    document_date: list(documents.map(({ date }) => date)), party: list([...new Set(documents.map(({ party }) => party))]),
    document_currency: list([...new Set(documents.map(({ currency }) => currency))]),
  };
}

function firstLines(lines: PackLine[]): Map<PackDocument, PackLine> {
  return new Map([...lines].reverse().flatMap((line) => line.documents.map((document) => [document, line] as const)));
}

function lineRow(packLine: PackLine, year: string, firstLineOf: Map<PackDocument, PackLine>, names: Map<string, string>): SummaryRow {
  const { line, documents, notFound, files } = packLine;
  const ofYear = documents.filter(({ date }) => yearOf(date) === year);
  const numbers = documents.map(({ number, date }) => (yearOf(date) === year ? number : `${number} (${yearOf(date)})`));
  return {
    row: 'bank-line', bank_date: line.date, account: line.account, description: line.description, kind: line.kind,
    category: line.category === null ? null : (names.get(line.category) ?? line.category), amount_in_account_currency: amountCell(line.amountCents),
    document: list([...numbers, ...notFound.map((ref) => `${ref} (not found)`)]), ...documentCells(documents),
    ...amountCells(ofYear.filter((document) => firstLineOf.get(document) === packLine)),
    payment_date: documents.length === 0 ? null : line.date, files: list(files),
    note: list(ofYear.filter((document) => firstLineOf.get(document) !== packLine).map(({ number }) => `amounts of ${number} are on an earlier line`)),
  };
}

function documentRow(document: PackDocument, data: PackData, names: Map<string, string>): SummaryRow {
  const payments = data.linesOfOtherYears.filter(({ documents }) => documents.includes(document)).map(({ line }) => line.date);
  return {
    row: 'document', kind: document.kind, category: document.category === null ? null : (names.get(document.category) ?? document.category),
    document: document.number, ...documentCells([document]), ...amountCells([document]), payment_date: list(payments), files: list(document.files.map(({ to }) => to)),
    note: isPaidUnseen(document, data) ? `marked paid on ${document.paidOn ?? ''}, not seen in the bank` : null,
  };
}

function gapCell(gaps: RecordGap[], subjects: Array<PackLine | PackDocument>): SummaryRow {
  return { gap: list(gaps.filter(({ subject }) => subjects.includes(subject)).map(({ reason }) => reason)) };
}

function statementRows({ coverage }: PackData): SummaryRow[] {
  return [
    ...coverage.flatMap(({ account, uncovered }) => uncovered.map(({ from, to }) => ({ row: 'no-statement', account, description: `no bank statement from ${from} to ${to}` }))),
    ...coverage.map(({ account, lastLineDate }) => ({ row: 'last-bank-line', account, bank_date: lastLineDate })),
  ];
}

/** The accountant's xlsx: bank lines, documents no line of the year pays, missing files and statement dates; the gap column names each gap once. */
export function summaryXlsx(data: PackData, categories: ExpenseCategory[], { ofRecords, ofFiles }: PackGaps, undated: NamedFile[]): Uint8Array {
  const names = new Map(categories.map(({ id, name }) => [id, name]));
  const firstLineOf = firstLines(data.lines);
  const rows: SummaryRow[] = [
    ...data.lines.map((line) => ({
      ...lineRow(line, data.year, firstLineOf, names), ...gapCell(ofRecords, [line, ...line.documents.filter((document) => firstLineOf.get(document) === line)]),
    })),
    ...data.documents.filter((document) => !firstLineOf.has(document)).map((document) => ({ ...documentRow(document, data, names), ...gapCell(ofRecords, [document]) })),
    ...ofFiles.map(({ path, reason }) => ({ row: 'missing-file', files: path, gap: reason })),
    ...undated.map(({ account, path }) => ({ row: 'undated-statement', account, files: path, note: 'the dates of this statement could not be read' })),
    ...statementRows(data),
  ];
  return createXlsx(`Summary ${data.year}`, [[...COLUMNS], ...rows.map((row) => COLUMNS.map((column) => row[column] ?? null))]);
}
