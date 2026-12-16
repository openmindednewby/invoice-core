import type { LineRef } from '../bank/bankLine';
import { findLine } from '../bank/ledgerStore';
import type { InvoiceStorage } from '../storage';
import { InvoiceError } from '../types';
import type { FieldError } from '../types';
import { attempt } from './attempt';
import { existingCosts, readCostRecords, safeChoice } from './existingCosts';
import type { CostRecords } from './existingCosts';
import { LinkedBy } from './LinkedBy';
import { readBankLines, recordKey } from './openLines';
import type { OpenLine } from './openLines';
import type { InboxList, InboxReceipt, LinkChoice, MatchProblem, MatchResult } from './receipt';
import { settle, startLink, startUndo } from './receiptLink';
import { ReceiptState } from './ReceiptState';
import { idOfDir, INBOX_LOCK, listInbox, readInboxReceipt, requireState } from './receiptStore';
import { sureMatches, suggestLines } from './suggest';
import type { MatchInput } from './suggest';

const UNFINISHED = new Set<string>([ReceiptState.Linking, ReceiptState.Undoing]);
const NEEDS_NO_RECEIPT = 'needs no receipt, or already has a document';
const RECORD = 'record';

interface Outcome {
  receipts: InboxReceipt[];
  problems: MatchProblem[];
}

interface BankAndCosts extends CostRecords {
  open: OpenLine[];
}

function problemOf(receiptId: string | null, errors: FieldError[]): MatchProblem[] {
  return errors.length === 0 ? [] : [{ receiptId, errors }];
}

function unreadable(broken: string[], path = RECORD): FieldError[] {
  return broken.map((dir) => ({ path, message: `cannot be read: ${dir}` }));
}

async function settleAll(storage: InvoiceStorage, { receipts, broken }: InboxList): Promise<Outcome> {
  const problems = broken.map((dir) => ({ receiptId: idOfDir(dir), errors: unreadable([dir], 'receipt') }));
  const outcome: Outcome = { receipts: [], problems };
  for (const receipt of receipts.filter(({ state }) => UNFINISHED.has(state))) {
    const { value, errors } = await attempt(() => settle(storage, receipt));
    outcome.receipts.push(...(value === null ? [] : [value]));
    outcome.problems.push(...problemOf(receipt.id, errors));
  }
  return outcome;
}

async function readBankAndCosts(storage: InvoiceStorage, waiting: InboxReceipt[]): Promise<BankAndCosts> {
  const { open, proven } = await readBankLines(storage, waiting);
  return { open, ...(await readCostRecords(storage, proven)) };
}

async function linkSure(storage: InvoiceStorage, input: MatchInput): Promise<Outcome> {
  const outcome: Outcome = { receipts: [], problems: [] };
  for (const { receipt, line, record } of sureMatches(input)) {
    const { value, errors } = await attempt(() => startLink(storage, receipt, line.line, { by: LinkedBy.App, record }));
    outcome.receipts.push(...(value?.state === ReceiptState.Linked ? [value] : []));
    outcome.problems.push(...problemOf(receipt.id, errors));
  }
  return outcome;
}

function afterLinks({ waiting, lines, records, broken }: MatchInput, linked: InboxReceipt[]): MatchInput {
  const used = new Set(linked.flatMap(({ link }) => (link === null || link.record === null ? [] : [recordKey(link.record)])));
  return {
    broken,
    waiting: waiting.filter(({ id }) => !linked.some((receipt) => receipt.id === id)),
    lines: lines.filter(({ line }) => !linked.some(({ link }) => link?.account === line.account && link.key === line.key)),
    records: records.map((record) => (used.has(recordKey(record.cost)) ? { ...record, cost: { ...record.cost, linked: true } } : record)),
  };
}

