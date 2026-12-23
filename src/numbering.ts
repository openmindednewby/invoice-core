import { CLIENT_CODE_MESSAGE, isValidClientCode } from './clientCode';
import { pdfPath, recordPath, toJson } from './folder';
import { InvoiceKind } from './InvoiceKind';
import { isStorageExistsError } from './storage';
import type { InvoiceStorage } from './storage';
import { InvoiceError } from './types';
import type { InvoiceRecord } from './types';

const PAD = 3;
const YEAR = /^\d{4}$/;
const CREDIT_PREFIX = 'CN-';

function highest(names: string[], pattern: RegExp): number {
  return names.reduce((max, name) => Math.max(max, Number(pattern.exec(name)?.[1] ?? 0)), 0);
}

async function highestRecorded(storage: InvoiceStorage, year: string, pattern: RegExp): Promise<number> {
  const numbered = (await storage.list(`invoices/${year}`))
    .flatMap((name) => (pattern.test(name) ? [{ name, sequence: highest([name], pattern) }] : []))
    .sort((a, b) => b.sequence - a.sequence);
  for (const { name, sequence } of numbered) {
    if ((await storage.readBytes(recordPath(name))) !== null || (await storage.readBytes(pdfPath(name))) !== null) {
      return sequence;
    }
  }
  return 0;
}

function prefixOf(kind: InvoiceKind, clientCode: string): string {
  if (kind === InvoiceKind.CreditNote) {
    return CREDIT_PREFIX;
  }
  return clientCode === '' ? '' : `${clientCode}-`;
}

/** Returns the next gap-free number for a year, such as 2030-002, ACM-2030-002 for client code ACM, or CN-2030-001. */
export async function nextNumber(storage: InvoiceStorage, year: string, kind: InvoiceKind = InvoiceKind.Invoice, clientCode = ''): Promise<string> {
  if (!YEAR.test(year)) {
    throw new InvoiceError([{ path: 'year', message: 'must be YYYY' }]);
  }
  if (clientCode !== '' && !isValidClientCode(clientCode)) {
    throw new InvoiceError([{ path: 'client.code', message: CLIENT_CODE_MESSAGE }]);
  }
  const prefix = prefixOf(kind, clientCode);
  const current = await highestRecorded(storage, year, new RegExp(`^${prefix}${year}-(\\d+)$`));
  const legacy = prefix === '' ? highest(await storage.list(year), new RegExp(`^${year}-(\\d+)\\.(?:json|pdf)$`)) : 0;
  return `${prefix}${year}-${String(Math.max(current, legacy) + 1).padStart(PAD, '0')}`;
}

/** Writes the record, refusing if that number was already issued. Issued records are never replaced. */
export async function claimInvoice(storage: InvoiceStorage, record: InvoiceRecord): Promise<string> {
  const path = recordPath(record.number);
  try {
    await storage.writeNew(path, toJson(record));
  } catch (error) {
    const message = isStorageExistsError(error) ? `${record.number} is already issued` : `could not save ${record.number}: ${(error as Error).message}`;
    throw new InvoiceError([{ path: 'number', message }]);
  }
  return path;
}
