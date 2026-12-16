import { describe, expect, it } from 'vitest';

import { LineKind } from '../bank/LineKind';
import { ProofKind } from '../bank/ProofKind';
import { addExpense } from '../expenses/expenseFolder';
import { expenseInput } from '../testing/expenseFixtures';
import { markBillPaid } from '../bills/billProof';
import { markPaid } from '../paymentStatus';
import { csvRows, openPack } from '../testing/openPack';
import {
  addOldBill, AFTER_YEAR, BILL_DIR, BILL_LINE, GAP_LINE, INCOME_LINE, MAIN_ACCOUNT, OLD_BILL_DIR, packLine, saveLines, SECOND_ACCOUNT, textBytes, yearStorage,
} from '../testing/yearPackFixtures';
import { yearPackPreview } from './yearPack';

const OLD_BILL_LINE = { ...GAP_LINE, proof: { kind: ProofKind.Bill, ref: OLD_BILL_DIR, files: [`${OLD_BILL_DIR}/bill.pdf`] } };

describe('exportYearPack gaps by reason', () => {
  it('AC-06 with an unsorted line, lists it as to review and counts it', async () => {
    const storage = await yearStorage();
    await saveLines(storage, MAIN_ACCOUNT, [packLine({ date: '2026-10-12', kind: LineKind.ToReview, amountCents: -2500 })]);

    const { gapCount, text } = await openPack(storage);

    expect({ gapCount, rows: csvRows(text('2026-10/missing.csv')).map((row) => row.slice(0, 2)) }).toEqual({ gapCount: 1, rows: [['to-review', '2026-10-12']] });
  });

  it('AC-06 with a line naming one issued and one unknown invoice, names the unknown one as a gap', async () => {
    const storage = await yearStorage();
    await saveLines(storage, MAIN_ACCOUNT, [{ ...INCOME_LINE, invoiceNumbers: ['2026-001', '2026-009'] }]);

    const { gapCount, text } = await openPack(storage);

    const [row] = csvRows(text('2026-12/missing.csv'));
    expect({ gapCount, reason: row?.[0], date: row?.[1], file: row?.[6] }).toEqual({ gapCount: 1, reason: 'unknown-invoice', date: '2026-12-03', file: '2026-009' });
  });

  it('AC-06 with an expense that has no receipt and no bank line, names it in its month and counts it', async () => {
    const storage = await yearStorage();
    await saveLines(storage, MAIN_ACCOUNT, []);
    await addExpense(storage, expenseInput({ date: '2026-11-25', supplier: 'Sample Kiosk' }));

    const { gapCount, text } = await openPack(storage);

    expect({ gapCount, rows: csvRows(text('2026-11/missing.csv')) }).toEqual({ gapCount: 1, rows: [['no-receipt', '2026-11-25', '', 'Sample Kiosk', '7.00', 'EUR', '']] });
  });

  it('AC-06 with an expense that has no receipt and is paid by a line, counts the gap once', async () => {
    const storage = await yearStorage();
    const { dir } = await addExpense(storage, expenseInput({ date: '2026-10-09', supplier: 'Sample Kiosk' }));
    await saveLines(storage, MAIN_ACCOUNT, [{ ...GAP_LINE, proof: { kind: ProofKind.Expense, ref: dir, files: [] } }]);

    const { gapCount } = await openPack(storage);

    expect(gapCount).toBe(1);
  });
});

