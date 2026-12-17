import type { LedgerLine } from '../bank/bankLine';
import { findLine, listBankAccounts, readLedger } from '../bank/ledgerStore';
import { linkOpenLine, linkProof, proofFiles, unlinkProofOf } from '../bank/proof';
import { ProofKind } from '../bank/ProofKind';
import { BILL_JSON } from '../bills/billFolder';
import { checkExpenseInput, readExpense, saveExpense } from '../expenses/expenseFolder';
import { EXPENSE_JSON, expenseLock } from '../expenses/expensePaths';
import { ExpenseProof } from '../expenses/ExpenseProof';
import { sameBytes } from '../folder';
import type { InvoiceStorage } from '../storage';
import { InvoiceError } from '../types';
import { expenseOf, filedDirs, fileNewExpense, removeNewExpense } from './filedExpense';
import type { LinkedBy } from './LinkedBy';
import { bankOnlyExpense } from './openLines';
import type { InboxReceipt, NewExpense, ReceiptLink, RecordRef } from './receipt';
import { ReceiptState } from './ReceiptState';
import { saveReceipt, withUndone } from './receiptStore';
import { attachOriginal, detachOriginal, originalBytes, plannedName } from './recordFiles';

const RECORD = 'record';

interface FiledLink extends ReceiptLink {
  record: RecordRef;
}

async function restoreBankOnly(storage: InvoiceStorage, link: ReceiptLink, { ref }: RecordRef): Promise<void> {
  await storage.withLock(expenseLock(ref), async () => saveExpense(storage, { ...(await readExpense(storage, ref)), proof: ExpenseProof.BankLine }));
  await linkProof(storage, link, ProofKind.Expense, ref);
}

async function putBack(storage: InvoiceStorage, receipt: InboxReceipt, link: ReceiptLink, undoneLines = receipt.undoneLines): Promise<InboxReceipt> {
  if (link.record !== null) {
    await (link.bankOnly === true ? restoreBankOnly(storage, link, link.record) : unlinkProofOf(storage, link, link.record.ref));
  }
  return saveReceipt(storage, { ...receipt, state: ReceiptState.Waiting, link: null, undoneLines });
}

async function recordExists(storage: InvoiceStorage, { kind, ref }: RecordRef): Promise<boolean> {
  return (await storage.list(ref)).includes(kind === ProofKind.Bill ? BILL_JSON : EXPENSE_JSON);
}

async function recordOf(storage: InvoiceStorage, receipt: InboxReceipt, { created, record }: ReceiptLink): Promise<RecordRef | null> {
  if (created !== null) {
    return { kind: ProofKind.Expense, ref: await fileNewExpense(storage, receipt, created, record?.ref ?? null) };
  }
  return record !== null && (await recordExists(storage, record)) ? record : null;
}

async function release(storage: InvoiceStorage, receipt: InboxReceipt, { created, attachedAs, record }: FiledLink): Promise<boolean> {
  if (created !== null) {
    return removeNewExpense(storage, receipt, created, { dir: record.ref, attachedAs });
  }
  if (attachedAs !== null && (await recordExists(storage, record))) {
    await detachOriginal(storage, record, receipt, attachedAs);
  }
  return true;
}

async function isProvenBy(storage: InvoiceStorage, link: FiledLink): Promise<boolean> {
  if ((await findLine(storage, link)) === undefined) {
    return false;
  }
  const { proof } = await linkOpenLine(storage, link, link.record.kind, link.record.ref);
  return proof?.kind === link.record.kind && proof.ref === link.record.ref;
}

async function finishLink(storage: InvoiceStorage, receipt: InboxReceipt, started: ReceiptLink): Promise<InboxReceipt> {
  const record = await recordOf(storage, receipt, started);
  if (record === null) {
    return putBack(storage, receipt, started);
  }
  const filed = await saveReceipt(storage, { ...receipt, link: { ...started, record } });
  const attachedAs = started.attachedAs === null ? null : await attachOriginal(storage, record, receipt, started.attachedAs);
  const link: FiledLink = { ...started, record, attachedAs };
  if (!(await isProvenBy(storage, link))) {
    await release(storage, filed, link);
    return putBack(storage, filed, link);
  }
  const created = link.created === null ? null : { ...link.created, dirsBefore: [] };
  return saveReceipt(storage, { ...filed, state: ReceiptState.Linked, link: { ...link, created } });
}

