import { describe, expect, it } from 'vitest';

import { readLedger } from '../bank/ledgerStore';
import { linkProof } from '../bank/proof';
import { ProofKind } from '../bank/ProofKind';
import { addBill } from '../bills/billFolder';
import { addExpense, listExpenses } from '../expenses/expenseFolder';
import { addReceipt } from '../expenses/expenseReceipt';
import type { InvoiceStorage } from '../storage';
import { expenseInput } from '../testing/expenseFixtures';
import { cardLine, incoming, NOW, storageWith } from '../testing/inboxFixtures';
import { bocRows, bocXlsx } from '../testing/bankFixtures';
import { MAIN_ACCOUNT, MAIN_AUTUMN, textBytes } from '../testing/yearPackFixtures';
import { addInboxFiles, removeInboxReceipt, saveReceiptValues } from './inbox';
import { enteredCosts, linkReceipt } from './matching';
import type { EnteredCosts } from './receipt';
import { ReceiptState } from './ReceiptState';

const L1 = cardLine('L1', '2026-11-15');
const FAR = cardLine('FAR', '2026-10-01', -1200);
const TARGET = { account: MAIN_ACCOUNT, key: 'L1' };
const FILE = incoming('a.pdf');

async function waitingId(storage: InvoiceStorage, file = FILE): Promise<string> {
  return (await addInboxFiles(storage, [file], NOW)).added[0]?.receipt.id ?? '';
}

function shown({ costs, unreadable }: EnteredCosts): object {
  return { costs: costs.map(({ ref, linked, amountDiffers, sameFile }) => ({ ref, linked, amountDiffers, sameFile })), unreadable };
}

describe('enteredCosts', () => {
  it('AC-15 with an open expense of that amount and one that is too old, gives only the first', async () => {
    const storage = await storageWith([L1]);
    const { dir } = await addExpense(storage, expenseInput());
    await addExpense(storage, expenseInput({ date: '2026-08-01' }));
    const id = await waitingId(storage);

    const found = await enteredCosts(storage, id, TARGET);

    expect(shown(found)).toEqual({ costs: [{ ref: dir, linked: false, amountDiffers: false, sameFile: false }], unreadable: [] });
  });

  it('AC-15 with the same file on an expense that another line has, says it is linked already', async () => {
    const storage = await storageWith([L1, cardLine('OTHER', '2026-10-01')]);
    const { dir } = await addExpense(storage, expenseInput());
    await addReceipt(storage, dir, [{ name: 'typed.pdf', bytes: FILE.bytes }]);
    await linkProof(storage, { account: MAIN_ACCOUNT, key: 'OTHER' }, ProofKind.Expense, dir);
    const id = await waitingId(storage);

    const found = await enteredCosts(storage, id, TARGET);

    expect(shown(found)).toEqual({ costs: [{ ref: dir, linked: true, amountDiffers: false, sameFile: true }], unreadable: [] });
  });

  it('AC-15 with the same file on an expense of another amount, says the amount differs from the line', async () => {
    const storage = await storageWith([L1]);
    const { dir } = await addExpense(storage, expenseInput({ netCents: 900, vatCents: 0, totalCents: 900 }));
    await addReceipt(storage, dir, [{ name: 'typed.pdf', bytes: FILE.bytes }]);
    const id = await waitingId(storage);

    const found = await enteredCosts(storage, id, TARGET);

    expect(shown(found)).toEqual({ costs: [{ ref: dir, linked: false, amountDiffers: true, sameFile: true }], unreadable: [] });
  });

  it('AC-15 with a line the matching would not suggest and a bill of the amount of that line, finds the bill', async () => {
    const storage = await storageWith([FAR]);
    const { dir } = await addBill(storage, textBytes('%PDF bill'), {
      supplier: 'Example Supplier', supplierVat: '', number: '77', issueDate: '2026-09-20', dueDate: null, currency: 'EUR',
      netCents: 1200, vatCents: 0, notSubjectToVatCents: 0, totalCents: 1200, payTo: { bank: '', iban: '', swift: '' },
    });
    const id = await waitingId(storage);

    const found = await enteredCosts(storage, id, { account: MAIN_ACCOUNT, key: 'FAR' });

    expect(shown(found)).toEqual({ costs: [{ ref: dir, linked: false, amountDiffers: false, sameFile: false }], unreadable: [] });
  });

  it('AC-15 with a record that cannot be read, names its folder', async () => {
    const storage = await storageWith([L1]);
    await storage.writeNew('expenses/2026/broken/expense.json', '{');
    const id = await waitingId(storage);

    const found = await enteredCosts(storage, id, TARGET);

    expect(shown(found)).toEqual({ costs: [], unreadable: ['expenses/2026/broken'] });
  });

  it.each([
    ['a euro account', 'USD', 'EUR', true], ['a dollar account', 'USD', 'USD', false], ['a dollar account', 'EUR', 'USD', true],
  ])('AC-15 with the line on %s and the same number in %s on the expense, compares the currency too', async (_case, currency, accountCurrency, amountDiffers) => {
    const storage = await storageWith([L1]);
    await storage.writeNew(MAIN_AUTUMN, bocXlsx(bocRows().map((row) => (row[0] === 'Account currency' ? ['Account currency', null, accountCurrency] : row))));
    await addExpense(storage, expenseInput({ currency }));
    const id = await waitingId(storage);

    const { costs } = await enteredCosts(storage, id, TARGET);

    expect(costs.map((cost) => cost.amountDiffers)).toEqual([amountDiffers]);
  });

  it('AC-15 with a receipt that was removed, refuses', async () => {
    const storage = await storageWith([L1]);
    const id = await waitingId(storage, incoming('a.pdf', { amountCents: 9999 }));
    await removeInboxReceipt(storage, id);

    const refused = enteredCosts(storage, id, TARGET);

    await expect(refused).rejects.toThrow('receipt: is removed, not waiting');
  });

  it('AC-16 with a line that has a document already, refuses', async () => {
    const storage = await storageWith([L1]);
    const id = await waitingId(storage, incoming('a.pdf', { amountCents: 9999 }));
    await linkProof(storage, TARGET, ProofKind.Invoice, '2026-001');
    await storage.replace(`bank/${MAIN_ACCOUNT}/lines.json`, JSON.stringify((await readLedger(storage, MAIN_ACCOUNT)).map((line) => ({ ...line, proof: { kind: ProofKind.Invoice, ref: '2026-001', files: ['a.pdf'] } }))));

    const refused = enteredCosts(storage, id, TARGET);

    await expect(refused).rejects.toThrow('line: needs no receipt, or already has a document');
  });
});

