import { describe, expect, it } from 'vitest';

import { cancelRepayment, markPersonal, recordRepayment } from '../bank/personal';
import { cardLine } from '../testing/inboxFixtures';
import { csvRows, openPack } from '../testing/openPack';
import { FEE_LINE, GAP_LINE, INCOME_LINE, MAIN_ACCOUNT, saveLines, yearStorage } from '../testing/yearPackFixtures';

const FILE = 'owner-owes-2026.csv';
const OLD = cardLine('OLD', '2025-12-20', -3000);
const SHOP = cardLine('SHOP', '2026-10-12', -4000);

describe('exportYearPack personal list', () => {
  it('AC-26 with personal purchases and a repayment, lists them with the amount owed before and after the year', async () => {
    const storage = await yearStorage();
    await saveLines(storage, MAIN_ACCOUNT, [INCOME_LINE, FEE_LINE, GAP_LINE, SHOP, OLD]);
    await markPersonal(storage, { account: MAIN_ACCOUNT, key: 'OLD' });
    await markPersonal(storage, { account: MAIN_ACCOUNT, key: 'SHOP' });
    await recordRepayment(storage, '2026-11-25', 5000);

    const { names, text } = await openPack(storage);

    expect({ file: names.includes(FILE), rows: csvRows(text(FILE)) }).toEqual({
      file: true,
      rows: [
        ['owed-before', '2026-01-01', '', '', '30.00', ''], ['personal', '2026-10-12', MAIN_ACCOUNT, SHOP.description, '40.00', ''],
        ['repayment', '2026-11-25', '', '', '-50.00', '2025-12-20 SAMPLE SHOP LTD 30.00 ; 2026-10-12 SAMPLE SHOP LTD 20.00'], ['owed-after', '2026-12-31', '', '', '20.00', ''],
      ],
    });
  });

  it('AC-26 with a repayment cancelled in the next year, lists both in its own year and leaves the total', async () => {
    const storage = await yearStorage();
    await recordRepayment(storage, '2026-11-25', 5000);
    await cancelRepayment(storage, '1', '2027-01-05');

    const { text } = await openPack(storage);

    expect(csvRows(text(FILE))).toEqual([
      ['owed-before', '2026-01-01', '', '', '0.00', ''], ['repayment', '2026-11-25', '', '', '-50.00', ''], ['repayment-cancelled', '2027-01-05', '', '', '50.00', ''], ['owed-after', '2026-12-31', '', '', '0.00', ''],
    ]);
  });

  it('AC-26 with a repayment that names a purchase, and a cancelled one that did too, says which purchase each was for', async () => {
    const storage = await yearStorage();
    const target = { account: MAIN_ACCOUNT, key: 'SHOP' };
    await saveLines(storage, MAIN_ACCOUNT, [SHOP, OLD]);
    await markPersonal(storage, { account: MAIN_ACCOUNT, key: 'OLD' });
    await markPersonal(storage, target);
    await recordRepayment(storage, '2026-11-25', 4000, { id: 'a', lines: [target] });
    await cancelRepayment(storage, 'a', '2026-11-26');
    await recordRepayment(storage, '2026-11-27', 4000, { id: 'b', lines: [target] });

    const { text } = await openPack(storage);

    expect(csvRows(text(FILE)).filter(([name]) => name?.startsWith('repayment')).map(([name, date, , , , covers]) => [name, date, covers])).toEqual([
      ['repayment', '2026-11-25', '2026-10-12 SAMPLE SHOP LTD'], ['repayment-cancelled', '2026-11-26', ''], ['repayment', '2026-11-27', '2026-10-12 SAMPLE SHOP LTD 40.00'],
    ]);
  });

  it('AC-26 with a purchase of the next year, leaves the list of this year as it was', async () => {
    const storage = await yearStorage();
    await saveLines(storage, MAIN_ACCOUNT, [{ ...SHOP, key: 'NEXT', date: '2027-01-10' }]);
    await markPersonal(storage, { account: MAIN_ACCOUNT, key: 'NEXT' });
    await recordRepayment(storage, '2026-11-25', 4000);

    const { text } = await openPack(storage);

    expect(csvRows(text(FILE)).find(([name]) => name === 'repayment')).toEqual(['repayment', '2026-11-25', '', '', '-40.00', '']);
  });

  it('AC-26 with a repayment recorded, adds only the list and leaves the summary and the gap count', async () => {
    const storage = await yearStorage();
    const before = await openPack(storage);
    await recordRepayment(storage, '2026-11-25', 5000);

    const after = await openPack(storage);

    expect({ added: after.names.filter((name) => !before.names.includes(name)), rows: after.rows, gapCount: after.gapCount }).toEqual({ added: [FILE], rows: before.rows, gapCount: before.gapCount });
  });

  it('with nothing personal, adds no list', async () => {
    const storage = await yearStorage();

    const { names } = await openPack(storage);

    expect(names.filter((name) => name.startsWith('owner-owes'))).toEqual([]);
  });
});
