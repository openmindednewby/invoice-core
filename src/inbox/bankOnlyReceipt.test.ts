import { describe, expect, it } from 'vitest';

import { fileBankOnly } from '../bank/bankOnly';
import { readLedger } from '../bank/ledgerStore';
import { listExpenses } from '../expenses/expenseFolder';
import type { InvoiceStorage } from '../storage';
import { cardLine, incoming, NOW, storageWith } from '../testing/inboxFixtures';
import { MAIN_ACCOUNT } from '../testing/yearPackFixtures';
import { addInboxFiles } from './inbox';
import { linkReceipt } from './matching';
import { ReceiptState } from './ReceiptState';

const LINE = cardLine('L1', '2026-11-15');
const LINE_REF = { account: MAIN_ACCOUNT, key: 'L1' };

async function filedBankOnly(): Promise<InvoiceStorage> {
  const storage = await storageWith([LINE]);
  await fileBankOnly(storage, [LINE_REF], 'meals-and-entertainment');
  return storage;
}

async function proofState(storage: InvoiceStorage): Promise<{ expenses: number; receipts: number[]; proof: unknown[]; lineFiles: number | undefined; sameDir: boolean }> {
  const { expenses } = await listExpenses(storage);
  const [line] = await readLedger(storage, MAIN_ACCOUNT);
  return {
    expenses: expenses.length, receipts: expenses.map(({ receiptFiles }) => receiptFiles.length), proof: expenses.map(({ proof }) => proof),
    lineFiles: line?.proof?.files.length, sameDir: line?.proof?.ref === expenses[0]?.dir,
  };
}

describe('matchReceipts with a bank line only', () => {
  it('AC-43 with a fitting receipt arriving, links it to the same expense and the receipt becomes the proof', async () => {
    const storage = await filedBankOnly();

    const { added } = await addInboxFiles(storage, [incoming('a.pdf')], NOW);

    expect({ state: added[0]?.receipt.state, ...(await proofState(storage)) })
      .toEqual({ state: ReceiptState.Linked, expenses: 1, receipts: [1], proof: [undefined], lineFiles: 1, sameDir: true });
  });
});

describe('linkReceipt with a bank line only', () => {
  it('AC-43 with the owner linking a receipt by hand as a new expense, puts it on the filed expense and makes no second one', async () => {
    const storage = await filedBankOnly();
    const { added } = await addInboxFiles(storage, [incoming('b.pdf', { amountCents: 650 })], NOW);

    await linkReceipt(storage, added[0]?.receipt.id ?? '', LINE_REF, { record: null });

    expect(await proofState(storage)).toEqual({ expenses: 1, receipts: [1], proof: [undefined], lineFiles: 1, sameDir: true });
  });
});
