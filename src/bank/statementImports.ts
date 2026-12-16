import { readJsonList, toJson } from '../folder';
import type { InvoiceStorage } from '../storage';
import { statementImportsPath } from './bankPaths';

export interface StatementImport {
  file: string;
  importedOn: string;
}

function isStatementImport(value: unknown): value is StatementImport {
  const raw = typeof value === 'object' && value !== null ? (value as Partial<StatementImport>) : {};
  return typeof raw.file === 'string' && typeof raw.importedOn === 'string';
}

/** The latest import day of each statement file of an account; none for files imported before days were kept. */
export function readStatementImports(storage: InvoiceStorage, account: string): Promise<StatementImport[]> {
  return readJsonList(storage, statementImportsPath(account), isStatementImport);
}

/** Records the day a statement file was imported; call it while holding the account's lock. */
export async function recordStatementImport(storage: InvoiceStorage, account: string, entry: StatementImport): Promise<void> {
  const others = (await readStatementImports(storage, account)).filter(({ file }) => file !== entry.file);
  await storage.replace(statementImportsPath(account), toJson([...others, entry]));
}
