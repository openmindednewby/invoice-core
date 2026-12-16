import { describe, expect, it } from 'vitest';

import { auditSummary } from '../audit/auditSummary';
import { readLedger } from '../bank/ledgerStore';
import { ProofKind } from '../bank/ProofKind';
import { markBillPaid } from '../bills/billProof';
import { markPaid } from '../paymentStatus';
import {
  AFTER_YEAR, BILL_DIR, BILL_LINE, FEE_LINE, GAP_LINE, INCOME_LINE, MAIN_ACCOUNT, MAIN_AUTUMN, MAIN_DECEMBER, saveImports, saveLines, SECOND_ACCOUNT, textBytes, yearStorage,
} from '../testing/yearPackFixtures';
import { messyStorage, preview, REVIEW_LINE } from '../testing/messyYear';
import { GapReason } from './GapReason';
import { GapTargetKind } from './GapTargetKind';
import { MonthCoverage } from './MonthCoverage';
import { coverageOf, loadAccounts, monthCoverage } from './packBank';
import type { YearPackPreview } from './previewTypes';

const COVERED_FROM = 9;

function coverageByMonth({ months }: YearPackPreview): MonthCoverage[] {
  return months.map(({ coverage }) => coverage);
}

describe('yearPackPreview year numbers', () => {
  it('AC-06 with documents and bank lines, counts both', async () => {
    const storage = await yearStorage();

    const { documentCount, lineCount } = await preview(storage);

    expect({ documentCount, lineCount }).toEqual({ documentCount: 5, lineCount: 4 });
  });

  it('AC-06 with every reason for a gap, counts the gaps by reason', async () => {
    const storage = await messyStorage();

    const { gapsByReason } = await preview(storage);

    expect(gapsByReason).toEqual([
      { reason: GapReason.NoDocument, count: 2 }, { reason: GapReason.ToReview, count: 1 }, { reason: GapReason.NoReceipt, count: 1 },
      { reason: GapReason.UnknownInvoice, count: 1 }, { reason: GapReason.MissingFile, count: 1 }, { reason: GapReason.UnreadableRecord, count: 2 },
    ]);
  });

  it('AC-05 with an invoice and a bill marked paid and no bank line, names both and counts neither as a gap', async () => {
    const storage = await yearStorage();
    await saveLines(storage, MAIN_ACCOUNT, [FEE_LINE]);
    await saveLines(storage, SECOND_ACCOUNT, []);
    await markPaid(storage, '2026-001', '2026-12-14');
    await markBillPaid(storage, BILL_DIR, '2026-12-15');

    const { paidNotInBank, gapCount } = await preview(storage);

    expect({ paidNotInBank, gapCount }).toEqual({ gapCount: 0, paidNotInBank: [
      { open: { kind: GapTargetKind.Bill, ref: BILL_DIR }, number: '77', name: 'Example Supplier', date: '2026-11-02', paidOn: '2026-12-15', amountCents: 11900, currency: 'EUR' },
      { open: { kind: GapTargetKind.Invoice, ref: '2026-001' }, number: '2026-001', name: 'Acme S.A.', date: '2026-11-06', paidOn: '2026-12-14', amountCents: 11900, currency: 'EUR' },
    ] });
  });

  it('AC-05 with the bank line of a paid invoice in the next year, names only the bill the bank never showed', async () => {
    const storage = await yearStorage();
    await saveLines(storage, MAIN_ACCOUNT, [{ ...INCOME_LINE, date: '2027-01-05' }]);
    await saveLines(storage, SECOND_ACCOUNT, []);

    const { paidNotInBank } = await preview(storage);

    expect(paidNotInBank.map(({ number }) => number)).toEqual(['77']);
  });

  it('AC-04 with lines of several kinds and years, gives the totals by kind and category of the Audit tab', async () => {
    const storage = await yearStorage();
    await saveLines(storage, MAIN_ACCOUNT, [INCOME_LINE, REVIEW_LINE, GAP_LINE, FEE_LINE, { ...GAP_LINE, key: 'old', date: '2025-12-30' }]);

    const { byKind, byCategory } = await preview(storage);

    const audit = auditSummary([...(await readLedger(storage, MAIN_ACCOUNT)), ...(await readLedger(storage, SECOND_ACCOUNT))], 2026);
    expect({ byKind, byCategory, kinds: byKind.length }).toEqual({ byKind: audit.byKind, byCategory: audit.byCategory, kinds: 4 });
  });
});

