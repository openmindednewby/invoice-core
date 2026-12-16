import { describe, expect, it } from 'vitest';

import { inFolder, openPack } from '../testing/openPack';
import { AFTER_YEAR, BILL_DIR, GAP_LINE, INCOME_LINE, MAIN_ACCOUNT, saveLines, SECOND_ACCOUNT, SECOND_DECEMBER, textBytes, yearStorage } from '../testing/yearPackFixtures';
import { exportYearPack } from './yearPack';

describe('exportYearPack contents', () => {
  it('AC-01 with documents and bank lines in three months, saves one zip with a folder for each of those months only', async () => {
    const storage = await yearStorage();

    const { names } = await openPack(storage);

    expect([...new Set(names.map((name) => name.split('/')[0] ?? ''))].sort((a, b) => a.localeCompare(b))).toEqual(['2026-10', '2026-11', '2026-12', 'summary-2026.xlsx']);
  });

  it('AC-01 with a statement over the whole year, adds no folder for a month with no documents and no lines', async () => {
    const storage = await yearStorage();
    await storage.writeNew(`bank/statements/${MAIN_ACCOUNT}/2026-01-01_2026-12-31.xlsx`, textBytes('xlsx year'));

    const { names } = await openPack(storage);

    expect(names.filter((name) => name.endsWith('2026-01-01_2026-12-31.xlsx')).map((name) => name.split('/')[0])).toEqual(['2026-10', '2026-11', '2026-12']);
  });

  it('AC-01 with a year, names the zip after it', async () => {
    const storage = await yearStorage();

    const pack = await exportYearPack(storage, '2026', AFTER_YEAR);

    expect(pack.fileName).toBe('year-pack-2026.zip');
  });

  it('AC-02 with a November invoice paid in December, files the PDF in November, the line in December and links them in the summary', async () => {
    const storage = await yearStorage();

    const { names, text, rows } = await openPack(storage);

    const row = rows.find((candidate) => candidate.bank_date === '2026-12-03');
    expect({
      pdf: names.filter((name) => name.endsWith('/2026-001.pdf')), inDecember: text(`2026-12/bank/${MAIN_ACCOUNT}/bank-proof-2026-12.csv`).includes(INCOME_LINE.description),
      document: row?.document, date: row?.document_date, files: row?.files,
    }).toEqual({
      pdf: ['2026-11/sales/2026-001.pdf'], inDecember: true,
      document: '2026-001 ; 2026-002', date: '2026-11-06 ; 2026-11-07', files: '2026-11/sales/2026-001.pdf ; 2026-11/sales/2026-002.pdf',
    });
  });

  it('AC-03 with two accounts, fills sales, purchases and bank of each month and keeps both original statements', async () => {
    const storage = await yearStorage();

    const { names, text } = await openPack(storage);

    const second = `2026-12/bank/${SECOND_ACCOUNT}/2026-12-01_2026-12-31.xlsx`;
    expect({ november: inFolder(names, '2026-11'), december: inFolder(names, '2026-12'), second: text(second) }).toEqual({
      november: [
        `bank/${MAIN_ACCOUNT}/2026-10-01_2026-11-30.xlsx`, 'purchases/2026-11-14-example/receipt/coffee.jpg', 'purchases/example-77/bill.pdf',
        'purchases/example-77/proof/transfer.pdf', 'sales/2026-001.pdf', 'sales/2026-002.pdf',
      ],
      december: [
        `bank/${MAIN_ACCOUNT}/2026-12-01_2026-12-31.xlsx`, `bank/${MAIN_ACCOUNT}/bank-proof-2026-12.csv`,
        `bank/${SECOND_ACCOUNT}/2026-12-01_2026-12-31.xlsx`, `bank/${SECOND_ACCOUNT}/bank-proof-2026-12.csv`, 'sales/CN-2026-001.pdf',
      ],
      second: `xlsx ${SECOND_DECEMBER}`,
    });
  });

  it('AC-03 with a statement over two months, puts it in each month it covers', async () => {
    const storage = await yearStorage();

    const { names } = await openPack(storage);

    expect(names.filter((name) => name.endsWith('2026-10-01_2026-11-30.xlsx')))
      .toEqual([`2026-10/bank/${MAIN_ACCOUNT}/2026-10-01_2026-11-30.xlsx`, `2026-11/bank/${MAIN_ACCOUNT}/2026-10-01_2026-11-30.xlsx`]);
  });

  it('AC-04 with a full year, lists every bank line and then the documents with no bank line', async () => {
    const storage = await yearStorage();

    const { rows } = await openPack(storage);

    expect(rows.filter((row) => row.row !== 'last-bank-line').map((row) => [row.row, row.bank_date, row.kind, row.category, row.amount_in_account_currency, row.document, row.vat, row.total])).toEqual([
      ['bank-line', '2026-10-09', 'expense', 'Meals and entertainment', '-7', null, null, null],
      ['bank-line', '2026-10-30', 'bank-fee', null, '-15', null, null, null],
      ['bank-line', '2026-12-03', 'income', null, '238', '2026-001 ; 2026-002', '38', '238'],
      ['bank-line', '2026-12-10', 'expense', null, '-119', '77', '19', '119'],
      ['document', null, 'expense', 'Meals and entertainment', null, '2026-11-14-example', '1.12', '7'],
      ['document', null, 'credit-note', null, null, 'CN-2026-001', '-1.9', '-11.9'],
    ]);
  });

  it('AC-04 with a bill saved with only its total, leaves its VAT blank', async () => {
    const storage = await yearStorage();
    const bill = JSON.parse(String(await storage.readText(`${BILL_DIR}/bill.json`))) as object;
    await storage.replace(`${BILL_DIR}/bill.json`, JSON.stringify({ ...bill, net: 0, vat: 0 }));

    const { rows } = await openPack(storage);

    expect(rows.find((row) => row.document === '77')).toMatchObject({ net: null, vat: null, total: '119' });
  });

  it('AC-05 with an invoice marked paid on 20 December and a bank line of 3 December, gives the date of the bank', async () => {
    const storage = await yearStorage();

    const { rows } = await openPack(storage);

    expect(rows.filter((row) => String(row.document).startsWith('2026-001')).map((row) => row.payment_date)).toEqual(['2026-12-03']);
  });

  it('AC-05 with an invoice paid in the next year, lists it as a document with the date of that bank line', async () => {
    const storage = await yearStorage();
    await saveLines(storage, MAIN_ACCOUNT, [{ ...INCOME_LINE, date: '2027-01-05' }, GAP_LINE]);

    const { rows } = await openPack(storage);

    expect(rows.filter((row) => row.document === '2026-002').map((row) => [row.row, row.payment_date])).toEqual([['document', '2027-01-05']]);
  });

  it('AC-07 with a replaced invoice and a draft in the folder, includes only the invoice in force', async () => {
    const storage = await yearStorage();
    await storage.writeNew('superseded/2026-001-old/2026-001.pdf', textBytes('%PDF replaced'));
    await storage.writeNew('superseded/2026-001-old/invoice.json', String(await storage.readText('invoices/2026/2026-001/invoice.json')));
    await storage.writeNew('drafts/draft-9.json', '{"date":"2026-11-08"}');

    const { names, text } = await openPack(storage);

    expect({ sales: names.filter((name) => name.includes('/sales/')), inForce: text('2026-11/sales/2026-001.pdf'), other: names.filter((name) => /superseded|draft/.test(name)) }).toEqual({
      sales: ['2026-11/sales/2026-001.pdf', '2026-11/sales/2026-002.pdf', '2026-12/sales/CN-2026-001.pdf'], inForce: '%PDF 2026-001', other: [],
    });
  });

  it('with a year that is not YYYY, refuses', async () => {
    const storage = await yearStorage();

    const exporting = exportYearPack(storage, '26', AFTER_YEAR);

    await expect(exporting).rejects.toThrow('year: must be YYYY');
  });

  it('with a year that has nothing, saves a zip that holds only the summary with the last line of each account', async () => {
    const storage = await yearStorage();

    const { names, rows } = await openPack(storage, '2019');

    expect({ names, rows: rows.map((row) => row.row) }).toEqual({ names: ['summary-2019.xlsx'], rows: ['last-bank-line', 'last-bank-line'] });
  });
});
