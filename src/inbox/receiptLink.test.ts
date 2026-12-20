import { describe, expect, it } from 'vitest';

import { LineKind } from '../bank/LineKind';
import { readLedger } from '../bank/ledgerStore';
import { linkProof, unlinkProof } from '../bank/proof';
import { ProofKind } from '../bank/ProofKind';
import { listExpenses, readExpense, saveExpense } from '../expenses/expenseFolder';
import { addReceipt } from '../expenses/expenseReceipt';
import type { InvoiceStorage } from '../storage';
import { cardLine, filesOf, incoming, NOTHING_READ, NOW, storageWith } from '../testing/inboxFixtures';
import { MAIN_ACCOUNT, textBytes } from '../testing/yearPackFixtures';
import { addInboxFiles } from './inbox';
import { LinkedBy } from './LinkedBy';
import { linkReceipt, matchReceipts, undoReceiptLink } from './matching';
import { listInbox } from './receiptStore';
import { ReceiptState } from './ReceiptState';
import { SuggestionReason } from './SuggestionReason';

const L1 = cardLine('L1', '2026-11-15');
const L2 = cardLine('L2', '2026-11-16');

async function added(storage: InvoiceStorage, file = incoming('a.pdf')): Promise<string> {
  return (await addInboxFiles(storage, [file], NOW)).added[0]?.receipt.id ?? '';
}

async function linkedDir(storage: InvoiceStorage): Promise<string> {
  return (await listInbox(storage)).receipts[0]?.link?.record?.ref ?? 'none';
}

describe('undoReceiptLink', () => {
  it('AC-14 with a link made by the app, returns the line and the receipt to waiting and removes the expense', async () => {
    const storage = await storageWith([L1]);
    const id = await added(storage);

    const undone = await undoReceiptLink(storage, id);

    expect({ state: undone.state, link: undone.link, proof: (await readLedger(storage, MAIN_ACCOUNT))[0]?.proof, paths: Object.keys(await filesOf(storage)).filter((path) => path.startsWith('expenses')) })
      .toEqual({ state: ReceiptState.Waiting, link: null, proof: null, paths: [] });
  });

  it('AC-55 with the link the caller saw, undoes it', async () => {
    const storage = await storageWith([L1]);
    const id = await added(storage);

    const undone = await undoReceiptLink(storage, id, { account: MAIN_ACCOUNT, key: L1.key, by: LinkedBy.App });

    expect(undone.state).toBe(ReceiptState.Waiting);
  });

  it('AC-55 with a link the owner moved to another line since the caller saw it, refuses and keeps the new link', async () => {
    const storage = await storageWith([L1, L2]);
    const id = await added(storage);
    await linkReceipt(storage, id, { account: MAIN_ACCOUNT, key: L2.key });
    const before = await filesOf(storage);

    const refused = undoReceiptLink(storage, id, { account: MAIN_ACCOUNT, key: L1.key, by: LinkedBy.Owner });

    await expect(refused).rejects.toThrow('is now linked another way');
    expect(await filesOf(storage)).toEqual(before);
  });

  it('AC-55 with the same line linked again by the owner, refuses and keeps that link', async () => {
    const storage = await storageWith([L1]);
    const id = await added(storage);
    await undoReceiptLink(storage, id);
    await linkReceipt(storage, id, { account: MAIN_ACCOUNT, key: L1.key });

    const refused = undoReceiptLink(storage, id, { account: MAIN_ACCOUNT, key: L1.key, by: LinkedBy.App });

    await expect(refused).rejects.toThrow('is now linked another way');
  });

  it('AC-16 with an undone pair, never links it by itself again but suggests it', async () => {
    const storage = await storageWith([L1]);
    await undoReceiptLink(storage, await added(storage));

    const { linked, suggestions } = await matchReceipts(storage);

    expect({ linked, reasons: suggestions.map(({ lines }) => lines.map(({ reason }) => reason)) }).toEqual({ linked: [], reasons: [[SuggestionReason.Undone]] });
  });

  it('AC-16 with an expense the owner changed, refuses and keeps the edit and the link', async () => {
    const storage = await storageWith([L1]);
    const id = await added(storage);
    await saveExpense(storage, { ...(await readExpense(storage, await linkedDir(storage))), description: 'Client coffee' });
    const before = await filesOf(storage);

    const refused = undoReceiptLink(storage, id);

    await expect(refused).rejects.toThrow('was changed after the link');
    expect(await filesOf(storage)).toEqual(before);
  });

  it('AC-16 with a second receipt added to the expense, refuses and keeps it', async () => {
    const storage = await storageWith([L1]);
    const id = await added(storage);
    await addReceipt(storage, await linkedDir(storage), [{ name: 'slip.png', bytes: textBytes('slip') }]);
    const before = await filesOf(storage);

    const refused = undoReceiptLink(storage, id);

    await expect(refused).rejects.toThrow('was changed after the link');
    expect(await filesOf(storage)).toEqual(before);
  });

  it('AC-16 with the same file added again by hand to the expense the link made, refuses and keeps both', async () => {
    const storage = await storageWith([L1]);
    const id = await added(storage);
    await addReceipt(storage, await linkedDir(storage), [{ name: 'mine.pdf', bytes: incoming('a.pdf').bytes }]);
    const before = await filesOf(storage);

    const refused = undoReceiptLink(storage, id);

    await expect(refused).rejects.toThrow('was changed after the link');
    expect(await filesOf(storage)).toEqual(before);
  });

  it('AC-16 with another line linked by hand to the same expense, refuses', async () => {
    const storage = await storageWith([L1, cardLine('OTHER', '2026-11-30', -100)]);
    const id = await added(storage);
    await linkProof(storage, { account: MAIN_ACCOUNT, key: 'OTHER' }, ProofKind.Expense, await linkedDir(storage));

    const refused = undoReceiptLink(storage, id);

    await expect(refused).rejects.toThrow('also proves another bank line');
  });

  it('AC-16 with a line the owner linked to another document since, shows the receipt as waiting and keeps its expense', async () => {
    const storage = await storageWith([L1]);
    await added(storage);
    const dir = await linkedDir(storage);
    await linkProof(storage, { account: MAIN_ACCOUNT, key: 'L1' }, ProofKind.Invoice, '2026-001');

    const { linked, suggestions } = await matchReceipts(storage);

    expect({
      state: (await listInbox(storage)).receipts[0]?.state, linked, entered: suggestions.flatMap(({ existing }) => existing.map(({ ref }) => ref)),
      expenses: (await listExpenses(storage)).expenses.map((expense) => expense.dir), proof: (await readLedger(storage, MAIN_ACCOUNT))[0]?.proof?.ref,
    }).toEqual({ state: ReceiptState.Waiting, linked: [], entered: [dir], expenses: [dir], proof: '2026-001' });
  });

  it('AC-16 with a linked receipt and a ledger that cannot be read, still lists it as linked', async () => {
    const storage = await storageWith([L1]);
    await added(storage);
    await storage.replace(`bank/${MAIN_ACCOUNT}/lines.json`, '{');

    const { receipts } = await listInbox(storage);

    expect(receipts.map(({ state }) => state)).toEqual([ReceiptState.Linked]);
  });

  it('AC-16 with the original gone from the inbox, refuses by name and keeps the link', async () => {
    const storage = await storageWith([L1]);
    const id = await added(storage);
    await storage.remove(`inbox/${id}/original.pdf`);
    const before = await filesOf(storage);

    const refused = undoReceiptLink(storage, id);

    await expect(refused).rejects.toThrow(`file not found: inbox/${id}/original.pdf`);
    expect(await filesOf(storage)).toEqual(before);
  });

  it('AC-16 with a receipt that is not linked, refuses', async () => {
    const storage = await storageWith([L1, L2]);
    const id = await added(storage);

    const refused = undoReceiptLink(storage, id);

    await expect(refused).rejects.toThrow('receipt: is waiting, not linked');
  });
});