describe('yearPackPreview months', () => {
  it('AC-06 with three busy months, gives all twelve with their sales, purchases, bank lines and proof', async () => {
    const storage = await yearStorage();

    const { months } = await preview(storage);

    const numbers = months.map(({ month, salesCount, purchasesCount, lineCount, proofNeededCount, provenCount }) => [month, salesCount, purchasesCount, lineCount, proofNeededCount, provenCount]);
    const quiet = ['01', '02', '03', '04', '05', '06', '07', '08', '09'].map((month) => [`2026-${month}`, 0, 0, 0, 0, 0]);
    expect(numbers).toEqual([...quiet, ['2026-10', 0, 0, 2, 1, 0], ['2026-11', 2, 2, 0, 0, 0], ['2026-12', 1, 0, 2, 2, 2]]);
  });

  it('AC-06 with a line linked to an expense folder that is gone, counts it as without proof, as its gap says', async () => {
    const storage = await yearStorage();
    const ref = 'expenses/2026/2026-10-09-gone';
    await saveLines(storage, MAIN_ACCOUNT, [{ ...GAP_LINE, proof: { kind: ProofKind.Expense, ref, files: [`${ref}/receipt/a.pdf`] } }]);

    const { months } = await preview(storage);

    const october = months.find(({ month }) => month === '2026-10');
    expect({ needed: october?.proofNeededCount, proven: october?.provenCount, gaps: october?.gaps.map(({ reason, path, open }) => [reason, path, open?.kind]) }).toEqual({
      needed: 1, proven: 0, gaps: [[GapReason.NoDocument, null, GapTargetKind.BankLine], [GapReason.MissingFile, `${ref}/receipt/a.pdf`, GapTargetKind.BankLine]],
    });
  });

  it('AC-09 with statements from October on and a second account that starts in December, covers those three months fully and the others come before the first line', async () => {
    const storage = await yearStorage();

    const coverage = coverageByMonth(await preview(storage));

    expect(coverage).toEqual([...Array<MonthCoverage>(COVERED_FROM).fill(MonthCoverage.BeforeFirstLine), MonthCoverage.Full, MonthCoverage.Full, MonthCoverage.Full]);
  });

  it('AC-09 with the statement of December imported on the 3rd, covers December partly', async () => {
    const storage = await yearStorage();
    await saveImports(storage, MAIN_ACCOUNT, [MAIN_AUTUMN, MAIN_DECEMBER], '2026-12-03');

    const coverage = coverageByMonth(await preview(storage, '2026-12-16'));

    expect(coverage.slice(-2)).toEqual([MonthCoverage.Full, MonthCoverage.Partly]);
  });

  it('AC-09 with one account covered and another open since October, covers those months partly', async () => {
    const storage = await yearStorage();
    await saveLines(storage, SECOND_ACCOUNT, [BILL_LINE, { ...BILL_LINE, key: 'early', date: '2026-10-05', statementFile: '' }]);

    const coverage = coverageByMonth(await preview(storage));

    expect(coverage.slice(COVERED_FROM - 1)).toEqual([MonthCoverage.BeforeFirstLine, MonthCoverage.Partly, MonthCoverage.Partly, MonthCoverage.Full]);
  });

  it('AC-09 with today in November, covers November so far and says not yet for December', async () => {
    const storage = await yearStorage();

    const coverage = coverageByMonth(await preview(storage, '2026-11-10'));

    expect(coverage.slice(-2)).toEqual([MonthCoverage.SoFar, MonthCoverage.NotYet]);
  });

  it('AC-09 with today the last day of November, covers November fully', async () => {
    const storage = await yearStorage();

    const coverage = coverageByMonth(await preview(storage, '2026-11-30'));

    expect(coverage.slice(-2)).toEqual([MonthCoverage.Full, MonthCoverage.NotYet]);
  });

  it('AC-09 with an account whose first line and statement start on the 5th, covers that month fully', async () => {
    const storage = await yearStorage();
    const statementFile = `bank/statements/${MAIN_ACCOUNT}/2026-11-05_2026-11-30.xlsx`;
    await storage.remove(MAIN_AUTUMN);
    await storage.writeNew(statementFile, textBytes('xlsx'));
    await saveImports(storage, MAIN_ACCOUNT, [statementFile, MAIN_DECEMBER]);
    await saveLines(storage, MAIN_ACCOUNT, [{ ...GAP_LINE, date: '2026-11-05', statementFile }]);

    const coverage = coverageByMonth(await preview(storage));

    expect(coverage.slice(-3)).toEqual([MonthCoverage.BeforeFirstLine, MonthCoverage.Full, MonthCoverage.Full]);
  });

  it('AC-09 with a first line in August and no statement before October, covers none of August and September', async () => {
    const storage = await yearStorage();
    await saveLines(storage, MAIN_ACCOUNT, [INCOME_LINE, { ...FEE_LINE, date: '2026-08-20', statementFile: '' }]);

    const coverage = coverageByMonth(await preview(storage));

    expect(coverage.slice(6, 10)).toEqual([MonthCoverage.BeforeFirstLine, MonthCoverage.None, MonthCoverage.None, MonthCoverage.Full]);
  });

  it('AC-06 with the PDF of a linked bill gone, does not count its line as proven', async () => {
    const storage = await yearStorage();
    await storage.remove(`${BILL_DIR}/bill.pdf`);

    const { months } = await preview(storage);

    const december = months.find(({ month }) => month === '2026-12');
    expect([december?.proofNeededCount, december?.provenCount]).toEqual([2, 1]);
  });
});

describe('monthCoverage', () => {
  it('AC-09 with the coverage list in another order than the accounts, pairs them by account', async () => {
    const storage = await yearStorage();
    await saveLines(storage, SECOND_ACCOUNT, []);
    const accounts = await loadAccounts(storage, AFTER_YEAR);
    const reversed = coverageOf(accounts, '2026', AFTER_YEAR).reverse();

    const coverage = monthCoverage(accounts, reversed, '2026-11', AFTER_YEAR);

    expect(coverage).toBe(MonthCoverage.Full);
  });
});
