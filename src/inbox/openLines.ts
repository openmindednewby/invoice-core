import type { LedgerLine } from '../bank/bankLine';
import { parseBocExport } from '../bank/bocExport';
import { listBankAccounts, readLedger } from '../bank/ledgerStore';
import { needsProof, proofMissing } from '../bank/proof';
import { ProofKind } from '../bank/ProofKind';
import { purchaseDate } from '../bank/purchaseDate';
import { readExpense } from '../expenses/expenseFolder';
import { ExpenseProof } from '../expenses/ExpenseProof';
import type { InvoiceStorage } from '../storage';
import type { InboxReceipt, RecordRef } from './receipt';

export const EURO = 'EUR';

export interface OpenLine {
  line: LedgerLine;
  purchasedOn: string;
  currency: string | null;
  /** The expense a line was filed as with the bank line as its only proof; a receipt for the line goes on it. */
  filedAs: RecordRef | null;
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

/** The expense a company cost line was filed as with the bank line as its only proof; null for any other line. */
export async function bankOnlyExpense(storage: InvoiceStorage, line: LedgerLine): Promise<RecordRef | null> {
  const { amountCents, proof } = line;
  if (!needsProof(line) || amountCents >= 0 || proof?.kind !== ProofKind.Expense || proof.files.length > 0) {
    return null;
  }
  const expense = await readExpense(storage, proof.ref).catch(() => null);
  return expense?.proof === ExpenseProof.BankLine && expense.receiptFiles.length === 0 ? { kind: ProofKind.Expense, ref: proof.ref } : null;
}

async function openOf(storage: InvoiceStorage, line: LedgerLine, currency: string | null): Promise<OpenLine[]> {
  const filedAs = takesReceipt(line) ? null : await bankOnlyExpense(storage, line);
  return takesReceipt(line) || filedAs !== null ? [{ line, purchasedOn: purchaseDate(line), currency, filedAs }] : [];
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
    return { lines, open: (await Promise.all(lines.map((line) => openOf(storage, line, currency)))).flat() };
  }));
  return {
    open: perAccount.flatMap(({ open }) => open),
    proven: new Set(perAccount.flatMap(({ lines }) => lines.flatMap(({ proof }) => (proof === null ? [] : [recordKey(proof)])))),
  };
}