describe('exportYearPack amounts', () => {
  it('AC-04 with one bill paid by two lines, gives its amounts once and marks the second line as a repeat', async () => {
    const storage = await yearStorage();
    await saveLines(storage, SECOND_ACCOUNT, [{ ...BILL_LINE, key: 'later', date: '2026-12-20', amountCents: -5900 }, { ...BILL_LINE, amountCents: -6000 }]);

    const { rows } = await openPack(storage);

    expect(rows.filter((row) => row.document === '77').map((row) => [row.bank_date, row.net, row.vat, row.total, row.note]))
      .toEqual([['2026-12-10', '100', '19', '119', null], ['2026-12-20', null, null, null, 'amounts of 77 are on an earlier line']]);
  });

  it('AC-04 with a line paying a bill of another year, marks that year and leaves its amounts out', async () => {
    const storage = await yearStorage();
    await addOldBill(storage);
    await saveLines(storage, MAIN_ACCOUNT, [OLD_BILL_LINE]);

    const { rows } = await openPack(storage);

    const [row] = rows;
    expect([row?.document, row?.document_date, row?.net, row?.vat, row?.total, row?.payment_date]).toEqual(['12 (2025)', '2025-12-28', null, null, null, '2026-10-09']);
  });

  it('AC-04 with bills, expenses and invoices, gives the reclaimable VAT and what is not subject to VAT', async () => {
    const storage = await yearStorage();
    const bill = JSON.parse(String(await storage.readText(`${BILL_DIR}/bill.json`))) as object;
    await storage.replace(`${BILL_DIR}/bill.json`, JSON.stringify({ ...bill, net: 60, vat: 19, notSubjectToVat: 40 }));
    await addExpense(storage, expenseInput({ date: '2026-11-25', vatReclaimable: false }));

    const { rows } = await openPack(storage);

    const of = (document: string): unknown[] => rows.filter((row) => row.document === document).map((row) => [row.reclaimable_vat, row.not_subject_to_vat]);
    expect({ bill: of('77'), reclaimable: of('2026-11-14-example'), notReclaimable: of('2026-11-25-example'), credit: of('CN-2026-001') })
      .toEqual({ bill: [['19', '40']], reclaimable: [['1.12', '0']], notReclaimable: [['0', '0']], credit: [[null, null]] });
  });

  it('AC-04 with amounts of two sources, says in the column names which currency each one is in', async () => {
    const storage = await yearStorage();

    const { rows } = await openPack(storage);

    expect(Object.keys(rows[0] ?? {}).filter((name) => name.includes('currency'))).toEqual(['amount_in_account_currency', 'document_currency']);
  });
});

describe('exportYearPack files', () => {
  it('AC-02 with a line paying a bill of another year, says which pack holds it and names no path', async () => {
    const storage = await yearStorage();
    await addOldBill(storage);
    await saveLines(storage, MAIN_ACCOUNT, [OLD_BILL_LINE]);

    const { rows, text, gapCount } = await openPack(storage);

    const csv = text(`2026-10/bank/${MAIN_ACCOUNT}/bank-proof-2026-10.csv`);
    expect({ files: rows[0]?.files, inCsv: csv.includes(',in the 2025 pack,'), path: csv.includes(OLD_BILL_DIR), gapCount }).toEqual({ files: 'in the 2025 pack', inCsv: true, path: false, gapCount: 0 });
  });

  it('AC-08 with the PDF of a bill of another year gone, names it in the month of the line and adds no file', async () => {
    const storage = await yearStorage();
    await addOldBill(storage);
    await storage.remove(`${OLD_BILL_DIR}/bill.pdf`);
    await saveLines(storage, MAIN_ACCOUNT, [OLD_BILL_LINE]);

    const { missingFiles, text } = await openPack(storage);

    expect({ missingFiles, inMonth: csvRows(text('2026-10/missing.csv')).map((row) => [row[0], row[6]]) })
      .toEqual({ missingFiles: [`${OLD_BILL_DIR}/bill.pdf`], inMonth: [['missing-file', `${OLD_BILL_DIR}/bill.pdf`]] });
  });

  it.each([
    ['no invoice.json', null], ['broken JSON', '{broken'], ['another shape', '{"lines":[],"totals":{}}'],
  ])('AC-08 with an invoice folder that has %s, saves the pack and names the record', async (_case, record) => {
    const storage = await yearStorage();
    const path = 'invoices/2026/2026-002/invoice.json';
    await (record === null ? storage.remove(path) : storage.replace(path, record));

    const { missingFiles, gapCount } = await openPack(storage);

    expect({ missingFiles, gapCount }).toEqual({ missingFiles: [path], gapCount: 3 });
  });

  it.each([
    ['of an account with lines', MAIN_ACCOUNT], ['of an account with no ledger', '000000000009'],
  ])('AC-03 with a statement %s whose dates cannot be told, includes it and names it', async (_case, account) => {
    const storage = await yearStorage();
    await storage.writeNew(`bank/statements/${account}/export.xlsx`, textBytes('xlsx undated'));

    const { rows, text } = await openPack(storage);

    const path = `undated-statements/${account}/export.xlsx`;
    expect({ content: text(path), named: rows.filter((row) => row.row === 'undated-statement').map((row) => [row.account, row.files]) })
      .toEqual({ content: 'xlsx undated', named: [[account, path]] });
  });
});

