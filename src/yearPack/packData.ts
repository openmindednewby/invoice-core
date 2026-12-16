import type { LedgerLine, ProofLink } from '../bank/bankLine';
import { proofMissing } from '../bank/proof';
import { ProofKind } from '../bank/ProofKind';
import { checkYear } from '../exportCsv';
import { assertNotLegacy } from '../folder';
import type { InvoiceStorage } from '../storage';
import { loadAccounts } from './packBank';
import type { PackAccount } from './packBank';
import { documentKey, loadDocuments, monthOf } from './packDocuments';
import type { PackDocument } from './packDocuments';

type DocumentRef = Pick<ProofLink, 'kind' | 'ref'>;

export interface PackLine {
  line: LedgerLine;
  accountFolder: string;
  documents: PackDocument[];
  notFound: string[];
  lostFiles: string[];
}

export interface PackData {
  year: string;
  months: string[];
  accounts: PackAccount[];
  documents: PackDocument[];
  lines: PackLine[];
  linesOfOtherYears: PackLine[];
  unreadable: string[];
}

function inYear(date: string, year: string): boolean {
  return date.startsWith(`${year}-`);
}

function refsOf({ proof, invoiceNumbers }: LedgerLine): DocumentRef[] {
  const named = [...new Set(invoiceNumbers)].map((ref) => ({ kind: ProofKind.Invoice, ref }));
  if (proof === null || (proof.kind === ProofKind.Invoice && invoiceNumbers.includes(proof.ref))) {
    return named;
  }
  return [proof];
}

function liveProof(refs: DocumentRef[], documents: PackDocument[], year: string): ProofLink | null {
  const [first] = refs;
  if (first === undefined || documents.length === 0) {
    return null;
  }
  const files = documents.flatMap((document) => document.files.map(({ from, to }) => (inYear(document.date, year) ? to : from)));
  return { kind: first.kind, ref: refs.map(({ ref }) => ref).join(' ; '), files };
}

function packLine(line: LedgerLine, accountFolder: string, byKey: Map<string, PackDocument>, year: string): PackLine {
  const refs = refsOf(line);
  const documents = refs.flatMap(({ kind, ref }) => byKey.get(documentKey(kind, ref)) ?? []);
  return {
    line: { ...line, proof: liveProof(refs, documents, year) }, accountFolder, documents,
    notFound: refs.filter(({ kind, ref }) => !byKey.has(documentKey(kind, ref))).map(({ ref }) => ref),
    lostFiles: documents.length === 0 ? (line.proof?.files ?? []) : [],
  };
}

/** The lines of the year that need a document and have none. */
export function gapsOf(lines: readonly PackLine[]): PackLine[] {
  return lines.filter(({ line }) => proofMissing(line));
}

/** Everything one year's pack is made from; reads the folder and changes nothing. */
export async function loadPackData(storage: InvoiceStorage, year: string): Promise<PackData> {
  checkYear(year);
  await assertNotLegacy(storage);
  const [{ documents: all, unreadable }, accounts] = await Promise.all([loadDocuments(storage), loadAccounts(storage)]);
  const byKey = new Map(all.map((document) => [document.key, document]));
  const allLines = accounts.flatMap(({ folder, lines }) => lines.map((line) => packLine(line, folder, byKey, year)))
    .sort((a, b) => a.line.date.localeCompare(b.line.date));
  const documents = all.filter(({ date }) => inYear(date, year));
  const lines = allLines.filter(({ line }) => inYear(line.date, year));
  const months = new Set([...documents.map(({ date }) => monthOf(date)), ...lines.map(({ line }) => monthOf(line.date))]);
  return {
    year, accounts, documents, lines, months: [...months].sort((a, b) => a.localeCompare(b)),
    linesOfOtherYears: allLines.filter(({ line }) => !inYear(line.date, year)), unreadable: unreadable.filter((path) => path.includes(`/${year}/`)),
  };
}
