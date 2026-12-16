import { describe, expect, it } from 'vitest';

import { openPack } from '../testing/openPack';
import {
  AFTER_YEAR, BILL_LINE, FEE_LINE, GAP_LINE, INCOME_LINE, MAIN_ACCOUNT, MAIN_AUTUMN, MAIN_DECEMBER, saveImports, saveLines, SECOND_ACCOUNT, SECOND_DECEMBER, textBytes, yearStorage,
} from '../testing/yearPackFixtures';
import { yearPackPreview } from './yearPack';

describe('yearPackPreview coverage', () => {
  it('AC-09 with statements that leave the year open, gives the joined dates and the last line of each account', async () => {
    const storage = await yearStorage();

    const { coverage } = await yearPackPreview(storage, '2026', AFTER_YEAR);

    expect(coverage).toEqual([
      { account: MAIN_ACCOUNT, ranges: [{ from: '2026-10-01', to: '2026-12-31' }], uncovered: [], lastLineDate: '2026-12-03' },
      { account: SECOND_ACCOUNT, ranges: [{ from: '2026-12-01', to: '2026-12-31' }], uncovered: [], lastLineDate: '2026-12-10' },
    ]);
  });

  it('AC-09 with a hole between statements and one over new year, keeps the hole and stops at the year end', async () => {
    const storage = await yearStorage();
    await storage.remove(MAIN_DECEMBER);
    await saveLines(storage, MAIN_ACCOUNT, [GAP_LINE]);
    const overNewYear = `bank/statements/${MAIN_ACCOUNT}/2026-12-15_2027-01-31.xlsx`;
    await storage.writeNew(overNewYear, textBytes('xlsx'));
    await saveImports(storage, MAIN_ACCOUNT, [MAIN_AUTUMN, overNewYear]);

    const { coverage } = await yearPackPreview(storage, '2026', AFTER_YEAR);

    expect({ ranges: coverage[0]?.ranges, uncovered: coverage[0]?.uncovered })
      .toEqual({ ranges: [{ from: '2026-10-01', to: '2026-11-30' }, { from: '2026-12-15', to: '2026-12-31' }], uncovered: [{ from: '2026-12-01', to: '2026-12-14' }] });
  });

  it('AC-09 with a statement named without dates, uses the first and last date of its lines', async () => {
    const storage = await yearStorage();
    const statementFile = `bank/statements/${SECOND_ACCOUNT}/account.xlsx`;
    await storage.remove(SECOND_DECEMBER);
    await storage.writeNew(statementFile, textBytes('xlsx'));
    await saveLines(storage, SECOND_ACCOUNT, [{ ...BILL_LINE, statementFile }, { ...BILL_LINE, key: 'b', date: '2026-12-02', statementFile }]);

    const { coverage } = await yearPackPreview(storage, '2026', AFTER_YEAR);

    expect(coverage[1]?.ranges).toEqual([{ from: '2026-12-02', to: '2026-12-10' }]);
  });

  it('AC-09 with a statement imported today that ends later, claims no day after today', async () => {
    const storage = await yearStorage();

    const { coverage } = await yearPackPreview(storage, '2026', '2026-12-16');

    expect(coverage[0]).toEqual({
      account: MAIN_ACCOUNT, ranges: [{ from: '2026-10-01', to: '2026-12-16' }], uncovered: [], lastLineDate: '2026-12-03',
    });
  });

  it('AC-09 with a line long before the first statement, leaves the days from that line uncovered', async () => {
    const storage = await yearStorage();
    await saveLines(storage, MAIN_ACCOUNT, [INCOME_LINE, { ...FEE_LINE, date: '2026-03-05', statementFile: '' }]);

    const { coverage } = await yearPackPreview(storage, '2026', AFTER_YEAR);

    expect(coverage[0]?.uncovered).toEqual([{ from: '2026-03-05', to: '2026-09-30' }]);
  });

  it('AC-09 with an account that has no statement in the year, still returns it with no covered dates', async () => {
    const storage = await yearStorage();

    const { coverage } = await yearPackPreview(storage, '2027', '2027-01-31');

    expect(coverage[0]).toEqual({ account: MAIN_ACCOUNT, ranges: [], uncovered: [{ from: '2027-01-01', to: '2027-01-31' }], lastLineDate: '2026-12-03' });
  });

  it('AC-09 with today not a real date, refuses', async () => {
    const storage = await yearStorage();

    const previewing = yearPackPreview(storage, '2026', '16/12/2026');

    await expect(previewing).rejects.toThrow('today: must be a real date as YYYY-MM-DD');
  });
});

describe('exportYearPack coverage', () => {
  it('AC-09 with dates no statement covers, states them and the last bank line of each account in the summary', async () => {
    const storage = await yearStorage();
    await saveImports(storage, MAIN_ACCOUNT, [MAIN_AUTUMN, MAIN_DECEMBER], '2026-12-03');
    await saveImports(storage, SECOND_ACCOUNT, [SECOND_DECEMBER], '2026-12-10');

    const { rows } = await openPack(storage, '2026', '2026-12-16');

    expect(rows.filter((row) => row.row === 'no-statement' || row.row === 'last-bank-line').map((row) => [row.row, row.account, row.bank_date, row.description])).toEqual([
      ['no-statement', MAIN_ACCOUNT, null, 'no bank statement from 2026-12-04 to 2026-12-16'], ['no-statement', SECOND_ACCOUNT, null, 'no bank statement from 2026-12-11 to 2026-12-16'],
      ['last-bank-line', MAIN_ACCOUNT, '2026-12-03', null], ['last-bank-line', SECOND_ACCOUNT, '2026-12-10', null],
    ]);
  });
});
