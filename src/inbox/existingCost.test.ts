import { describe, expect, it } from 'vitest';

import type { LedgerLine } from '../bank/bankLine';
import { readLedger } from '../bank/ledgerStore';
import { linkProof } from '../bank/proof';
import { ProofKind } from '../bank/ProofKind';
import { addBill, listBills } from '../bills/billFolder';
import { markBillPaid } from '../bills/billProof';
import type { Expense } from '../expenses/expenseFile';
import { addExpense, listExpenses } from '../expenses/expenseFolder';
import { addReceipt } from '../expenses/expenseReceipt';
import type { InvoiceStorage } from '../storage';
import { expenseInput } from '../testing/expenseFixtures';
import { cardLine, filesOf, incoming, NOTHING_READ, NOW, stoppingAt, storageWith } from '../testing/inboxFixtures';
import { MAIN_ACCOUNT, textBytes } from '../testing/yearPackFixtures';
import { addInboxFiles } from './inbox';
import { linkReceipt, matchReceipts, undoReceiptLink } from './matching';
import type { AddedFiles } from './receipt';
import { ReceiptState } from './ReceiptState';
import { SuggestionReason } from './SuggestionReason';

const L1 = cardLine('L1', '2026-11-15');
const TARGET = { account: MAIN_ACCOUNT, key: 'L1' };
const FILE = incoming('a.pdf');
const MOST_WRITES = 20;

function enterBill(storage: InvoiceStorage, pdf: Uint8Array, issueDate = '2026-11-13'): ReturnType<typeof addBill> {
  return addBill(storage, pdf, {
    supplier: 'Example Supplier', supplierVat: '', number: '77', issueDate, dueDate: null, currency: 'EUR',
    netCents: 588, vatCents: 112, notSubjectToVatCents: 0, totalCents: 700, payTo: { bank: '', iban: '', swift: '' },
  });
}

async function enterExpense(storage: InvoiceStorage, bytes: Uint8Array | null): Promise<Expense> {
  const expense = await addExpense(storage, expenseInput());
  return bytes === null ? expense : addReceipt(storage, expense.dir, [{ name: 'typed.pdf', bytes }]);
}

async function outcome(storage: InvoiceStorage, { matching }: AddedFiles): Promise<object> {
  return {
    linked: matching.linked.length, reasons: matching.suggestions.map(({ lines }) => lines.map(({ reason }) => reason)), entered: matching.suggestions.map(({ existing }) => (existing ?? []).map(({ ref }) => ref)),
    expenses: (await listExpenses(storage)).expenses.length, proof: (await readLedger(storage, MAIN_ACCOUNT))[0]?.proof?.ref ?? null,
  };
}

