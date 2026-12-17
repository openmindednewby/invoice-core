import { describe, expect, it } from 'vitest';

import { readExpense } from '../expenses/expenseFolder';
import { ExpenseProof } from '../expenses/ExpenseProof';
import { addReceipt } from '../expenses/expenseReceipt';
import { listExpenses } from '../expenses/expenseFolder';
import type { InvoiceStorage } from '../storage';
import { FEE_LINE, GAP_LINE, INCOME_LINE, MAIN_ACCOUNT, packLine, saveLines, textBytes, yearStorage } from '../testing/yearPackFixtures';
import type { LedgerLine, LineRef } from './bankLine';
import { fileBankOnly, undoBankOnly } from './bankOnly';
import { readLedger } from './ledgerStore';
import { LineKind } from './LineKind';

const CATEGORY = 'meals-and-entertainment';
const SHOP_LINE = packLine({ date: '2026-10-20', kind: LineKind.ToReview, amountCents: -2500 });

function ref({ key }: LedgerLine): LineRef {
  return { account: MAIN_ACCOUNT, key };
}

async function storageWithTwoOpen(): Promise<InvoiceStorage> {
  const storage = await yearStorage();
  await saveLines(storage, MAIN_ACCOUNT, [INCOME_LINE, FEE_LINE, GAP_LINE, SHOP_LINE]);
  return storage;
}

async function filedState(storage: InvoiceStorage): Promise<{ lines: LedgerLine[]; expenseCount: number }> {
  return { lines: await readLedger(storage, MAIN_ACCOUNT), expenseCount: (await listExpenses(storage)).expenses.length };
}

describe('fileBankOnly', () => {
  it('AC-42 with two open outgoing lines, files each as a company expense linked to it with the bank line as proof', async () => {
    const storage = await storageWithTwoOpen();

    await fileBankOnly(storage, [ref(GAP_LINE), ref(SHOP_LINE)], CATEGORY);

    const linked = (await readLedger(storage, MAIN_ACCOUNT)).filter(({ key }) => key === GAP_LINE.key || key === SHOP_LINE.key);
    const expenses = await Promise.all(linked.flatMap(({ proof }) => (proof === null ? [] : [readExpense(storage, proof.ref)])));
    expect({
      lines: linked.map(({ kind, category, proof }) => ({ kind, category, files: proof?.files })),
      expenses: expenses.map(({ proof, category, totalCents, receiptFiles }) => ({ proof, category, totalCents, receiptFiles })),
    }).toEqual({
      lines: [{ kind: LineKind.Expense, category: CATEGORY, files: [] }, { kind: LineKind.Expense, category: CATEGORY, files: [] }],
      expenses: [
        { proof: ExpenseProof.BankLine, category: CATEGORY, totalCents: 700, receiptFiles: [] },
        { proof: ExpenseProof.BankLine, category: CATEGORY, totalCents: 2500, receiptFiles: [] },
      ],
    });
  });

  it('AC-42 with one line already filed, refuses the whole batch and files nothing twice', async () => {
    const storage = await storageWithTwoOpen();
    await fileBankOnly(storage, [ref(GAP_LINE)], CATEGORY);
    const before = await filedState(storage);

    const refused = fileBankOnly(storage, [ref(SHOP_LINE), ref(GAP_LINE)], CATEGORY);

    await expect(refused).rejects.toThrow();
    expect(await filedState(storage)).toEqual(before);
  });

  it('AC-45 with an incoming line in the batch, refuses it and files nothing', async () => {
    const storage = await storageWithTwoOpen();
    const before = await filedState(storage);

    const refused = fileBankOnly(storage, [ref(GAP_LINE), ref(INCOME_LINE)], CATEGORY);

    await expect(refused).rejects.toThrow();
    expect(await filedState(storage)).toEqual(before);
  });

  it('AC-42 with the same line named twice, refuses the batch', async () => {
    const storage = await storageWithTwoOpen();

    const refused = fileBankOnly(storage, [ref(GAP_LINE), ref(GAP_LINE)], CATEGORY);

    await expect(refused).rejects.toThrow();
  });

  it('AC-42 with a category that is not in use, refuses the batch', async () => {
    const storage = await storageWithTwoOpen();

    const refused = fileBankOnly(storage, [ref(GAP_LINE)], 'no-such-category');

    await expect(refused).rejects.toThrow();
  });
});

