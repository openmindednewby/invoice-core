import { describe, expect, it } from 'vitest';

import { readLedger } from '../bank/ledgerStore';
import { linkProof } from '../bank/proof';
import { ProofKind } from '../bank/ProofKind';
import { listExpenses, readExpense, saveExpense } from '../expenses/expenseFolder';
import type { InvoiceStorage } from '../storage';
import { cardLine, filesOf, incoming, NOW, stoppingAt, storageWith } from '../testing/inboxFixtures';
import { MAIN_ACCOUNT } from '../testing/yearPackFixtures';
import { addInboxFiles, saveReceiptValues } from './inbox';
import { matchReceipts, undoReceiptLink } from './matching';
import { listInbox } from './receiptStore';
import { ReceiptState } from './ReceiptState';

const L1 = cardLine('L1', '2026-11-15');
const MOST_WRITES = 20;
const AFTER_EXPENSE = 3;

interface Started {
  storage: InvoiceStorage;
  id: string;
}

interface Interruptions {
  stops: number[];
  wrong: number[];
}

async function readyToLink(): Promise<Started> {
  const storage = await storageWith([L1]);
  const { added } = await addInboxFiles(storage, [incoming('a.pdf', { date: null })], NOW);
  const id = added[0]?.receipt.id ?? '';
  await saveReceiptValues(storage, id, incoming('a.pdf').values);
  return { storage, id };
}

async function alreadyLinked(): Promise<Started> {
  const started = await readyToLink();
  await matchReceipts(started.storage);
  return started;
}

async function interruptEachWrite(start: () => Promise<Started>, work: (storage: InvoiceStorage, id: string) => Promise<unknown>, expected: Record<string, string>): Promise<Interruptions> {
  const stops: number[] = [];
  const wrong: number[] = [];
  for (let write = 1; write < MOST_WRITES; write += 1) {
    const { storage, id } = await start();
    const stopped = await work(stoppingAt(storage, write), id).then(() => false, () => true);
    if (stopped) {
      stops.push(write);
      await work(storage, id);
    }
    if (JSON.stringify(await filesOf(storage)) !== JSON.stringify(expected)) {
      wrong.push(write);
    }
  }
  return { stops, wrong };
}

describe('matchReceipts after a stop halfway', () => {
  it('AC-14 with a stop at each write of a link, a rerun ends with the same folder as an unbroken run', async () => {
    const clean = await readyToLink();
    await matchReceipts(clean.storage);
    const expected = await filesOf(clean.storage);

    const { stops, wrong } = await interruptEachWrite(readyToLink, matchReceipts, expected);

    expect({ stopped: stops.length >= 6, filed: Object.keys(expected).some((path) => path.startsWith('expenses/')), wrong }).toEqual({ stopped: true, filed: true, wrong: [] });
  });

  it('AC-16 with an expense changed between a stop and the rerun, finishes the link and keeps the edit', async () => {
    const { storage } = await readyToLink();
    await matchReceipts(stoppingAt(storage, AFTER_EXPENSE + 1)).catch(() => undefined);
    const dir = (await listExpenses(storage)).expenses[0]?.dir ?? 'none';
    await saveExpense(storage, { ...(await readExpense(storage, dir)), description: 'Client coffee' });

    await matchReceipts(storage);

    const { expenses } = await listExpenses(storage);
    expect({ expenses: expenses.map(({ description, receiptFiles }) => [description, receiptFiles]), proof: (await readLedger(storage, MAIN_ACCOUNT))[0]?.proof?.ref })
      .toEqual({ expenses: [['Client coffee', ['a.pdf']]], proof: dir });
  });

  it('AC-16 with a line linked by hand between a stop and the rerun, keeps that link and puts the receipt back in waiting', async () => {
    const { storage } = await readyToLink();
    await matchReceipts(stoppingAt(storage, AFTER_EXPENSE + 1)).catch(() => undefined);
    const halfway = (await listExpenses(storage)).expenses.length;
    await linkProof(storage, { account: MAIN_ACCOUNT, key: 'L1' }, ProofKind.Invoice, '2026-001');

    await matchReceipts(storage);

    expect({ halfway, state: (await listInbox(storage)).receipts[0]?.state, expenses: (await listExpenses(storage)).expenses, proof: (await readLedger(storage, MAIN_ACCOUNT))[0]?.proof?.ref })
      .toEqual({ halfway: 1, state: ReceiptState.Waiting, expenses: [], proof: '2026-001' });
  });
});

describe('undoReceiptLink after a stop halfway', () => {
  it('AC-16 with a stop at each write of an undo, a second undo ends with the same folder as an unbroken one', async () => {
    const clean = await alreadyLinked();
    await undoReceiptLink(clean.storage, clean.id);
    const expected = await filesOf(clean.storage);

    const { stops, wrong } = await interruptEachWrite(alreadyLinked, undoReceiptLink, expected);

    expect({ stopped: stops.length >= 5, filed: Object.keys(expected).some((path) => path.startsWith('expenses/')), wrong }).toEqual({ stopped: true, filed: false, wrong: [] });
  });
});
