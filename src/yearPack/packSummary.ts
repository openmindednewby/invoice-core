import type { ExpenseCategory } from '../expenses/categories';
import { amountCell, createXlsx } from '../xlsxWrite';
import type { XlsxCell } from '../xlsxWrite';
import type { PackData, PackLine } from './packData';
import type { PackDocument } from './packDocuments';

const COLUMNS = [
  'row', 'bank_date', 'account', 'description', 'kind', 'category', 'amount', 'document', 'document_date', 'party', 'net', 'vat', 'total', 'currency', 'payment_date', 'files',
] as const;
const SEPARATOR = ' ; ';

type SummaryRow = Partial<Record<(typeof COLUMNS)[number], XlsxCell>>;

function list(values: string[]): string | null {
  return values.length === 0 ? null : values.join(SEPARATOR);
}

function sumOf(documents: PackDocument[], pick: (document: PackDocument) => number | null): number | null {
  const amounts = documents.map(pick).filter((amount): amount is number => amount !== null);
  const oneCurrency = new Set(documents.map(({ currency }) => currency)).size === 1;
  return oneCurrency && amounts.length === documents.length ? amounts.reduce((total, amount) => total + amount, 0) : null;
}

function documentCells(documents: PackDocument[]): SummaryRow {
  return {
    document_date: list(documents.map(({ date }) => date)), party: list([...new Set(documents.map(({ party }) => party))]),
    net: amountCell(sumOf(documents, ({ netCents }) => netCents)), vat: amountCell(sumOf(documents, ({ vatCents }) => vatCents)),
    total: amountCell(sumOf(documents, ({ totalCents }) => totalCents)), currency: list([...new Set(documents.map(({ currency }) => currency))]),
  };
}

function lineRow({ line, documents, notFound }: PackLine, names: Map<string, string>): SummaryRow {
  return {
    row: 'bank-line', bank_date: line.date, account: line.account, description: line.description, kind: line.kind,
    category: line.category === null ? null : (names.get(line.category) ?? line.category), amount: amountCell(line.amountCents),
    document: list([...documents.map(({ number }) => number), ...notFound.map((ref) => `${ref} (not found)`)]), ...documentCells(documents),
    payment_date: documents.length === 0 ? null : line.date, files: list(line.proof?.files ?? []),
  };
}

function documentRow(document: PackDocument, data: PackData, names: Map<string, string>): SummaryRow {
  const payments = data.linesOfOtherYears.filter(({ documents }) => documents.includes(document)).map(({ line }) => line.date);
  return {
    row: 'document', kind: document.kind, category: document.category === null ? null : (names.get(document.category) ?? document.category),
    document: document.number, ...documentCells([document]), payment_date: list(payments), files: list(document.files.map(({ to }) => to)),
  };
}

/** The accountant's xlsx: every bank line, the documents no line of the year pays, then each missing file. */
export function summaryXlsx(data: PackData, categories: ExpenseCategory[], missingFiles: string[]): Uint8Array {
  const names = new Map(categories.map(({ id, name }) => [id, name]));
  const linked = new Set(data.lines.flatMap(({ documents }) => documents));
  const rows: SummaryRow[] = [
    ...data.lines.map((line) => lineRow(line, names)),
    ...data.documents.filter((document) => !linked.has(document)).map((document) => documentRow(document, data, names)),
    ...missingFiles.map((path) => ({ row: 'missing-file', files: path })),
  ];
  return createXlsx(`Summary ${data.year}`, [[...COLUMNS], ...rows.map((row) => COLUMNS.map((column) => row[column] ?? null))]);
}
