import { describe, expect, it } from 'vitest';

import type { InvoiceStorage } from '../storage';
import { cardLine, filesOf, storageWith } from '../testing/inboxFixtures';
import { MAIN_ACCOUNT } from '../testing/yearPackFixtures';
import type { LineRef } from './bankLine';
import { LineKind } from './LineKind';
import type { OwnerDebt } from './ownerDebt';
import { cancelRepayment, markPersonal, readOwnerDebt, recordRepayment, recordRepaymentLine, undoPersonal } from './personal';

const OLD = { account: MAIN_ACCOUNT, key: 'OLD' };
const CINEMA = { account: MAIN_ACCOUNT, key: 'CINEMA' };
const MARKET = { account: MAIN_ACCOUNT, key: 'MARKET' };
const BACK = { account: MAIN_ACCOUNT, key: 'BACK' };
const REPAID_ON = '2026-12-16';

async function withPersonal(marked: LineRef[] = [CINEMA, MARKET]): Promise<InvoiceStorage> {
  const storage = await storageWith([
    cardLine('BACK', '2026-12-02', 2340, { kind: LineKind.OwnerMoneyIn, category: null }),
    cardLine('MARKET', '2026-11-24', -2340, { description: 'Olive Tree Market PURCHASE CY' }),
    cardLine('CINEMA', '2026-11-19', -1900),
    cardLine('OLD', '2026-11-01', -500),
  ]);
  for (const line of marked) {
    await markPersonal(storage, line);
  }
  return storage;
}

function leftOf({ purchases }: OwnerDebt): Array<[string, number]> {
  return purchases.map(({ key, leftCents }) => [key, leftCents]);
}

function coveredBy({ history }: OwnerDebt): Array<Array<[string, number]>> {
  return history.map(({ covered }) => covered.map(({ key, coveredCents }) => [key, coveredCents]));
}

describe('recordRepayment with the lines it covers', () => {
  it('AC-26 with the newer of two purchases named, repays that one only', async () => {
    const storage = await withPersonal();

    await recordRepayment(storage, REPAID_ON, 2340, { lines: [MARKET] });

    const debt = await readOwnerDebt(storage);
    expect({ left: leftOf(debt), covered: coveredBy(debt), owed: debt.owedCents }).toEqual({ left: [['CINEMA', 1900], ['MARKET', 0]], covered: [[['MARKET', 2340]]], owed: 1900 });
  });

  it('AC-26 with no line named, clears the oldest first', async () => {
    const storage = await withPersonal();

    await recordRepayment(storage, REPAID_ON, 2000);

    const debt = await readOwnerDebt(storage);
    expect({ left: leftOf(debt), covered: coveredBy(debt) }).toEqual({ left: [['CINEMA', 0], ['MARKET', 2240]], covered: [[['CINEMA', 1900], ['MARKET', 100]]] });
  });

  it('AC-26 with a purchase named first and no line named later, clears the oldest of the others', async () => {
    const storage = await withPersonal([OLD, CINEMA, MARKET]);
    await recordRepayment(storage, REPAID_ON, 500, { lines: [OLD] });

    await recordRepayment(storage, REPAID_ON, 1000);

    expect(leftOf(await readOwnerDebt(storage))).toEqual([['OLD', 0], ['CINEMA', 900], ['MARKET', 2340]]);
  });

  it('AC-26 with the rest of a partly repaid purchase named and an older purchase marked later, keeps the named one repaid', async () => {
    const storage = await withPersonal();
    await recordRepayment(storage, REPAID_ON, 2000);
    await recordRepayment(storage, REPAID_ON, 2240, { lines: [MARKET] });

    await markPersonal(storage, OLD);

    const debt = await readOwnerDebt(storage);
    expect({ left: leftOf(debt), owed: debt.owedCents }).toEqual({ left: [['OLD', 0], ['CINEMA', 500], ['MARKET', 0]], owed: 500 });
  });

  it.each([
    ['a purchase named in another repayment', 2340, [MARKET], 'lines: 2026-11-24 Olive Tree Market is already repaid'],
    ['a line that is not personal', 500, [OLD], 'lines: OLD is not a personal purchase'],
    ['an empty list', 1900, [], 'lines: must name at least one line'],
    ['an amount that is not what is left on the line', 1800, [CINEMA], 'amountCents: must be 19.00, what is left on these lines'],
    ['one line named twice', 3800, [CINEMA, CINEMA], 'amountCents: must be 19.00, what is left on these lines'],
  ])('AC-26 with %s, refuses and records nothing', async (_case, amountCents, lines, message) => {
    const storage = await withPersonal();
    await recordRepayment(storage, REPAID_ON, 2340, { lines: [MARKET] });
    const before = await filesOf(storage);

    const refused = recordRepayment(storage, REPAID_ON, amountCents, { lines });

    await expect(refused).rejects.toThrow(message);
    expect(await filesOf(storage)).toEqual(before);
  });

  it('AC-26 with a purchase already cleared by a repayment that names none, refuses to cover it again', async () => {
    const storage = await withPersonal();
    await recordRepayment(storage, REPAID_ON, 1900);

    const refused = recordRepayment(storage, REPAID_ON, 1900, { lines: [CINEMA] });

    await expect(refused).rejects.toThrow('lines: 2026-11-19 SAMPLE SHOP LTD is already repaid');
  });

  it('AC-26 with the repayment cancelled, opens its purchase again, keeps it named in the history and lets it be repaid', async () => {
    const storage = await withPersonal();
    const { id } = await recordRepayment(storage, REPAID_ON, 2340, { lines: [MARKET] });
    await cancelRepayment(storage, id, '2026-12-17');
    const cancelled = await readOwnerDebt(storage);

    await recordRepayment(storage, '2026-12-18', 2340, { lines: [MARKET] });

    const debt = await readOwnerDebt(storage);
    expect({ opened: leftOf(cancelled), left: leftOf(debt), covered: coveredBy(debt) })
      .toEqual({ opened: [['CINEMA', 1900], ['MARKET', 2340]], left: [['CINEMA', 1900], ['MARKET', 0]], covered: [[['MARKET', 0]], [['MARKET', 2340]]] });
  });

  it('AC-26 with the named purchase no longer personal, uses the money for the oldest of the others', async () => {
    const storage = await withPersonal();
    await recordRepayment(storage, REPAID_ON, 2340, { lines: [MARKET] });

    await undoPersonal(storage, MARKET);

    const debt = await readOwnerDebt(storage);
    expect({ left: leftOf(debt), owed: debt.owedCents }).toEqual({ left: [['CINEMA', 0]], owed: -440 });
  });

  it('AC-26 with a bank repayment that names its purchase, repays that one only', async () => {
    const storage = await withPersonal();

    await recordRepaymentLine(storage, BACK, { lines: [MARKET] });

    expect(leftOf(await readOwnerDebt(storage))).toEqual([['CINEMA', 1900], ['MARKET', 0]]);
  });
});