describe('a shop guessed from the receipt', () => {
  const GUESSED = incoming('a.pdf', { supplier: null, shopGuess: 'Harbour Cafe' });

  it('AC-13 with a sure match, files the payee of the bank and keeps the guess on the receipt', async () => {
    const storage = await storageWith([L1]);

    const { added } = await addInboxFiles(storage, [GUESSED], NOW);

    const { expenses } = await listExpenses(storage);
    expect({ filed: expenses.map(({ supplier }) => supplier), values: added[0]?.receipt.values }).toMatchObject({ filed: ['SAMPLE SHOP LTD'], values: { supplier: null, shopGuess: 'Harbour Cafe' } });
  });

  it('AC-13 with the guess saved by the owner as the supplier, files it', async () => {
    const storage = await storageWith([]);
    const id = await waitingId(storage, GUESSED);
    await saveReceiptValues(storage, id, { ...GUESSED.values, supplier: 'Harbour Cafe' });
    await storage.replace(`bank/${MAIN_ACCOUNT}/lines.json`, JSON.stringify([L1]));

    await linkReceipt(storage, id, TARGET);

    expect((await listExpenses(storage)).expenses.map(({ supplier }) => supplier)).toEqual(['Harbour Cafe']);
  });
});

describe('linkReceipt with a new expense chosen and another record that cannot be read', () => {
  it.each([
    ['an expense cut off', 'expenses/2026/broken/expense.json', '{'], ['a bill cut off', 'bills/2026/broken/bill.json', '{'],
    ['the expense of the same shop and day cut off', 'expenses/2026/2026-11-14-example/expense.json', '{'],
  ])('AC-16 with %s, files the new expense and links it', async (_case, path, content) => {
    const storage = await storageWith([L1]);
    await storage.writeNew(path, content);
    const id = await waitingId(storage);

    const linked = await linkReceipt(storage, id, TARGET, { record: null });

    const { expenses } = await listExpenses(storage);
    expect({ state: linked.state, filed: expenses.map(({ totalCents }) => totalCents), kept: await storage.readText(path) }).toEqual({ state: ReceiptState.Linked, filed: [700], kept: content });
  });

  it('AC-16 with the receipt file of another expense that the disk cannot read, files the new expense and links it', async () => {
    const storage = await storageWith([L1]);
    const { dir } = await addExpense(storage, expenseInput({ date: '2026-08-01' }));
    await addReceipt(storage, dir, [{ name: 'locked.pdf', bytes: textBytes('locked') }]);
    const readBytes = (path: string): Promise<Uint8Array | null> => (path.endsWith('locked.pdf') ? Promise.reject(new Error('locked')) : storage.readBytes(path));
    const locked: InvoiceStorage = { ...storage, readBytes };
    const id = await waitingId(locked);

    const linked = await linkReceipt(locked, id, TARGET, { record: null });

    expect({ state: linked.state, filed: (await listExpenses(storage)).expenses.length }).toEqual({ state: ReceiptState.Linked, filed: 2 });
  });
});
