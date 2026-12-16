import { isOsFile, readJsonFile, toJson } from '../folder';
import type { InvoiceStorage } from '../storage';
import { InvoiceError } from '../types';
import { attempt } from './attempt';
import type { InboxList, InboxReceipt } from './receipt';
import { ReceiptState } from './ReceiptState';

export const INBOX_DIR = 'inbox';
export const INBOX_LOCK = 'receipt-inbox';
const RECEIPT_JSON = 'receipt.json';
const LABEL = 'receipt';
const WITH_LINK = new Set<unknown>([ReceiptState.Linking, ReceiptState.Linked, ReceiptState.Undoing]);

/** The folder of one receipt: inbox/<id>. */
export function receiptDir(id: string): string {
  return `${INBOX_DIR}/${id}`;
}

function recordPath(id: string): string {
  return `${receiptDir(id)}/${RECEIPT_JSON}`;
}

function isObject(value: unknown): boolean {
  return typeof value === 'object' && value !== null;
}

function isReceipt(value: Partial<InboxReceipt>): value is InboxReceipt {
  const hasDetails = isObject(value.values) && isObject(value.source) && Array.isArray(value.undoneLines);
  return hasDetails && isObject(value.link) === WITH_LINK.has(value.state) && typeof value.id === 'string' && typeof value.state === 'string' && typeof value.addedAt === 'string';
}

/** Reads one receipt of the inbox; throws InvoiceError when it is missing or damaged. */
export async function readInboxReceipt(storage: InvoiceStorage, id: string): Promise<InboxReceipt> {
  const path = recordPath(id);
  const raw = await readJsonFile<Partial<InboxReceipt>>(storage, path, LABEL);
  if (!isReceipt(raw)) {
    throw new InvoiceError([{ path: LABEL, message: `is damaged: ${path}` }]);
  }
  return raw;
}

/** Writes the record of a receipt that is in the inbox. */
export async function saveReceipt(storage: InvoiceStorage, receipt: InboxReceipt): Promise<InboxReceipt> {
  await storage.replace(recordPath(receipt.id), toJson(receipt));
  return receipt;
}

/** Writes the first record of a receipt, never over another. */
export async function writeNewReceipt(storage: InvoiceStorage, receipt: InboxReceipt): Promise<InboxReceipt> {
  await storage.writeNew(recordPath(receipt.id), toJson(receipt));
  return receipt;
}

/** Refuses a receipt that is not in the wanted state. */
export function requireState(receipt: InboxReceipt, wanted: ReceiptState): void {
  if (receipt.state !== wanted) {
    throw new InvoiceError([{ path: LABEL, message: `is ${receipt.state}, not ${wanted}` }]);
  }
}

/** Every receipt of the inbox in any state, oldest first; a folder whose record cannot be read is in broken. */
export async function listInbox(storage: InvoiceStorage): Promise<InboxList> {
  const ids = (await storage.list(INBOX_DIR)).filter((name) => !isOsFile(name));
  const recorded = await Promise.all(ids.map(async (id) => ((await storage.list(receiptDir(id))).includes(RECEIPT_JSON) ? [id] : [])));
  const read = await Promise.all(recorded.flat().map(async (id) => ({ id, ...(await attempt(() => readInboxReceipt(storage, id))) })));
  return {
    receipts: read.flatMap(({ value }) => value ?? []).sort((a, b) => a.addedAt.localeCompare(b.addedAt) || a.id.localeCompare(b.id)),
    broken: read.filter(({ value }) => value === null).map(({ id }) => receiptDir(id)),
  };
}