/** Finishes interrupted links, links sure matches and suggests lines for the rest; call it holding INBOX_LOCK. */
export async function runMatching(storage: InvoiceStorage): Promise<MatchResult> {
  const inbox = await listInbox(storage);
  const { receipts } = inbox;
  const settled = await settleAll(storage, inbox);
  const finished = settled.receipts.filter(({ state }) => state === ReceiptState.Linked);
  const waiting = [...receipts, ...settled.receipts].filter(({ state }) => state === ReceiptState.Waiting);
  if (waiting.length === 0) {
    return { linked: finished, suggestions: [], problems: settled.problems };
  }
  const { value, errors } = await attempt(() => readBankAndCosts(storage, waiting));
  if (value === null) {
    return { linked: finished, suggestions: [], problems: [...settled.problems, ...problemOf(null, errors)] };
  }
  const input: MatchInput = { waiting, lines: value.open, records: value.records, broken: value.broken };
  const sure = value.broken.length === 0 ? await linkSure(storage, input) : { receipts: [], problems: problemOf(null, unreadable(value.broken)) };
  return { linked: [...finished, ...sure.receipts], suggestions: suggestLines(afterLinks(input, sure.receipts)), problems: [...settled.problems, ...sure.problems] };
}

/** The result of a matching run that could not finish, for callers whose own work is already saved. */
export function matchingFailed(error: unknown): MatchResult {
  return { linked: [], suggestions: [], problems: problemOf(null, [{ path: 'matching', message: error instanceof Error ? error.message : String(error) }]) };
}

/** Links each waiting receipt that has one sure bank line and suggests lines for the others; safe to repeat. */
export function matchReceipts(storage: InvoiceStorage): Promise<MatchResult> {
  return storage.withLock(INBOX_LOCK, () => runMatching(storage));
}

function checkedChoice(receipt: InboxReceipt, line: OpenLine, { records, broken }: CostRecords, choice: LinkChoice | undefined): LinkChoice {
  if (choice === undefined) {
    const existing = existingCosts(receipt, [line], records);
    const safe = safeChoice(existing, line);
    if (safe !== null && broken.length === 0) {
      return safe;
    }
    const entered = existing.map(({ ref }) => ({ path: RECORD, message: `already entered as ${ref}; choose it or a new expense` }));
    throw new InvoiceError([...(safe === null ? entered : []), ...unreadable(broken)]);
  }
  const { record } = choice;
  if (record !== null && !records.some(({ cost }) => recordKey(cost) === recordKey(record))) {
    throw new InvoiceError([{ path: RECORD, message: `no expense or bill ${record.ref}` }]);
  }
  return choice;
}

/** Links a waiting receipt to the owner's line; choice picks a record already entered, or a new expense when null. */
export function linkReceipt(storage: InvoiceStorage, id: string, target: LineRef, choice?: LinkChoice): Promise<InboxReceipt> {
  return storage.withLock(INBOX_LOCK, async () => {
    const receipt = await settle(storage, await readInboxReceipt(storage, id));
    requireState(receipt, ReceiptState.Waiting);
    const found = await findLine(storage, target);
    const { open, ...costs } = await readBankAndCosts(storage, [receipt]);
    const line = open.find((candidate) => candidate.line.key === found?.key && candidate.line.account === found.account);
    const linked = line === undefined ? receipt
      : await startLink(storage, receipt, line.line, { by: LinkedBy.Owner, record: checkedChoice(receipt, line, costs, choice).record });
    if (linked.state !== ReceiptState.Linked) {
      throw new InvoiceError([{ path: 'line', message: NEEDS_NO_RECEIPT }]);
    }
    return linked;
  });
}

/** Puts a linked receipt back in waiting and removes what the link made; refuses when its expense changed. */
export function undoReceiptLink(storage: InvoiceStorage, id: string): Promise<InboxReceipt> {
  return storage.withLock(INBOX_LOCK, async () => {
    const stored = await readInboxReceipt(storage, id);
    const receipt = await settle(storage, stored);
    if (stored.state === ReceiptState.Undoing) {
      return receipt;
    }
    requireState(receipt, ReceiptState.Linked);
    return receipt.link === null ? receipt : startUndo(storage, receipt, receipt.link);
  });
}
