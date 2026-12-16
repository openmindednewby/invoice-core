import type { LedgerLine } from '../bank/bankLine';
import { parseBocExport } from '../bank/bocExport';
import { listBankAccounts, readLedger } from '../bank/ledgerStore';
import { proofMissing } from '../bank/proof';
import type { ProofKind } from '../bank/ProofKind';
import { purchaseDate } from '../bank/purchaseDate';
import type { InvoiceStorage } from '../storage';
import type { InboxReceipt } from './receipt';

export const EURO = 'EUR';

export interface OpenLine {
  line: LedgerLine;
  purchasedOn: string;
  currency: string | null;
}

export interface BankLines {
  open: OpenLine[];
  proven: Set<string>;
}

/** The key a bank line's link and the record it points at share. */
export function recordKey({ kind, ref }: { kind: ProofKind; ref: string }): string {
  return `${kind}:${ref}`;
}

function takesReceipt(line: LedgerLine): boolean {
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

/** Whether matching these receipts needs the currency of the accounts, which is read from the statements. */
export function needAccountCurrency(waiting: InboxReceipt[]): boolean {
  return waiting.some(({ values }) => values.currency !== null && values.currency !== EURO);
}

/** The open purchases of every account, and the records that bank lines are linked to. */
export async function readBankLines(storage: InvoiceStorage, needsCurrency: boolean): Promise<BankLines> {
  const perAccount = await Promise.all((await listBankAccounts(storage)).map(async (account) => {
    const lines = await readLedger(storage, account);
    const currency = needsCurrency ? await accountCurrency(storage, lines) : null;
    return { lines, open: lines.filter(takesReceipt).map((line) => ({ line, purchasedOn: purchaseDate(line), currency })) };
  }));
  return {
    open: perAccount.flatMap(({ open }) => open),
    proven: new Set(perAccount.flatMap(({ lines }) => lines.flatMap(({ proof }) => (proof === null ? [] : [recordKey(proof)])))),
  };
}