async function newExpenseFor(storage: InvoiceStorage, receipt: InboxReceipt, line: LedgerLine): Promise<NewExpense> {
  const expense = await expenseOf(storage, receipt, line);
  await checkExpenseInput(storage, expense);
  return { expense, dirsBefore: await filedDirs(storage, expense) };
}

async function holdsFile(storage: InvoiceStorage, { kind, ref }: RecordRef, bytes: Uint8Array): Promise<boolean> {
  const files = await Promise.all((await proofFiles(storage, kind, ref)).map((path) => storage.readBytes(path)));
  return files.some((stored) => stored !== null && sameBytes(stored, bytes));
}

/** Links a receipt to the line through a record, or a new expense when null, in steps a later run can finish. */
export async function startLink(storage: InvoiceStorage, receipt: InboxReceipt, line: LedgerLine, how: { by: LinkedBy; record: RecordRef | null }): Promise<InboxReceipt> {
  const { by, record } = how;
  const created = record === null ? await newExpenseFor(storage, receipt, line) : null;
  const bytes = await originalBytes(storage, receipt);
  const isThere = record !== null && (await holdsFile(storage, record, bytes));
  const attachedAs = isThere ? null : await plannedName(storage, record, receipt);
  const bankOnly = record !== null && (await bankOnlyExpense(storage, line))?.ref === record.ref;
  const link: ReceiptLink = { account: line.account, key: line.key, by, record, created, attachedAs, ...(bankOnly ? { bankOnly } : {}) };
  return finishLink(storage, await saveReceipt(storage, { ...receipt, state: ReceiptState.Linking, link }), link);
}

async function finishUndo(storage: InvoiceStorage, receipt: InboxReceipt, link: ReceiptLink): Promise<InboxReceipt> {
  const { record } = link;
  if (record !== null && !(await release(storage, receipt, { ...link, record }))) {
    await saveReceipt(storage, { ...receipt, state: ReceiptState.Linked });
    throw new InvoiceError([{ path: RECORD, message: `${record.ref} was changed after the link, so it is kept` }]);
  }
  return putBack(storage, receipt, link, withUndone(receipt.undoneLines, link));
}

async function checkNotShared(storage: InvoiceStorage, { account, key, record }: ReceiptLink): Promise<void> {
  const ledgers = await Promise.all((await listBankAccounts(storage)).map((name) => readLedger(storage, name)));
  const isOther = (line: LedgerLine): boolean => line.account !== account || line.key !== key;
  if (record !== null && ledgers.flat().some((line) => line.proof?.kind === record.kind && line.proof.ref === record.ref && isOther(line))) {
    throw new InvoiceError([{ path: RECORD, message: `${record.ref} also proves another bank line; remove that link first` }]);
  }
}

/** Undoes a finished link: what it made goes, the line opens and the receipt waits; the pair is remembered. */
export async function startUndo(storage: InvoiceStorage, receipt: InboxReceipt, link: ReceiptLink): Promise<InboxReceipt> {
  if (link.created !== null || link.attachedAs !== null) {
    await checkNotShared(storage, link);
    await originalBytes(storage, receipt);
  }
  return finishUndo(storage, await saveReceipt(storage, { ...receipt, state: ReceiptState.Undoing }), link);
}

/** Finishes the link or the undo a stopped run left halfway; any other receipt is returned as it is. */
export async function settle(storage: InvoiceStorage, receipt: InboxReceipt): Promise<InboxReceipt> {
  if (receipt.link !== null && receipt.state === ReceiptState.Linking) {
    return finishLink(storage, receipt, receipt.link);
  }
  return receipt.link !== null && receipt.state === ReceiptState.Undoing ? finishUndo(storage, receipt, receipt.link) : receipt;
}