describe('readOwnerDebt shop and date', () => {
  it('AC-26 with a purchase repaid, gives the shop and date of the line in both lists', async () => {
    const storage = await withPersonal([MARKET]);
    await recordRepayment(storage, REPAID_ON, 2340, { lines: [MARKET] });

    const { purchases, history } = await readOwnerDebt(storage);

    const line = { ...MARKET, date: '2026-11-24', shop: 'Olive Tree Market', amountCents: 2340 };
    expect({ purchases, covered: history.map(({ covered }) => covered) }).toEqual({ purchases: [{ ...line, leftCents: 0 }], covered: [[{ ...line, coveredCents: 2340 }]] });
  });
});

describe('recordRepayment with an id', () => {
  it('AC-26 with the same id sent twice at once and once later, records it once and returns it each time', async () => {
    const storage = await withPersonal();
    const send = (): ReturnType<typeof recordRepayment> => recordRepayment(storage, REPAID_ON, 2340, { id: 'press-1', lines: [MARKET] });

    const sent = [...(await Promise.all([send(), send()])), await send()];

    const { repayments, owedCents } = await readOwnerDebt(storage);
    expect({ ids: sent.map(({ id }) => id), stored: repayments.map(({ id }) => id), owedCents }).toEqual({ ids: ['press-1', 'press-1', 'press-1'], stored: ['press-1'], owedCents: 1900 });
  });

  it('AC-26 with a bank repayment sent twice under one id, records it once', async () => {
    const storage = await withPersonal();
    await recordRepaymentLine(storage, BACK, { id: 'press-1' });

    const { id } = await recordRepaymentLine(storage, BACK, { id: 'press-1' });

    expect({ id, count: (await readOwnerDebt(storage)).repayments.length }).toEqual({ id: 'press-1', count: 1 });
  });

  it.each([['another amount', 1000, 'press-1', 'id: press-1 is another repayment'], ['a blank id', 2340, ' ', 'id: is required']])('AC-26 with %s, refuses', async (_case, amountCents, id, message) => {
    const storage = await withPersonal();
    await recordRepayment(storage, REPAID_ON, 2340, { id: 'press-1' });

    const refused = recordRepayment(storage, REPAID_ON, amountCents, { id });

    await expect(refused).rejects.toThrow(message);
  });

  it('AC-26 with an id whose repayment was cancelled, refuses and records nothing', async () => {
    const storage = await withPersonal();
    await recordRepayment(storage, REPAID_ON, 2340, { id: 'press-1' });
    await cancelRepayment(storage, 'press-1', '2026-12-17');
    const before = await filesOf(storage);

    const refused = recordRepayment(storage, REPAID_ON, 2340, { id: 'press-1' });

    await expect(refused).rejects.toThrow('id: press-1 was cancelled');
    expect(await filesOf(storage)).toEqual(before);
  });

  it('AC-26 with the next number already taken by an id of the caller, gives a repayment with no id another one', async () => {
    const storage = await withPersonal();
    await recordRepayment(storage, REPAID_ON, 100, { id: '2' });

    const { id } = await recordRepayment(storage, REPAID_ON, 100);

    expect(id).toBe('3');
  });
});
