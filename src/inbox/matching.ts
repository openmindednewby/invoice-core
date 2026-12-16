import type { LineRef } from '../bank/bankLine';
import { findLine } from '../bank/ledgerStore';
import type { InvoiceStorage } from '../storage';
import { InvoiceError } from '../types';
import { attempt } from './attempt';
import { LinkedBy } from './LinkedBy';
import { openLines, takesReceipt } from './openLines';
import type { OpenLine } from './openLines';
import type { InboxReceipt, MatchProblem, MatchResult } from './receipt';
import { settle, startLink, startUndo } from './receiptLink';
import { ReceiptState } from './ReceiptState';
import { INBOX_LOCK, listInbox, readInboxReceipt, requireState } from './receiptStore';
import { sureMatches, suggestLines } from './suggest';

const UNFINISHED = new Set<string>([ReceiptState.Linking, ReceiptState.Undoing]);
const NEEDS_NO_RECEIPT = 'needs no receipt, or already has a document';

interface Outcome {
  receipts: InboxReceipt[];
  problems: MatchProblem[];
}

function problemOf(receiptId: string | null, errors: MatchProblem['errors']): MatchProblem[] {
  return errors.length === 0 ? [] : [{ receiptId, errors }];
}

async function settleAll(storage: InvoiceStorage, receipts: InboxReceipt[]): Promise<Outcome> {
  const outcome: Outcome = { receipts: [], problems: [] };
  for (const receipt of receipts.filter(({ state }) => UNFINISHED.has(state))) {
    const { value, errors } = await attempt(() => settle(storage, receipt));
    outcome.receipts.push(...(value === null ? [] : [value]));
    outcome.problems.push(...problemOf(receipt.id, errors));
  }
  return outcome;
}

async function linkSure(storage: InvoiceStorage, waiting: InboxReceipt[], lines: OpenLine[]): Promise<Outcome> {
  const outcome: Outcome = { receipts: [], problems: [] };
  for (const { receipt, line } of sureMatches(waiting, lines)) {
    const { value, errors } = await attempt(() => startLink(storage, receipt, line.line, LinkedBy.App));
    outcome.receipts.push(...(value?.state === ReceiptState.Linked ? [value] : []));
    outcome.problems.push(...problemOf(receipt.id, errors));
  }
  return outcome;
}

function stillOpen(lines: OpenLine[], linked: InboxReceipt[]): OpenLine[] {
  return lines.filter(({ line }) => !linked.some(({ link }) => link?.account === line.account && link.key === line.key));
}

/** Finishes interrupted links, links sure matches and suggests lines for the rest; call it holding INBOX_LOCK. */
export async function runMatching(storage: InvoiceStorage): Promise<MatchResult> {
  const { receipts } = await listInbox(storage);
  const settled = await settleAll(storage, receipts);
  const finished = settled.receipts.filter(({ state }) => state === ReceiptState.Linked);
  const waiting = [...receipts, ...settled.receipts].filter(({ state }) => state === ReceiptState.Waiting);
  const open = waiting.length === 0 ? { value: [], errors: [] } : await attempt(() => openLines(storage, waiting));
  if (open.value === null) {
    return { linked: finished, suggestions: [], problems: [...settled.problems, ...problemOf(null, open.errors)] };
  }
  const sure = await linkSure(storage, waiting, open.value);
  const linkedIds = new Set(sure.receipts.map(({ id }) => id));
  return {
    linked: [...finished, ...sure.receipts], suggestions: suggestLines(waiting.filter(({ id }) => !linkedIds.has(id)), stillOpen(open.value, sure.receipts)),
    problems: [...settled.problems, ...sure.problems],
  };
}

/** Links each waiting receipt that has one sure bank line and suggests lines for the others; safe to repeat. */
export function matchReceipts(storage: InvoiceStorage): Promise<MatchResult> {
  return storage.withLock(INBOX_LOCK, () => runMatching(storage));
}

/** Links a waiting receipt to the bank line the owner chose, the same way a sure match is linked. */
export function linkReceipt(storage: InvoiceStorage, id: string, target: LineRef): Promise<InboxReceipt> {
  return storage.withLock(INBOX_LOCK, async () => {
    const receipt = await settle(storage, await readInboxReceipt(storage, id));
    requireState(receipt, ReceiptState.Waiting);
    const line = await findLine(storage, target);
    const linked = line !== undefined && takesReceipt(line) ? await startLink(storage, receipt, line, LinkedBy.Owner) : receipt;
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