describe('matchReceipts with a cost already entered', () => {
  it('AC-14 with the same file on an expense, links that expense and files no second one', async () => {
    const storage = await storageWith([L1]);
    const { dir } = await enterExpense(storage, FILE.bytes);

    const result = await addInboxFiles(storage, [FILE], NOW);

    expect(await outcome(storage, result)).toEqual({ linked: 1, reasons: [], entered: [], expenses: 1, proof: dir });
  });

  it('AC-16 with the link to an expense that already had the file undone, leaves that expense and its file', async () => {
    const storage = await storageWith([L1]);
    const { dir } = await enterExpense(storage, FILE.bytes);
    const before = await filesOf(storage, dir);
    const { added } = await addInboxFiles(storage, [FILE], NOW);

    const undone = await undoReceiptLink(storage, added[0]?.receipt.id ?? '');

    expect({ state: undone.state, files: await filesOf(storage, dir) }).toEqual({ state: ReceiptState.Waiting, files: before });
  });

  it('AC-14 with the same file on a bill, links that bill and files no expense', async () => {
    const storage = await storageWith([L1]);
    const { dir } = await enterBill(storage, FILE.bytes);

    const result = await addInboxFiles(storage, [FILE], NOW);

    expect(await outcome(storage, result)).toEqual({ linked: 1, reasons: [], entered: [], expenses: 0, proof: dir });
  });

  it('AC-15 with the same file on an expense that proves another line, links nothing and names it', async () => {
    const storage = await storageWith([L1, cardLine('OTHER', '2026-10-01', -700)]);
    const { dir } = await enterExpense(storage, FILE.bytes);
    await linkProof(storage, { account: MAIN_ACCOUNT, key: 'OTHER' }, ProofKind.Expense, dir);

    const result = await addInboxFiles(storage, [FILE], NOW);

    expect(await outcome(storage, result)).toEqual({ linked: 0, reasons: [[SuggestionReason.AlreadyEntered]], entered: [[dir]], expenses: 1, proof: null });
  });

  it('AC-15 with an unlinked expense of the same amount and no file, links nothing and suggests it', async () => {
    const storage = await storageWith([L1]);
    const { dir } = await enterExpense(storage, null);

    const result = await addInboxFiles(storage, [FILE], NOW);

    expect(await outcome(storage, result)).toEqual({ linked: 0, reasons: [[SuggestionReason.AlreadyEntered]], entered: [[dir]], expenses: 1, proof: null });
  });

  it('AC-15 with an unlinked bill of the same amount, links nothing and suggests it', async () => {
    const storage = await storageWith([L1]);
    const { dir } = await enterBill(storage, textBytes('%PDF other'));

    const result = await addInboxFiles(storage, [FILE], NOW);

    expect(await outcome(storage, result)).toEqual({ linked: 0, reasons: [[SuggestionReason.AlreadyEntered]], entered: [[dir]], expenses: 0, proof: null });
  });

  it.each([
    ['issued on the 2nd and paid on the 23rd', '2026-11-02', '2026-11-23', '2026-11-23'], ['issued 60 days before', '2026-09-15', null, '2026-11-14'], ['issued 5 days after', '2026-11-19', null, '2026-11-14'],
    ['issued 100 days before and paid that day', '2026-08-06', '2026-11-14', '2026-11-14'],
  ])('AC-15 with an unlinked bill %s, asks instead of filing the cost again', async (_case, issued, paid, purchased) => {
    const storage = await storageWith([cardLine('L1', purchased)]);
    const { dir } = await enterBill(storage, textBytes('%PDF other'), issued);
    await (paid === null ? Promise.resolve() : markBillPaid(storage, dir, paid));

    const result = await addInboxFiles(storage, [incoming('a.pdf', { date: purchased })], NOW);

    expect(await outcome(storage, result)).toEqual({ linked: 0, reasons: [[SuggestionReason.AlreadyEntered]], entered: [[dir]], expenses: 0, proof: null });
  });

  it.each([['61 days before', '2026-09-14'], ['6 days after', '2026-11-20']])('AC-14 with an unlinked bill of that amount %s, files the receipt', async (_case, issued) => {
    const storage = await storageWith([cardLine('L1', '2026-11-14')]);
    await enterBill(storage, textBytes('%PDF other'), issued);

    const { matching } = await addInboxFiles(storage, [FILE], NOW);

    expect(matching.linked.length).toBe(1);
  });

  it('AC-15 with the same file on an expense of another amount, links nothing and asks', async () => {
    const storage = await storageWith([L1]);
    const { dir } = await addExpense(storage, expenseInput({ netCents: 900, vatCents: 0, totalCents: 900 }));
    await addReceipt(storage, dir, [{ name: 'typed.pdf', bytes: FILE.bytes }]);

    const result = await addInboxFiles(storage, [FILE], NOW);

    expect(await outcome(storage, result)).toEqual({ linked: 0, reasons: [[SuggestionReason.AlreadyEntered]], entered: [[dir]], expenses: 1, proof: null });
  });

  it('AC-14 with an expense of that amount that proves another line, files the new one', async () => {
    const storage = await storageWith([L1, cardLine('OTHER', '2026-10-01', -700)]);
    const { dir } = await enterExpense(storage, textBytes('other'));
    await linkProof(storage, { account: MAIN_ACCOUNT, key: 'OTHER' }, ProofKind.Expense, dir);

    const { matching } = await addInboxFiles(storage, [FILE], NOW);

    expect({ linked: matching.linked.length, expenses: (await listExpenses(storage)).expenses.length }).toEqual({ linked: 1, expenses: 2 });
  });

  it('AC-15 with a line whose bank text names a bill, links nothing by itself', async () => {
    const storage = await storageWith([{ ...L1, billNumber: '2026-17' }]);

    const result = await addInboxFiles(storage, [FILE], NOW);

    expect(await outcome(storage, result)).toEqual({ linked: 0, reasons: [[SuggestionReason.NamesBill]], entered: [[]], expenses: 0, proof: null });
  });

  it('AC-15 with an expense record that cannot be read, links nothing and says so', async () => {
    const storage = await storageWith([L1]);
    await storage.writeNew('expenses/2026/broken/expense.json', '{');

    const { matching } = await addInboxFiles(storage, [FILE], NOW);

    expect({ linked: matching.linked, reasons: matching.suggestions.map(({ lines }) => lines.map(({ reason }) => reason)), problems: matching.problems })
      .toEqual({ linked: [], reasons: [[SuggestionReason.RecordUnreadable]], problems: [{ receiptId: null, errors: [{ path: 'record', message: 'cannot be read: expenses/2026/broken' }] }] });
  });
});

