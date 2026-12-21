import { describe, expect, it } from 'vitest';

import type { LedgerLine } from '../bank/bankLine';
import { ledgerPath } from '../bank/bankPaths';
import { readLedger } from '../bank/ledgerStore';
import { addExpense, listExpenses } from '../expenses/expenseFolder';
import { addReceipt } from '../expenses/expenseReceipt';
import { createMemoryStorage } from '../memoryStorage';
import { expenseInput } from '../testing/expenseFixtures';
import { cardLine, incoming, mailOf, NOW, storageWith } from '../testing/inboxFixtures';
import { MAIN_ACCOUNT } from '../testing/yearPackFixtures';
import { addInboxFiles } from './inbox';
import { matchReceipts, undoReceiptLink } from './matching';
import type { MatchResult } from './receipt';
import { listInbox } from './receiptStore';
import { SuggestionReason } from './SuggestionReason';

const L1 = cardLine('L1', '2026-11-15');

function shown({ linked, suggestions }: MatchResult): object {
  return { linked: linked.map(({ link }) => link?.key), lines: suggestions.map(({ lines }) => lines.map(({ line, reason }) => `${line.key} ${reason}`)) };
}

describe('matchReceipts with an undone pair', () => {
  it('AC-16 with a second line that arrives after the undo, links neither line by itself', async () => {
    const storage = await storageWith([L1]);
    const { added } = await addInboxFiles(storage, [incoming('a.pdf')], NOW);
    await undoReceiptLink(storage, added[0]?.receipt.id ?? '');
    const lines = JSON.parse(String(await storage.readText(ledgerPath(MAIN_ACCOUNT)))) as LedgerLine[];
    await storage.replace(ledgerPath(MAIN_ACCOUNT), JSON.stringify([...lines, cardLine('L2', '2026-11-16')]));

    const result = await matchReceipts(storage);

    expect(shown(result)).toEqual({ linked: [], lines: [[`L2 ${SuggestionReason.SeveralLines}`, `L1 ${SuggestionReason.Undone}`]] });
  });

  it('AC-16 with a second receipt that arrives after the undo, does not link it to that line by itself', async () => {
    const storage = await storageWith([L1]);
    const { added } = await addInboxFiles(storage, [incoming('a.pdf')], NOW);
    await undoReceiptLink(storage, added[0]?.receipt.id ?? '');

    const { matching } = await addInboxFiles(storage, [incoming('b.pdf')], NOW);

    expect({ linked: matching.linked, reasons: matching.suggestions.flatMap(({ lines }) => lines.map(({ reason }) => reason)).sort() })
      .toEqual({ linked: [], reasons: [SuggestionReason.SeveralReceipts, SuggestionReason.Undone] });
  });
});

describe('matchReceipts with an amount no line has', () => {
  it('AC-15 with three open lines within 5 days, suggests them closest amount first and leaves out the older one', async () => {
    const lines = [cardLine('FAR', '2026-11-15', -9000), cardLine('CLOSE', '2026-11-18', -842), cardLine('NEAR', '2026-11-14', -1000), cardLine('OLD', '2026-11-01', -841)];
    const storage = await storageWith(lines);

    const { matching } = await addInboxFiles(storage, [incoming('a.pdf', { amountCents: 847 })], NOW);

    const reason = SuggestionReason.AmountDiffers;
    expect(shown(matching)).toEqual({ linked: [], lines: [[`CLOSE ${reason}`, `NEAR ${reason}`, `FAR ${reason}`]] });
  });
});

describe('matchReceipts with two receipts on one expense', () => {
  it('AC-15 with a line for each receipt, links that expense to neither line and asks', async () => {
    const storage = await storageWith([L1, cardLine('L2', '2026-10-02')]);
    const files = [incoming('a.pdf'), incoming('b.pdf', { date: '2026-10-01' })];
    const { dir } = await addExpense(storage, expenseInput());
    await addReceipt(storage, dir, files.map(({ name, bytes }) => ({ name, bytes })));

    const { matching } = await addInboxFiles(storage, files, NOW);

    const asks = SuggestionReason.AlreadyEntered;
    expect({ linked: matching.linked.length, best: matching.suggestions.map(({ lines }) => lines[0]?.reason), entered: matching.suggestions.map(({ existing }) => existing.map(({ ref }) => ref)), proofs: (await readLedger(storage, MAIN_ACCOUNT)).map(({ proof }) => proof) })
      .toEqual({ linked: 0, best: [asks, asks], entered: [[dir], [dir]], proofs: [null, null] });
  });
});

describe('two calls at once', () => {
  it('AC-14 with two matching runs, files one expense', async () => {
    const storage = await storageWith([]);
    await addInboxFiles(storage, [incoming('a.pdf')], NOW);
    await storage.replace(ledgerPath(MAIN_ACCOUNT), JSON.stringify([L1]));

    const runs = await Promise.all([matchReceipts(storage), matchReceipts(storage)]);

    expect({ linked: runs.map(({ linked }) => linked.length), expenses: (await listExpenses(storage)).expenses.length }).toEqual({ linked: [1, 0], expenses: 1 });
  });

  it('AC-11 with one mail part collected twice, adds it once', async () => {
    const storage = createMemoryStorage();

    await Promise.all(['a.pdf', 'b.pdf'].map((name) => addInboxFiles(storage, [incoming(name, {}, mailOf('m1', '1'))], NOW)));

    expect((await listInbox(storage)).receipts.length).toBe(1);
  });
});

describe('matchReceipts with an invoice and its receipt in one mail', () => {
  it('with both parts fitting one line, counts them as one document and links the line by itself', async () => {
    const storage = await storageWith([L1]);
    const files = [incoming('invoice.pdf', {}, mailOf('m1', '1')), incoming('receipt.pdf', {}, mailOf('m1', '2'))];

    const { matching } = await addInboxFiles(storage, files, NOW);

    expect(matching.linked.map(({ link }) => link?.key)).toEqual(['L1']);
  });

  it('with two mails fitting one line, links neither and names several receipts', async () => {
    const storage = await storageWith([L1]);
    const files = [incoming('a.pdf', {}, mailOf('m1', '1')), incoming('b.pdf', {}, mailOf('m2', '1'))];

    const { matching } = await addInboxFiles(storage, files, NOW);

    expect(shown(matching)).toEqual({ linked: [], lines: [[`L1 ${SuggestionReason.SeveralReceipts}`], [`L1 ${SuggestionReason.SeveralReceipts}`]] });
  });
});