describe('linkReceipt', () => {
  it('AC-16 with a line chosen by the owner, links it as the owner and matching leaves it', async () => {
    const storage = await storageWith([L1, L2]);
    const id = await added(storage);

    const linked = await linkReceipt(storage, id, { account: MAIN_ACCOUNT, key: 'L2' });

    await matchReceipts(storage);
    expect({ by: linked.link?.by, proofs: (await readLedger(storage, MAIN_ACCOUNT)).map(({ key, proof }) => [key, proof?.ref ?? null]) })
      .toEqual({ by: LinkedBy.Owner, proofs: [['L1', null], ['L2', 'expenses/2026/2026-11-14-example']] });
  });

  it('AC-16 with a link removed by hand on the line, does not link it again', async () => {
    const storage = await storageWith([L1]);
    await added(storage);
    const linked = (await readLedger(storage, MAIN_ACCOUNT))[0]?.proof !== null;
    await unlinkProof(storage, MAIN_ACCOUNT, 'L1');

    await matchReceipts(storage);

    expect({ linked, proof: (await readLedger(storage, MAIN_ACCOUNT))[0]?.proof, state: (await listInbox(storage)).receipts[0]?.state }).toEqual({ linked: true, proof: null, state: ReceiptState.Waiting });
  });

  it('AC-13 with no date, amount or currency read, names them and files nothing', async () => {
    const storage = await storageWith([L1]);
    const id = await added(storage, { ...incoming('a.pdf'), values: NOTHING_READ });

    const refused = linkReceipt(storage, id, { account: MAIN_ACCOUNT, key: 'L1' });

    await expect(refused).rejects.toThrow('date: is required; amountCents: is required; currency: is required');
    expect((await listExpenses(storage)).expenses).toEqual([]);
  });

  it('AC-16 with money in chosen as the line, refuses', async () => {
    const storage = await storageWith([cardLine('IN', '2026-11-15', 700, { kind: LineKind.Income })]);
    const id = await added(storage);

    const refused = linkReceipt(storage, id, { account: MAIN_ACCOUNT, key: 'IN' });

    await expect(refused).rejects.toThrow('line: needs no receipt');
  });

  it('AC-16 with a line that already has a document, refuses', async () => {
    const storage = await storageWith([L1]);
    await added(storage);
    const other = await added(storage, incoming('b.pdf', { amountCents: 999 }));

    const refused = linkReceipt(storage, other, { account: MAIN_ACCOUNT, key: 'L1' });

    await expect(refused).rejects.toThrow('line: needs no receipt');
  });
});
