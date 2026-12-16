import { ProofKind } from '../bank/ProofKind';
import { readBill, saveBill } from '../bills/billFolder';
import { addProof, billLock, PROOF_DIR } from '../bills/billProof';
import { readExpense, saveExpense } from '../expenses/expenseFolder';
import { expenseLock, RECEIPT_DIR } from '../expenses/expensePaths';
import { addReceipt } from '../expenses/expenseReceipt';
import { sameBytes } from '../folder';
import type { InvoiceStorage } from '../storage';
import { InvoiceError } from '../types';
import type { InboxReceipt, RecordRef } from './receipt';

/** The stored bytes of a receipt; throws InvoiceError when its file is gone. */
export async function originalBytes(storage: InvoiceStorage, { file }: InboxReceipt): Promise<Uint8Array> {
  const bytes = file === null ? null : await storage.readBytes(file);
  if (bytes === null) {
    throw new InvoiceError([{ path: 'file', message: `file not found: ${file ?? 'no file'}` }]);
  }
  return bytes;
}

/** The names in a folder whose files hold exactly these bytes. */
export async function copiesIn(storage: InvoiceStorage, folder: string, bytes: Uint8Array): Promise<string[]> {
  const copies = await Promise.all((await storage.list(folder)).map(async (name) => {
    const stored = await storage.readBytes(`${folder}/${name}`);
    return stored !== null && sameBytes(stored, bytes) ? [name] : [];
  }));
  return copies.flat();
}

/** Deletes the named files of a folder. */
export async function removeFiles(storage: InvoiceStorage, folder: string, names: string[]): Promise<void> {
  for (const name of names) {
    await storage.remove(`${folder}/${name}`);
  }
}

function filesFolder({ kind, ref }: RecordRef): string {
  return `${ref}/${kind === ProofKind.Bill ? PROOF_DIR : RECEIPT_DIR}`;
}

async function attachedNames(storage: InvoiceStorage, { kind, ref }: RecordRef): Promise<string[]> {
  return kind === ProofKind.Bill ? (await readBill(storage, ref)).proofFiles : (await readExpense(storage, ref)).receiptFiles;
}

async function dropNames(storage: InvoiceStorage, { kind, ref }: RecordRef, dropped: string[]): Promise<void> {
  const isKept = (name: string): boolean => !dropped.includes(name);
  if (kind === ProofKind.Bill) {
    const bill = await readBill(storage, ref);
    await saveBill(storage, { ...bill, proofFiles: bill.proofFiles.filter(isKept) });
  } else {
    const expense = await readExpense(storage, ref);
    await saveExpense(storage, { ...expense, receiptFiles: expense.receiptFiles.filter(isKept) });
  }
}

/** Attaches the original to an expense or bill once, clearing a copy a stopped run left unrecorded. */
export async function attachOriginal(storage: InvoiceStorage, record: RecordRef, receipt: InboxReceipt): Promise<void> {
  const bytes = await originalBytes(storage, receipt);
  const attached = await attachedNames(storage, record);
  const copies = await copiesIn(storage, filesFolder(record), bytes);
  if (copies.some((name) => attached.includes(name))) {
    return;
  }
  await removeFiles(storage, filesFolder(record), copies);
  const files = [{ name: receipt.fileName ?? '', bytes }];
  await (record.kind === ProofKind.Bill ? addProof(storage, record.ref, files, null) : addReceipt(storage, record.ref, files));
}

/** Takes the original off an expense or bill again and leaves everything else in it. */
export async function detachOriginal(storage: InvoiceStorage, record: RecordRef, receipt: InboxReceipt): Promise<void> {
  const bytes = await originalBytes(storage, receipt);
  await storage.withLock(record.kind === ProofKind.Bill ? billLock(record.ref) : expenseLock(record.ref), async () => {
    const copies = await copiesIn(storage, filesFolder(record), bytes);
    if (copies.length > 0) {
      await dropNames(storage, record, copies);
      await removeFiles(storage, filesFolder(record), copies);
    }
  });
}
