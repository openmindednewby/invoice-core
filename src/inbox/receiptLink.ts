import type { LedgerLine } from '../bank/bankLine';
import { findLine, listBankAccounts, readLedger } from '../bank/ledgerStore';
import { linkOpenLine, unlinkProofOf } from '../bank/proof';
import { ProofKind } from '../bank/ProofKind';
import { checkExpenseInput } from '../expenses/expenseFolder';
import type { InvoiceStorage } from '../storage';
import { InvoiceError } from '../types';
import { attachOriginal, expenseOf, filedDirs, fileLinkExpense, originalBytes, removeLinkExpense } from './filedExpense';
import type { LinkedBy } from './LinkedBy';
import type { InboxReceipt, ReceiptLink } from './receipt';
import { ReceiptState } from './ReceiptState';
import { saveReceipt } from './receiptStore';

const EXPENSE = 'expense';

async function putBack(storage: InvoiceStorage, receipt: InboxReceipt, link: ReceiptLink, undoneLines = receipt.undoneLines): Promise<InboxReceipt> {
  if (link.expenseDir !== null) {
    await unlinkProofOf(storage, link, link.expenseDir);
  }
  return saveReceipt(storage, { ...receipt, state: ReceiptState.Waiting, link: null, undoneLines });
}

async function finishLink(storage: InvoiceStorage, receipt: InboxReceipt, started: ReceiptLink): Promise<InboxReceipt> {
  const expenseDir = await fileLinkExpense(storage, started);
  const link: ReceiptLink = { ...started, expenseDir };
  const filed = await saveReceipt(storage, { ...receipt, link });
  await attachOriginal(storage, expenseDir, receipt);
  const line = (await findLine(storage, link)) === undefined ? null : await linkOpenLine(storage, link, ProofKind.Expense, expenseDir);
  if (line?.proof?.ref !== expenseDir && (await removeLinkExpense(storage, filed, link, expenseDir))) {
    return putBack(storage, filed, link);
  }
  return saveReceipt(storage, { ...filed, state: ReceiptState.Linked, link: { ...link, dirsBefore: [] } });
}

/** Files a waiting receipt as an expense and links it to the line, in steps a later run can finish. */
export async function startLink(storage: InvoiceStorage, receipt: InboxReceipt, line: LedgerLine, by: LinkedBy): Promise<InboxReceipt> {
  const expense = await expenseOf(storage, receipt, line);
  await checkExpenseInput(storage, expense);
  await originalBytes(storage, receipt);
  const link: ReceiptLink = { account: line.account, key: line.key, by, expense, expenseDir: null, dirsBefore: await filedDirs(storage, expense) };
  return finishLink(storage, await saveReceipt(storage, { ...receipt, state: ReceiptState.Linking, link }), link);
}

async function finishUndo(storage: InvoiceStorage, receipt: InboxReceipt, link: ReceiptLink): Promise<InboxReceipt> {
  if (link.expenseDir !== null && !(await removeLinkExpense(storage, receipt, link, link.expenseDir))) {
    await saveReceipt(storage, { ...receipt, state: ReceiptState.Linked });
    throw new InvoiceError([{ path: EXPENSE, message: `${link.expenseDir} was changed after the link, so it is kept` }]);
  }
  const others = receipt.undoneLines.filter(({ account, key }) => account !== link.account || key !== link.key);
  return putBack(storage, receipt, link, [...others, { account: link.account, key: link.key }]);
}

async function checkNotShared(storage: InvoiceStorage, link: ReceiptLink): Promise<void> {
  const ledgers = await Promise.all((await listBankAccounts(storage)).map((account) => readLedger(storage, account)));
  const isOther = (line: LedgerLine): boolean => line.account !== link.account || line.key !== link.key;
  if (ledgers.flat().some((line) => line.proof?.kind === ProofKind.Expense && line.proof.ref === link.expenseDir && isOther(line))) {
    throw new InvoiceError([{ path: EXPENSE, message: `${link.expenseDir ?? ''} also proves another bank line; remove that link first` }]);
  }
}

/** Undoes a finished link: its expense goes, the line opens and the receipt waits; the pair is remembered. */
export async function startUndo(storage: InvoiceStorage, receipt: InboxReceipt, link: ReceiptLink): Promise<InboxReceipt> {
  await checkNotShared(storage, link);
  await originalBytes(storage, receipt);
  return finishUndo(storage, await saveReceipt(storage, { ...receipt, state: ReceiptState.Undoing }), link);
}

/** Finishes the link or the undo a stopped run left halfway; any other receipt is returned as it is. */
export async function settle(storage: InvoiceStorage, receipt: InboxReceipt): Promise<InboxReceipt> {
  if (receipt.link !== null && receipt.state === ReceiptState.Linking) {
    return finishLink(storage, receipt, receipt.link);
  }
  return receipt.link !== null && receipt.state === ReceiptState.Undoing ? finishUndo(storage, receipt, receipt.link) : receipt;
}