interface Failures {
  replace?: (path: string) => boolean;
  remove?: (path: string) => boolean;
}

function failingWhen(storage: InvoiceStorage, fails: Failures): InvoiceStorage {
  const stop = (path: string): Promise<void> => Promise.reject(new Error(`stopped ${path}`));
  return {
    ...storage,
    replace: (path, data) => (fails.replace?.(path) === true ? stop(path) : storage.replace(path, data)),
    remove: (path) => (fails.remove?.(path) === true ? stop(path) : storage.remove(path)),
  };
}

describe('fileBankOnly when a write fails', () => {
  it('AC-42 with any rewrite of an expense failing, still files the batch, the proof being in the first write', async () => {
    const storage = await storageWithTwoOpen();
    const failing = failingWhen(storage, { replace: (path) => path.endsWith('expense.json') });

    await fileBankOnly(failing, [ref(GAP_LINE)], CATEGORY);

    const dir = (await readLedger(storage, MAIN_ACCOUNT)).find(({ key }) => key === GAP_LINE.key)?.proof?.ref ?? '';
    expect((await readExpense(storage, dir)).proof).toBe(ExpenseProof.BankLine);
  });

  it('AC-42 with the batch record failing to save, rolls back every item', async () => {
    const storage = await storageWithTwoOpen();
    const before = await filedState(storage);
    const failing = failingWhen(storage, { replace: (path) => path === 'bank/bank-only.json' });

    const refused = fileBankOnly(failing, [ref(GAP_LINE), ref(SHOP_LINE)], CATEGORY);

    await expect(refused).rejects.toThrow();
    expect(await filedState(storage)).toEqual(before);
  });

  it('AC-42 with one rollback removal failing, rolls back the others and names the one left', async () => {
    const storage = await storageWithTwoOpen();
    const before = await filedState(storage);
    let removes = 0;
    const failing = failingWhen(storage, { replace: (path) => path === 'bank/bank-only.json', remove: () => (removes += 1) === 1 });

    const refused = fileBankOnly(failing, [ref(GAP_LINE), ref(SHOP_LINE)], CATEGORY);

    await expect(refused).rejects.toThrow('not rolled back');
    expect((await filedState(storage)).expenseCount).toBe(before.expenseCount + 1);
  });
});

describe('undoBankOnly', () => {
  it('AC-44 with a filed batch, removes its expenses and puts the lines back as they were', async () => {
    const storage = await storageWithTwoOpen();
    const before = await filedState(storage);
    const batch = await fileBankOnly(storage, [ref(GAP_LINE), ref(SHOP_LINE)], CATEGORY);

    await undoBankOnly(storage, batch);

    expect(await filedState(storage)).toEqual(before);
  });

  it('AC-44 with a receipt added to one expense since, refuses and removes nothing', async () => {
    const storage = await storageWithTwoOpen();
    const batch = await fileBankOnly(storage, [ref(GAP_LINE), ref(SHOP_LINE)], CATEGORY);
    const dir = (await readLedger(storage, MAIN_ACCOUNT)).find(({ key }) => key === GAP_LINE.key)?.proof?.ref ?? '';
    await addReceipt(storage, dir, [{ name: 'till.jpg', bytes: textBytes('jpg till') }]);
    const before = await filedState(storage);

    const refused = undoBankOnly(storage, batch);

    await expect(refused).rejects.toThrow();
    expect(await filedState(storage)).toEqual(before);
  });
});
