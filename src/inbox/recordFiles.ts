import { ProofKind } from '../bank/ProofKind';
import { readBill, saveBill } from '../bills/billFolder';
import { addProof, billLock, freeName, PROOF_DIR } from '../bills/billProof';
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

async function dropName(storage: InvoiceStorage, { kind, ref }: RecordRef, dropped: string): Promise<void> {
  const isKept = (name: string): boolean => name !== dropped;
  if (kind === ProofKind.Bill) {
    const bill = await readBill(storage, ref);
    await saveBill(storage, { ...bill, proofFiles: bill.proofFiles.filter(isKept) });
  } else {
    const expense = await readExpense(storage, ref);
    await saveExpense(storage, { ...expense, receiptFiles: expense.receiptFiles.filter(isKept) });
  }
}

/** The name the original will get in a record, or in a new expense when null. */
export async function plannedName(storage: InvoiceStorage, record: RecordRef | null, { fileName }: InboxReceipt): Promise<string> {
  const taken = record === null ? [] : await storage.list(filesFolder(record));
  return freeName(fileName ?? '', new Set(taken.map((name) => name.toLowerCase())));
}

/** Attaches the original and returns its name there; null when the owner attached the same file meanwhile. */
export async function attachOriginal(storage: InvoiceStorage, record: RecordRef, receipt: InboxReceipt, planned: string): Promise<string | null> {
  const bytes = await originalBytes(storage, receipt);
  const attached = await attachedNames(storage, record);
  const copies = await copiesIn(storage, filesFolder(record), bytes);
  if (copies.some((name) => attached.includes(name))) {
    return copies.includes(planned) && attached.includes(planned) ? planned : null;
  }
  await removeFiles(storage, filesFolder(record), copies);
  const files = [{ name: receipt.fileName ?? '', bytes }];
  const names = record.kind === ProofKind.Bill ? (await addProof(storage, record.ref, files, null)).proofFiles : (await addReceipt(storage, record.ref, files)).receiptFiles;
  return names[names.length - 1] ?? null;
}

/** Takes the copy a link added off an expense or bill again and leaves everything else in it. */
export async function detachOriginal(storage: InvoiceStorage, record: RecordRef, receipt: InboxReceipt, name: string): Promise<void> {
  const bytes = await originalBytes(storage, receipt);
  await storage.withLock(record.kind === ProofKind.Bill ? billLock(record.ref) : expenseLock(record.ref), async () => {
    const copies = await copiesIn(storage, filesFolder(record), bytes);
    if (copies.includes(name)) {
      await dropName(storage, record, name);
      await removeFiles(storage, filesFolder(record), [name]);
    }
  });
}
