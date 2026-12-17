import { describe, expect, it } from 'vitest';

import type { LineRef } from '../bank/bankLine';
import { fileBankOnly } from '../bank/bankOnly';
import { EXPENSE_JSON } from '../expenses/expensePaths';
import { readExpense, saveExpense } from '../expenses/expenseFolder';
import { addReceipt } from '../expenses/expenseReceipt';
import { csvRows, openPack } from '../testing/openPack';
import { AFTER_YEAR, GAP_LINE, MAIN_ACCOUNT, textBytes, yearStorage } from '../testing/yearPackFixtures';
import { yearPackPreview } from './yearPack';

const CATEGORY = 'meals-and-entertainment';
const GAP_REF: LineRef = { account: MAIN_ACCOUNT, key: GAP_LINE.key };
const OLD_EXPENSE = 'expenses/2026/2026-03-02-old-shop';
const OLD_JSON = '{\n  "supplier": "Old Shop",\n  "date": "2026-03-02",\n  "category": "meals-and-entertainment",\n  "total": 4,\n  "net": 4,\n  "vat": 0,\n  "receiptFiles": [],\n  "extra": "kept"\n}\n';

describe('yearPackPreview bank line only', () => {
  it('AC-43 with a line filed with no receipt, lists it as bank line only and not as a gap', async () => {
    const storage = await yearStorage();
    await fileBankOnly(storage, [GAP_REF], CATEGORY);

    const preview = await yearPackPreview(storage, '2026', AFTER_YEAR);

    expect({
      gapCount: preview.gapCount,
      bankOnly: preview.bankOnly.map(({ date, account, name, amountCents, category }) => ({ date, account, name, amountCents, category })),
      october: preview.months.find(({ month }) => month === '2026-10')?.bankOnly.length,
    }).toEqual({
      gapCount: 0, bankOnly: [{ date: '2026-10-09', account: MAIN_ACCOUNT, name: GAP_LINE.description, amountCents: -700, category: CATEGORY }], october: 1,
    });
  });

  it('AC-43 with a receipt added after filing, moves the line out of bank line only and counts no gap', async () => {
    const storage = await yearStorage();
    await fileBankOnly(storage, [GAP_REF], CATEGORY);
    const [{ expense }] = (await yearPackPreview(storage, '2026', AFTER_YEAR)).bankOnly;
    await addReceipt(storage, expense, [{ name: 'till.jpg', bytes: textBytes('jpg till') }]);

    const preview = await yearPackPreview(storage, '2026', AFTER_YEAR);

    expect({ gapCount: preview.gapCount, bankOnly: preview.bankOnly.length }).toEqual({ gapCount: 0, bankOnly: 0 });
  });
});

describe('exportYearPack bank line only', () => {
  it('AC-43 with a line filed with no receipt, writes bank-only.csv in its month and no missing.csv', async () => {
    const storage = await yearStorage();
    await fileBankOnly(storage, [GAP_REF], CATEGORY);

    const { names, text } = await openPack(storage);

    expect({ missing: names.includes('2026-10/missing.csv'), rows: csvRows(text('2026-10/bank-only.csv')).map((row) => row.slice(0, 5)) })
      .toEqual({ missing: false, rows: [['2026-10-09', MAIN_ACCOUNT, GAP_LINE.description, '-7.00', CATEGORY]] });
  });
});

describe('readExpense of a 0.25.0 folder', () => {
  it('AC-46 with an expense.json written before bank line proof, reads it with no proof and saves it without one', async () => {
    const storage = await yearStorage();
    await storage.writeNew(`${OLD_EXPENSE}/${EXPENSE_JSON}`, OLD_JSON);
    const expense = await readExpense(storage, OLD_EXPENSE);

    await saveExpense(storage, expense);

    const saved = JSON.parse((await storage.readText(`${OLD_EXPENSE}/${EXPENSE_JSON}`)) ?? '{}') as Record<string, unknown>;
    expect({ proof: expense.proof, hasProofField: 'proof' in saved, extra: saved.extra }).toEqual({ proof: undefined, hasProofField: false, extra: 'kept' });
  });

  it('AC-46 with a year written by 0.25.0, lists no bank line only and keeps its one gap', async () => {
    const storage = await yearStorage();

    const preview = await yearPackPreview(storage, '2026', AFTER_YEAR);

    expect({ gapCount: preview.gapCount, bankOnly: preview.bankOnly }).toEqual({ gapCount: 1, bankOnly: [] });
  });
});

