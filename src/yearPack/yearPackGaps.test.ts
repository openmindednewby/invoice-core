import { describe, expect, it } from 'vitest';

import { LineKind } from '../bank/LineKind';
import { ProofKind } from '../bank/ProofKind';
import { openPack } from '../testing/openPack';
import { AFTER_YEAR, BILL_DIR, EXPENSE_DIR, GAP_LINE, INCOME_LINE, MAIN_ACCOUNT, MAIN_DECEMBER, packLine, saveLines, yearStorage } from '../testing/yearPackFixtures';
import { exportYearPack, yearPackPreview } from './yearPack';

describe('exportYearPack gaps', () => {
  it('AC-06 with a line that has no document, still saves and names the gap in the missing.csv of its month', async () => {
    const storage = await yearStorage();

    const { names, text, gapCount } = await openPack(storage);

    expect({ gapCount, files: names.filter((name) => name.endsWith('missing.csv')), rows: text('2026-10/missing.csv').split('\r\n').slice(1) }).toEqual({
      gapCount: 1, files: ['2026-10/missing.csv'], rows: [`no-document,2026-10-09,${MAIN_ACCOUNT},${GAP_LINE.description},-7.00,account currency,`, ''],
    });
  });

  it('AC-06 with one line paying two issued invoices, the CSV of the month names their PDFs and not MISSING', async () => {
    const storage = await yearStorage();

    const { text } = await openPack(storage);

    expect(text(`2026-12/bank/${MAIN_ACCOUNT}/bank-proof-2026-12.csv`).split('\r\n')[1])
      .toBe(`2026-12-03,${INCOME_LINE.description},income,,238.00,2026-11/sales/2026-001.pdf ; 2026-11/sales/2026-002.pdf,2026-12/bank/${MAIN_ACCOUNT}/2026-12-01_2026-12-31.xlsx`);
  });

  it('AC-06 with a receipt added after the line was linked, counts no gap for that line', async () => {
    const storage = await yearStorage();
    const linkedEarly = { ...GAP_LINE, key: 'early', proof: { kind: ProofKind.Expense, ref: EXPENSE_DIR, files: [] } };
    await saveLines(storage, MAIN_ACCOUNT, [GAP_LINE, linkedEarly]);

    const { gapCount } = await openPack(storage);

    expect(gapCount).toBe(1);
  });

  it('AC-06 with a bank text naming an invoice that was never issued, counts a gap and says it was not found', async () => {
    const storage = await yearStorage();
    await saveLines(storage, MAIN_ACCOUNT, [{ ...INCOME_LINE, invoiceNumbers: ['2026-009'] }]);

    const { gapCount, rows } = await openPack(storage);

    expect({ gapCount, document: rows[0]?.document }).toEqual({ gapCount: 1, document: '2026-009 (not found)' });
  });

  it('AC-08 with a receipt, an invoice PDF and a statement gone from the folder, names each one in its month and in the summary', async () => {
    const storage = await yearStorage();
    const gone = ['invoices/2026/2026-001/2026-001.pdf', `${EXPENSE_DIR}/receipt/coffee.jpg`, MAIN_DECEMBER];
    await Promise.all(gone.map((path) => storage.remove(path)));

    const { text, missingFiles, rows } = await openPack(storage);

    const inMonths = ['2026-11', '2026-12'].flatMap((month) => text(`${month}/missing.csv`).split('\r\n').slice(1)).filter((line) => line !== '');
    expect({
      missingFiles, inMonths: inMonths.map((line) => [line.split(',')[0], line.split(',').pop()]),
      summary: rows.filter((row) => row.row === 'missing-file').map((row) => row.files),
    }).toEqual({ missingFiles: gone, inMonths: gone.map((path) => ['missing-file', path]), summary: gone });
  });

  it('AC-08 with an empty PDF, names it as missing', async () => {
    const storage = await yearStorage();
    await storage.replace(`${BILL_DIR}/bill.pdf`, new Uint8Array());

    const { missingFiles } = await openPack(storage);

    expect(missingFiles).toEqual([`${BILL_DIR}/bill.pdf`]);
  });

  it('AC-08 with a bill record that cannot be read, names the record', async () => {
    const storage = await yearStorage();
    await storage.replace(`${BILL_DIR}/bill.json`, '{broken');

    const { missingFiles } = await openPack(storage);

    expect(missingFiles).toEqual([`${BILL_DIR}/bill.json`]);
  });

  it('AC-08 with a line linked to an expense folder that is gone, names the linked file and counts the gap', async () => {
    const storage = await yearStorage();
    const ref = 'expenses/2026/2026-10-09-gone';
    await saveLines(storage, MAIN_ACCOUNT, [{ ...GAP_LINE, proof: { kind: ProofKind.Expense, ref, files: [`${ref}/receipt/a.pdf`] } }]);

    const { missingFiles, gapCount, text } = await openPack(storage);

    expect({ missingFiles, gapCount, inMonth: text('2026-10/missing.csv').includes(`${ref}/receipt/a.pdf`) }).toEqual({ missingFiles: [`${ref}/receipt/a.pdf`], gapCount: 2, inMonth: true });
  });
});

describe('yearPackPreview', () => {
  it('AC-06 with gaps, gives before saving the number the saved pack gives', async () => {
    const storage = await yearStorage();
    await saveLines(storage, MAIN_ACCOUNT, [packLine({ date: '2026-11-21', kind: LineKind.Income, amountCents: 500 }), GAP_LINE]);

    const preview = await yearPackPreview(storage, '2026', AFTER_YEAR);

    expect({ preview: preview.gapCount, saved: (await exportYearPack(storage, '2026', AFTER_YEAR)).gapCount }).toEqual({ preview: 2, saved: 2 });
  });
});
