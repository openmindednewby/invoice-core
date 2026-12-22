import type { LedgerLine, ProofLink } from '../bank/bankLine';
import { paysNamedInvoices } from '../bank/proof';
import { ProofKind } from '../bank/ProofKind';
import { checkYear } from '../exportCsv';
import { assertNotLegacy } from '../folder';
import type { InvoiceStorage } from '../storage';
import { InvoiceError } from '../types';
import { isRealDate } from '../validate';
import { coverageOf, loadAccounts, quietMonths } from './packBank';
import type { PackAccount, StatementCoverage } from './packBank';
import { allBankOnly, documentKey, expenseFolderDate, loadDocuments, monthOf, yearOf } from './packDocuments';
import type { PackDocument } from './packDocuments';

type DocumentRef = Pick<ProofLink, 'kind' | 'ref'>;

export interface PackLine {
  line: LedgerLine;
  accountFolder: string;
  documents: PackDocument[];
  notFound: string[];
  files: string[];
  filesToCheck: string[];
}

export interface PackData {
  year: string;
  months: string[];
  accounts: PackAccount[];
  coverage: StatementCoverage[];
  documents: PackDocument[];
  lines: PackLine[];
  linesOfOtherYears: PackLine[];
  unreadable: string[];
}

function isBankLineProof({ proof }: LedgerLine): boolean {
  return proof?.kind === ProofKind.BankLine;
}

function refsOf(line: LedgerLine): DocumentRef[] {
  if (isBankLineProof(line)) {
    return [];
  }
  if (line.proof !== null && !paysNamedInvoices(line)) {
    return [line.proof];
  }
  return [...new Set(line.invoiceNumbers)].map((ref) => ({ kind: ProofKind.Invoice, ref }));
}

function filesOf(documents: PackDocument[], year: string): string[] {
  return [...new Set(documents.flatMap(({ date, files }) => files.map(({ to }) => (yearOf(date) === year ? to : `in the ${yearOf(date)} pack`))))];
}

function liveProof({ proof }: LedgerLine, [first]: DocumentRef[], notFound: string[], documents: PackDocument[], files: string[]): ProofLink | null {
  const linkHolds = proof !== null && !notFound.includes(proof.ref);
  const bankLine = allBankOnly(documents) ? { bankLine: true } : {};
  return first === undefined || !(linkHolds || notFound.length === 0) ? null : { kind: first.kind, ref: first.ref, files, ...bankLine };
}

function packLine(line: LedgerLine, accountFolder: string, byKey: Map<string, PackDocument>, year: string): PackLine {
  const refs = refsOf(line);
  const documents = refs.flatMap(({ kind, ref }) => byKey.get(documentKey(kind, ref)) ?? []);
  const notFound = refs.filter(({ kind, ref }) => !byKey.has(documentKey(kind, ref))).map(({ ref }) => ref);
  const files = filesOf(documents, year);
  const ofOtherYears = documents.filter(({ date }) => yearOf(date) !== year).flatMap((document) => document.files.map(({ from }) => from));
  return {
    line: { ...line, invoiceNumbers: paysNamedInvoices(line) ? line.invoiceNumbers : [], proof: isBankLineProof(line) ? line.proof : liveProof(line, refs, notFound, documents, files) }, accountFolder, documents, notFound, files,
    filesToCheck: documents.length === 0 ? (line.proof?.files ?? []) : ofOtherYears,
  };
}

function checkToday(today: string): void {
  if (!isRealDate(today)) {
    throw new InvoiceError([{ path: 'today', message: 'must be a real date as YYYY-MM-DD' }]);
  }
}

/** Everything one year's pack is made from; reads the folder and changes nothing. */
export async function loadPackData(storage: InvoiceStorage, year: string, today: string): Promise<PackData> {
  checkYear(year);
  checkToday(today);
  await assertNotLegacy(storage);
  const [{ documents: all, unreadable: broken }, accounts] = await Promise.all([loadDocuments(storage), loadAccounts(storage, today)]);
  const byKey = new Map(all.map((document) => [document.key, document]));
  const allLines = accounts.flatMap(({ folder, lines }) => lines.map((line) => packLine(line, folder, byKey, year)))
    .sort((a, b) => a.line.date.localeCompare(b.line.date));
  const documents = all.filter(({ date }) => yearOf(date) === year);
  const lines = allLines.filter(({ line }) => yearOf(line.date) === year);
  const unreadable = broken.filter((path) => path.includes(`/${year}/`));
  const dates = [...documents.map(({ date }) => date), ...lines.map(({ line }) => line.date), ...unreadable.flatMap((path) => expenseFolderDate(path, year) ?? [])];
  const active = dates.map(monthOf);
  const months = new Set([...active, ...quietMonths(accounts, active, year)]);
  return {
    year, accounts, coverage: coverageOf(accounts, year, today), documents, lines, months: [...months].sort((a, b) => a.localeCompare(b)),
    linesOfOtherYears: allLines.filter(({ line }) => yearOf(line.date) !== year), unreadable,
  };
}
