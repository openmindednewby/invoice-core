import type { LedgerLine } from '../bank/bankLine';
import type { InvoiceStorage } from '../storage';
import { companyJson } from './fixtures';
import { storageWith } from './inboxFixtures';

export const COMPANY_NAME = 'ACME TRADING LTD';
export const COMPANY_CARD = '6584';
export const OTHER_CARD = '4290';

/** A storage with the given lines and a company profile holding the company name and, when given, its card digits. */
export async function companyStorage(lines: LedgerLine[], cardLast4s: string[] = []): Promise<InvoiceStorage> {
  const storage = await storageWith(lines);
  await storage.replace('company.json', companyJson({ name: COMPANY_NAME, ...(cardLast4s.length > 0 ? { cardLast4s } : {}) }));
  return storage;
}
