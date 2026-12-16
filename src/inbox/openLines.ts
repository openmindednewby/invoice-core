import type { LedgerLine } from '../bank/bankLine';
import { parseBocExport } from '../bank/bocExport';
import { listBankAccounts, readLedger } from '../bank/ledgerStore';
import { proofMissing } from '../bank/proof';
import { purchaseDate } from '../bank/purchaseDate';
import type { InvoiceStorage } from '../storage';
import type { InboxReceipt } from './receipt';

export const EURO = 'EUR';

export interface OpenLine {
  line: LedgerLine;
  purchasedOn: string;
  currency: string | null;
}

/** Whether a bank line is a purchase that still needs a document and is linked to none. */
export function takesReceipt(line: LedgerLine): boolean {
  return line.amountCents < 0 && line.proof === null && proofMissing(line);
}

async function statementCurrency(storage: InvoiceStorage, path: string): Promise<string | null> {
  const bytes = await storage.readBytes(path);
  const statement = bytes === null ? null : await parseBocExport(bytes).catch(() => null);
  return statement === null || statement.currency === '' ? null : statement.currency.toUpperCase();
}

async function accountCurrency(storage: InvoiceStorage, lines: LedgerLine[]): Promise<string | null> {
  for (const path of new Set(lines.map(({ statementFile }) => statementFile))) {
    const currency = await statementCurrency(storage, path);
    if (currency !== null) {
      return currency;
    }
  }
  return null;
}

/** The open purchases of every account, with the account currency when a waiting receipt is not in EUR. */
export async function openLines(storage: InvoiceStorage, waiting: InboxReceipt[]): Promise<OpenLine[]> {
  const needsCurrency = waiting.some(({ values }) => values.currency !== null && values.currency !== EURO);
  const perAccount = await Promise.all((await listBankAccounts(storage)).map(async (account) => {
    const lines = await readLedger(storage, account);
    const currency = needsCurrency ? await accountCurrency(storage, lines) : null;
    return lines.filter(takesReceipt).map((line) => ({ line, purchasedOn: purchaseDate(line), currency }));
  }));
  return perAccount.flat();
}