describe('exportYearPack payments the bank does not show', () => {
  it('AC-05 with an invoice and a bill marked paid and no bank line, says the bank has not shown them', async () => {
    const storage = await yearStorage();
    await saveLines(storage, MAIN_ACCOUNT, [GAP_LINE]);
    await saveLines(storage, SECOND_ACCOUNT, []);
    await markPaid(storage, '2026-001', '2026-12-14');
    await markBillPaid(storage, BILL_DIR, '2026-12-15');

    const { rows } = await openPack(storage);

    const noteOf = (document: string): unknown => rows.find((row) => row.document === document)?.note;
    expect({ paid: noteOf('2026-001'), bill: noteOf('77'), unpaid: noteOf('2026-002') })
      .toEqual({ paid: 'marked paid on 2026-12-14, not seen in the bank', bill: 'marked paid on 2026-12-15, not seen in the bank', unpaid: null });
  });

  it('AC-05 with an invoice marked paid and a bank line in the next year, gives the bank date and no note', async () => {
    const storage = await yearStorage();
    await saveLines(storage, MAIN_ACCOUNT, [{ ...INCOME_LINE, date: '2027-01-05' }, GAP_LINE]);

    const { rows } = await openPack(storage);

    const row = rows.find((candidate) => candidate.document === '2026-001');
    expect([row?.payment_date, row?.note]).toEqual(['2027-01-05', null]);
  });

  it('AC-08 with the payment status of an invoice broken, saves the pack and names the status file', async () => {
    const storage = await yearStorage();
    await storage.replace('invoices/2026/2026-001/status.json', '{broken');

    const { missingFiles, names } = await openPack(storage);

    expect({ missingFiles, pdf: names.includes('2026-11/sales/2026-001.pdf') }).toEqual({ missingFiles: ['invoices/2026/2026-001/status.json'], pdf: true });
  });
});

describe('year pack numbers before saving', () => {
  it('AC-06 with a file gone, the preview counts and names it as the saved pack does', async () => {
    const storage = await yearStorage();
    await storage.remove(`${BILL_DIR}/bill.pdf`);

    const { gapCount, missingFiles } = await yearPackPreview(storage, '2026', AFTER_YEAR);

    const saved = await openPack(storage);
    expect({ gapCount, missingFiles, saved: [saved.gapCount, saved.missingFiles] })
      .toEqual({ gapCount: 2, missingFiles: [`${BILL_DIR}/bill.pdf`], saved: [2, [`${BILL_DIR}/bill.pdf`]] });
  });

  it('AC-09 with dates no statement covers, keeps them out of the gap count', async () => {
    const storage = await yearStorage();
    await storage.remove(`bank/${MAIN_ACCOUNT}/statements.json`);

    const { gapCount, coverage } = await yearPackPreview(storage, '2026', AFTER_YEAR);

    expect({ gapCount, uncovered: coverage[0]?.uncovered.length }).toEqual({ gapCount: 1, uncovered: 2 });
  });

  it.each([
    ['cut off', '[{"date":'], ['not a list', '{}'], ['a line with no amount', '[{"key":"a","date":"2026-10-09"}]'],
  ])('AC-06 with a ledger that is %s, stops and names the file instead of leaving its bank lines out', async (_case, content) => {
    const storage = await yearStorage();
    const path = `bank/${MAIN_ACCOUNT}/lines.json`;
    await storage.replace(path, content);

    const exporting = openPack(storage);

    await expect(exporting).rejects.toThrow(path);
  });
});