describe('linkReceipt with a cost already entered', () => {
  async function withEntered(lines: LedgerLine[] = [L1]): Promise<{ storage: InvoiceStorage; id: string; dir: string }> {
    const storage = await storageWith(lines);
    const { dir } = await enterExpense(storage, null);
    const { added } = await addInboxFiles(storage, [FILE], NOW);
    return { storage, id: added[0]?.receipt.id ?? '', dir };
  }

  it('AC-16 with no choice made, refuses and names the record', async () => {
    const { storage, id, dir } = await withEntered();

    const refused = linkReceipt(storage, id, TARGET);

    await expect(refused).rejects.toThrow(`already entered as ${dir}`);
  });

  it('AC-16 with the record chosen, links it, adds the receipt file to it and files no second expense', async () => {
    const { storage, id, dir } = await withEntered();

    const linked = await linkReceipt(storage, id, TARGET, { record: { kind: ProofKind.Expense, ref: dir } });

    const { expenses } = await listExpenses(storage);
    expect({ state: linked.state, files: expenses.map(({ receiptFiles }) => receiptFiles), proof: (await readLedger(storage, MAIN_ACCOUNT))[0]?.proof })
      .toEqual({ state: ReceiptState.Linked, files: [['a.pdf']], proof: { kind: ProofKind.Expense, ref: dir, files: [`${dir}/receipt/a.pdf`] } });
  });

  it('AC-16 with a new expense chosen, files it beside the other', async () => {
    const { storage, id } = await withEntered();

    const linked = await linkReceipt(storage, id, TARGET, { record: null });

    expect({ state: linked.state, expenses: (await listExpenses(storage)).expenses.length }).toEqual({ state: ReceiptState.Linked, expenses: 2 });
  });

  it('AC-16 with a misread amount and an expense of the amount of the line, refuses and names it', async () => {
    const storage = await storageWith([L1]);
    const { dir } = await enterExpense(storage, null);
    const { added } = await addInboxFiles(storage, [incoming('a.pdf', { amountCents: 708 })], NOW);

    const refused = linkReceipt(storage, added[0]?.receipt.id ?? '', TARGET);

    await expect(refused).rejects.toThrow(`already entered as ${dir}`);
  });

  it('AC-13 with nothing read and a bill chosen, links the bill, keeps the receipt as its proof, and undo takes both back', async () => {
    const storage = await storageWith([L1]);
    const { dir } = await enterBill(storage, textBytes('%PDF other'));
    const { added } = await addInboxFiles(storage, [{ ...FILE, values: NOTHING_READ }], NOW);
    const id = added[0]?.receipt.id ?? '';

    await linkReceipt(storage, id, TARGET, { record: { kind: ProofKind.Bill, ref: dir } });

    const proofs = (await listBills(storage)).bills[0]?.proofFiles;
    await undoReceiptLink(storage, id);
    expect({ proofs, after: (await listBills(storage)).bills[0]?.proofFiles, proof: (await readLedger(storage, MAIN_ACCOUNT))[0]?.proof }).toEqual({ proofs: ['a.pdf'], after: [], proof: null });
  });

  it('AC-16 with the link to a chosen expense undone, keeps the expense and takes back only the file', async () => {
    const { storage, id, dir } = await withEntered();
    const before = await filesOf(storage, dir);
    await linkReceipt(storage, id, TARGET, { record: { kind: ProofKind.Expense, ref: dir } });

    const undone = await undoReceiptLink(storage, id);

    expect({ state: undone.state, files: await filesOf(storage, dir) }).toEqual({ state: ReceiptState.Waiting, files: before });
  });

  it('AC-16 with the same file added to the chosen expense again by hand, undo takes back only the copy of the link', async () => {
    const { storage, id, dir } = await withEntered();
    await linkReceipt(storage, id, TARGET, { record: { kind: ProofKind.Expense, ref: dir } });
    await addReceipt(storage, dir, [{ name: 'mine.pdf', bytes: FILE.bytes }]);

    await undoReceiptLink(storage, id);

    expect({ named: (await listExpenses(storage)).expenses[0]?.receiptFiles, stored: await storage.list(`${dir}/receipt`) }).toEqual({ named: ['mine.pdf'], stored: ['mine.pdf'] });
  });

  it('AC-16 with a stop at each write of a link to a chosen record and of its undo, a rerun ends as an unbroken run', async () => {
    const choice = { record: { kind: ProofKind.Expense, ref: 'expenses/2026/2026-11-14-example' } };
    const link = (storage: InvoiceStorage, id: string): Promise<unknown> => linkReceipt(storage, id, TARGET, choice);
    const clean = await withEntered();
    await link(clean.storage, clean.id);
    const linked = await filesOf(clean.storage);
    await undoReceiptLink(clean.storage, clean.id);
    const undone = await filesOf(clean.storage);

    const wrong: string[] = [];
    let stops = 0;
    for (let write = 1; write < MOST_WRITES; write += 1) {
      const { storage, id } = await withEntered();
      const stoppedLink = await link(stoppingAt(storage, write), id).then(() => false, () => true);
      await matchReceipts(storage);
      await link(storage, id).catch(() => undefined);
      wrong.push(...(JSON.stringify(await filesOf(storage)) === JSON.stringify(linked) ? [] : [`link ${write}`]));
      const stoppedUndo = await undoReceiptLink(stoppingAt(storage, write), id).then(() => false, () => true);
      await (stoppedUndo ? undoReceiptLink(storage, id) : Promise.resolve());
      wrong.push(...(JSON.stringify(await filesOf(storage)) === JSON.stringify(undone) ? [] : [`undo ${write}`]));
      stops += Number(stoppedLink) + Number(stoppedUndo);
    }

    expect({ stopped: stops >= 8, wrong }).toEqual({ stopped: true, wrong: [] });
  });
});
