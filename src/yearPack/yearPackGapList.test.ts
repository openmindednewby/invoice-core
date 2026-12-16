import { describe, expect, it } from 'vitest';

import type { LedgerLine } from '../bank/bankLine';
import { ProofKind } from '../bank/ProofKind';
import { addExpense } from '../expenses/expenseFolder';
import { expenseInput } from '../testing/expenseFixtures';
import { BILL_JSON_PATH, messyStorage, preview, REVIEW_LINE, STATUS_PATH } from '../testing/messyYear';
import { csvRows, openPack } from '../testing/openPack';
import { addOldBill, BILL_LINE, FEE_LINE, GAP_LINE, INCOME_LINE, MAIN_ACCOUNT, MAIN_AUTUMN, OLD_BILL_DIR, saveLines, yearStorage } from '../testing/yearPackFixtures';
import { GapReason } from './GapReason';
import { GapTargetKind } from './GapTargetKind';
import type { YearPackGap } from './previewTypes';

const NOTHING_KNOWN = { account: null, amountCents: null, currency: null, unknownInvoices: [], path: null, open: null };

function lineGap(reason: GapReason, line: LedgerLine, unknownInvoices: string[] = []): YearPackGap {
  return {
    reason, date: line.date, account: line.account, name: line.description, amountCents: line.amountCents, currency: null, unknownInvoices, path: null,
    open: { kind: GapTargetKind.BankLine, account: line.account, key: line.key },
  };
}

describe('yearPackPreview gaps', () => {
  it('AC-06 with every reason for a gap, gives each gap its date, name, amount, path and what to open', async () => {
    const storage = await messyStorage();

    const { gaps } = await preview(storage);

    expect(gaps).toEqual([
      lineGap(GapReason.NoDocument, GAP_LINE), lineGap(GapReason.ToReview, REVIEW_LINE),
      { ...NOTHING_KNOWN, reason: GapReason.MissingFile, date: '2026-10-01', account: MAIN_ACCOUNT, name: '2026-10-01_2026-11-30.xlsx', path: MAIN_AUTUMN },
      {
        ...NOTHING_KNOWN, reason: GapReason.NoReceipt, date: '2026-11-25', name: 'Sample Kiosk', amountCents: 700, currency: 'EUR',
        open: { kind: GapTargetKind.Expense, ref: 'expenses/2026/2026-11-25-sample' },
      },
      {
        ...NOTHING_KNOWN, reason: GapReason.UnreadableRecord, date: '2026-11-06', name: 'Acme S.A.', amountCents: 11900, currency: 'EUR', path: STATUS_PATH,
        open: { kind: GapTargetKind.Invoice, ref: '2026-001' },
      },
      lineGap(GapReason.UnknownInvoice, INCOME_LINE, ['2026-009']), lineGap(GapReason.NoDocument, BILL_LINE),
      { ...NOTHING_KNOWN, reason: GapReason.UnreadableRecord, date: null, name: 'example-77', path: BILL_JSON_PATH },
    ]);
  });

  it('AC-08 with the PDF of a bill of another year gone, puts the gap in the month of the line and opens the bill', async () => {
    const storage = await yearStorage();
    await addOldBill(storage);
    await storage.remove(`${OLD_BILL_DIR}/bill.pdf`);
    await saveLines(storage, MAIN_ACCOUNT, [{ ...GAP_LINE, proof: { kind: ProofKind.Bill, ref: OLD_BILL_DIR, files: [`${OLD_BILL_DIR}/bill.pdf`] } }]);

    const { months } = await preview(storage);

    expect(months.find(({ month }) => month === '2026-10')?.gaps).toEqual([{
      ...NOTHING_KNOWN, reason: GapReason.MissingFile, date: '2026-10-09', name: 'Sample Supplier', amountCents: 700, currency: 'EUR',
      path: `${OLD_BILL_DIR}/bill.pdf`, open: { kind: GapTargetKind.Bill, ref: OLD_BILL_DIR },
    }]);
  });
});

describe('yearPackPreview with an expense record that cannot be read', () => {
  it('AC-08 with the date in its folder name and nothing else that month, puts the gap in that month on screen and in the zip', async () => {
    const storage = await yearStorage();
    const path = 'expenses/2026/2026-07-03-kiosk/expense.json';
    await storage.writeNew(path, '{broken');

    const { months, gapCount } = await preview(storage);

    const { text, names } = await openPack(storage);
    const july = months.find(({ month }) => month === '2026-07')?.gaps.map(({ reason, date, name }) => [reason, date, name]);
    expect({ july, gapCount, inCsv: names.includes('2026-07/missing.csv') && text('2026-07/missing.csv').includes(path) })
      .toEqual({ july: [[GapReason.UnreadableRecord, '2026-07-03', '2026-07-03-kiosk']], gapCount: 2, inCsv: true });
  });

  it.each([['no date', 'kiosk'], ['an impossible date', '2026-02-31-kiosk'], ['a date of another year', '2025-12-30-kiosk']])('AC-08 with %s in its folder name, keeps the gap with no date', async (_case, folder) => {
    const storage = await yearStorage();
    await storage.writeNew(`expenses/2026/${folder}/expense.json`, '{broken');

    const { gaps } = await preview(storage);

    expect(gaps.map(({ reason, date }) => [reason, date])).toEqual([[GapReason.NoDocument, GAP_LINE.date], [GapReason.UnreadableRecord, null]]);
  });
});

describe('one gap list', () => {
  it('AC-06 with every reason for a gap, the screen and the missing.csv files name the same gaps once each', async () => {
    const storage = await messyStorage();

    const { gaps, gapCount, months } = await preview(storage);

    const { names, text, ...saved } = await openPack(storage);
    const inCsv = names.filter((name) => name.endsWith('missing.csv')).flatMap((name) => csvRows(text(name)).map((row) => [name, row[0], row[1]].join(' ')));
    const onScreen = gaps.map(({ reason, date }) => [date === null ? 'missing.csv' : `${date.slice(0, 7)}/missing.csv`, reason, date ?? ''].join(' '));
    expect({ counts: [gapCount, saved.gapCount, gaps.length], inCsv: inCsv.sort(), inMonths: months.flatMap((month) => month.gaps) })
      .toEqual({ counts: [8, 8, 8], inCsv: onScreen.sort(), inMonths: gaps.filter(({ date }) => date !== null) });
  });

  it('AC-06 with every reason for a gap, the gap column of the summary names the same gaps as the screen', async () => {
    const storage = await messyStorage();

    const { gaps } = await preview(storage);

    const { rows } = await openPack(storage);
    const inSummary = rows.flatMap(({ gap }) => (typeof gap === 'string' ? gap.split(' ; ') : []));
    expect({ count: gaps.length, inSummary: inSummary.sort() }).toEqual({ count: 8, inSummary: gaps.map(({ reason }) => String(reason)).sort() });
  });

  it('AC-06 with a fee paid for an expense that has no receipt, the summary names the gap on the row of that line', async () => {
    const storage = await yearStorage();
    const { dir } = await addExpense(storage, expenseInput({ date: '2026-10-30', supplier: 'Sample Kiosk' }));
    await saveLines(storage, MAIN_ACCOUNT, [{ ...FEE_LINE, proof: { kind: ProofKind.Expense, ref: dir, files: [] } }]);

    const { rows, gapCount } = await openPack(storage);

    const named = rows.filter(({ gap }) => typeof gap === 'string').map((row) => [row.row, row.bank_date, row.gap]);
    expect({ gapCount, named }).toEqual({ gapCount: 1, named: [['bank-line', '2026-10-30', GapReason.NoReceipt]] });
  });
});
