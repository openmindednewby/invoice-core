import type { LedgerLine, LineRef } from '../bank/bankLine';
import { readLedger } from '../bank/ledgerStore';
import { isOsFile, readJsonFile, toJson } from '../folder';
import type { InvoiceStorage } from '../storage';
import { InvoiceError } from '../types';
import { attempt } from './attempt';
import type { InboxList, InboxReceipt, ReceiptLink } from './receipt';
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

/** The id of the receipt in an inbox folder. */
export function idOfDir(dir: string): string {
  return dir.slice(INBOX_DIR.length + 1);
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

async function readStored(storage: InvoiceStorage, id: string): Promise<InboxReceipt> {
  const path = recordPath(id);
  const raw = await readJsonFile<Partial<InboxReceipt>>(storage, path, LABEL);
  if (!isReceipt(raw)) {
    throw new InvoiceError([{ path: LABEL, message: `is damaged: ${path}` }]);
  }
  return raw;
}

function isHeldBy(line: LedgerLine | undefined, { record }: ReceiptLink): boolean {
  return record !== null && line?.proof?.kind === record.kind && line.proof.ref === record.ref;
}

/** Undone pairs with one more, each once. */
export function withUndone(undoneLines: LineRef[], { account, key }: LineRef): LineRef[] {
  return [...undoneLines.filter((line) => line.account !== account || line.key !== key), { account, key }];
}

async function asLinkStands(storage: InvoiceStorage, receipts: InboxReceipt[]): Promise<InboxReceipt[]> {
  const accounts = [...new Set(receipts.flatMap(({ state, link }) => (state === ReceiptState.Linked && link !== null ? [link.account] : [])))];
  const ledgers = new Map(await Promise.all(accounts.map(async (account) => [account, (await attempt(() => readLedger(storage, account))).value] as const)));
  return receipts.map((receipt) => {
    const { state, link, undoneLines } = receipt;
    const lines = link === null ? null : (ledgers.get(link.account) ?? null);
    if (state !== ReceiptState.Linked || link === null || lines === null || isHeldBy(lines.find(({ key }) => key === link.key), link)) {
      return receipt;
    }
    return { ...receipt, state: ReceiptState.Waiting, link: null, undoneLines: withUndone(undoneLines, link) };
  });
}

/** Reads one receipt; a link the owner changed on the bank line reads as waiting; throws InvoiceError when damaged. */
export async function readInboxReceipt(storage: InvoiceStorage, id: string): Promise<InboxReceipt> {
  const stored = await readStored(storage, id);
  return (await asLinkStands(storage, [stored]))[0] ?? stored;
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
  const read = await Promise.all(recorded.flat().map(async (id) => ({ id, ...(await attempt(() => readStored(storage, id))) })));
  const receipts = await asLinkStands(storage, read.flatMap(({ value }) => value ?? []));
  receipts.sort((a, b) => a.addedAt.localeCompare(b.addedAt) || a.id.localeCompare(b.id));
  return {
    receipts,
    broken: read.filter(({ value }) => value === null).map(({ id }) => receiptDir(id)),
  };
}
