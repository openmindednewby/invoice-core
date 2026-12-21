import { checkProofTypes, extension } from '../bills/billProof';
import { sha256Hex } from '../sendLog';
import type { InvoiceStorage } from '../storage';
import { InvoiceError } from '../types';
import { matchingFailed, runMatching } from './matching';
import type { AddedFiles, AddedReceipt, InboxReceipt, IncomingFile, ReceiptMail, ReceiptValues } from './receipt';
import { ReceiptRoute } from './ReceiptRoute';
import { ReceiptState } from './ReceiptState';
import { INBOX_LOCK, listInbox, readInboxReceipt, receiptDir, requireState, saveReceipt, writeNewReceipt } from './receiptStore';
import { checkedValues } from './receiptValues';

const FILE = 'file';
const NOTHING_READ: ReceiptValues = { date: null, amountCents: null, currency: null, supplier: null, supplierVat: null, vatCents: null, category: null };

export interface InboxOptions {
  now?: () => Date;
}

function addedAt({ now = (): Date => new Date() }: InboxOptions): string {
  return now().toISOString();
}

function checkFiles(files: IncomingFile[]): void {
  checkProofTypes(files, FILE);
  const empty = files.find(({ bytes }) => bytes.length === 0);
  if (empty !== undefined) {
    throw new InvoiceError([{ path: FILE, message: `${empty.name} is empty` }]);
  }
}

function isSamePart(stored: ReceiptMail | null, mail: ReceiptMail | null): boolean {
  return stored !== null && mail !== null && mail.partId !== null && stored.messageId === mail.messageId && stored.partId === mail.partId;
}

function findKnown(known: InboxReceipt[], id: string, mail: ReceiptMail | null): InboxReceipt | undefined {
  return known.find((receipt) => receipt.id === id || isSamePart(receipt.source.mail, mail));
}

async function addKnown(storage: InvoiceStorage, found: InboxReceipt, mail: ReceiptMail | null): Promise<AddedReceipt> {
  if (mail !== null || found.state !== ReceiptState.Removed) {
    return { receipt: found, isNew: false, isBroughtBack: false };
  }
  return { receipt: await saveReceipt(storage, { ...found, state: ReceiptState.Waiting }), isNew: false, isBroughtBack: true };
}

async function addFile(storage: InvoiceStorage, known: InboxReceipt[], { name, bytes, mail, values }: IncomingFile, at: string): Promise<AddedReceipt> {
  const id = await sha256Hex(bytes);
  const found = findKnown(known, id, mail);
  if (found !== undefined) {
    return addKnown(storage, found, mail);
  }
  const file = `${receiptDir(id)}/original.${extension(name)}`;
  await storage.replace(file, bytes);
  const receipt = await writeNewReceipt(storage, {
    id, state: ReceiptState.Waiting, addedAt: at, source: { route: mail === null ? ReceiptRoute.File : ReceiptRoute.Mail, mail }, fileName: name, file, values, link: null, undoneLines: [],
  });
  return { receipt, isNew: true, isBroughtBack: false };
}

/** Keeps files in the inbox unchanged, each once, then matches; a removed receipt comes back only when its file is added by hand. */
export async function addInboxFiles(storage: InvoiceStorage, files: IncomingFile[], options: InboxOptions = {}): Promise<AddedFiles> {
  checkFiles(files);
  const checked = files.map((file) => ({ ...file, values: checkedValues(file.values) }));
  return storage.withLock(INBOX_LOCK, async () => {
    const { receipts: known } = await listInbox(storage);
    const added: AddedReceipt[] = [];
    for (const file of checked) {
      added.push(await addFile(storage, [...added.map(({ receipt }) => receipt).reverse(), ...known], file, addedAt(options)));
    }
    const matching = await runMatching(storage).catch(matchingFailed);
    const latest = new Map([...added.map(({ receipt }) => receipt), ...matching.linked].map((receipt) => [receipt.id, receipt]));
    return { added: added.map(({ receipt, ...rest }) => ({ ...rest, receipt: latest.get(receipt.id) ?? receipt })), matching };
  });
}

/** Lists a supplier mail that has no file as a document to download from the supplier, once per mail. */
export function addDownloadMail(storage: InvoiceStorage, mail: ReceiptMail, options: InboxOptions = {}): Promise<AddedReceipt> {
  return storage.withLock(INBOX_LOCK, async () => {
    const whole: ReceiptMail = { ...mail, partId: null };
    const id = await sha256Hex(new TextEncoder().encode(`mail:${mail.messageId}`));
    const found = findKnown((await listInbox(storage)).receipts, id, whole);
    if (found !== undefined) {
      return { receipt: found, isNew: false, isBroughtBack: false };
    }
    const receipt = await writeNewReceipt(storage, {
      id, state: ReceiptState.ToDownload, addedAt: addedAt(options), source: { route: ReceiptRoute.Mail, mail: whole }, fileName: null, file: null, values: NOTHING_READ, link: null, undoneLines: [],
    });
    return { receipt, isNew: true, isBroughtBack: false };
  });
}

function change(storage: InvoiceStorage, id: string, from: ReceiptState, changes: Partial<InboxReceipt>): Promise<InboxReceipt> {
  return storage.withLock(INBOX_LOCK, async () => {
    const receipt = await readInboxReceipt(storage, id);
    requireState(receipt, from);
    return saveReceipt(storage, { ...receipt, ...changes });
  });
}

/** Closes a "download from the supplier" mail; it stays in the inbox and never comes back. */
export function closeDownload(storage: InvoiceStorage, id: string): Promise<InboxReceipt> {
  return change(storage, id, ReceiptState.ToDownload, { state: ReceiptState.Closed });
}

/** Replaces the values of a waiting receipt with those the owner confirmed; call matchReceipts after it. */
export async function saveReceiptValues(storage: InvoiceStorage, id: string, values: ReceiptValues): Promise<InboxReceipt> {
  return change(storage, id, ReceiptState.Waiting, { values: checkedValues(values) });
}

/** Puts a waiting receipt aside as not the company's; it is never offered for a bank line and mail never adds it again. */
export function setAsideReceipt(storage: InvoiceStorage, id: string): Promise<InboxReceipt> {
  return change(storage, id, ReceiptState.Waiting, { state: ReceiptState.SetAside });
}

/** Makes a set-aside receipt waiting again; call matchReceipts after it. */
export function moveBackReceipt(storage: InvoiceStorage, id: string): Promise<InboxReceipt> {
  return change(storage, id, ReceiptState.SetAside, { state: ReceiptState.Waiting });
}

/** Takes a waiting receipt off the list; its file and record stay, so mail never adds it again and adding the file by hand brings it back. */
export function removeInboxReceipt(storage: InvoiceStorage, id: string): Promise<InboxReceipt> {
  return change(storage, id, ReceiptState.Waiting, { state: ReceiptState.Removed });
}
