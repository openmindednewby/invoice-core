import { describe, expect, it } from 'vitest';

import type { InvoiceStorage } from '../storage';
import { cardLine, storageWith } from '../testing/inboxFixtures';
import { MAIN_ACCOUNT } from '../testing/yearPackFixtures';
import type { LedgerLine } from './bankLine';
import { LineKind } from './LineKind';
import type { OwnerDebt } from './ownerDebt';
import { setLineKind } from './classify';
import { cancelRepayment, markPersonal, readOwnerDebt, recordRepayment, undoPersonal } from './personal';

const REPAID_ON = '2026-12-16';
const SEQUENCES = 40;
const STEPS = 25;
const SHOPS = ['Olive Tree Market', 'Harbour Cafe', 'Sample Cinema'];

function personal(key: string, date: string, amountCents: number, shop: string): LedgerLine {
  return cardLine(key, date, amountCents, { kind: LineKind.OwnerPersonal, category: null, description: `${shop} PURCHASE ${key}` });
}

const CINEMA = personal('CINEMA', '2026-11-01', -1900, 'Sample Cinema');
const MARKET = personal('MARKET', '2026-11-10', -2340, 'Olive Tree Market');

function refund(amountCents: number, shop = 'OLIVE TREE MARKET'): LedgerLine {
  return personal('REFUND', '2026-11-20', amountCents, shop);
}

function leftOf({ purchases }: OwnerDebt): Array<[string, number]> {
  return purchases.map(({ key, leftCents }) => [key, leftCents]);
}

describe('readOwnerDebt with a refund classed as personal', () => {
  it.each([
    ['of the newer shop, lowers the purchase there first', refund(1000), [['CINEMA', 1900], ['MARKET', 1340]], 3240],
    ['larger than the purchase of its shop, lowers the oldest others with the rest', refund(3000), [['CINEMA', 1240], ['MARKET', 0]], 1240],
    ['of a shop with no purchase, lowers the oldest', refund(500, 'Other Shop'), [['CINEMA', 1400], ['MARKET', 2340]], 3740],
    ['larger than every purchase, leaves nothing and owes the rest to the owner', refund(5000), [['CINEMA', 0], ['MARKET', 0]], -760],
  ])('AC-26 %s', async (_case, line, left, owed) => {
    const storage = await storageWith([CINEMA, MARKET, line]);

    const debt = await readOwnerDebt(storage);

    expect({ left: leftOf(debt), owed: debt.owedCents }).toEqual({ left, owed });
  });

  it('AC-26 with a repayment that names no line, counts the refund before the repayment', async () => {
    const storage = await storageWith([CINEMA, MARKET, refund(1000)]);

    await recordRepayment(storage, REPAID_ON, 2000);

    const { purchases, history } = await readOwnerDebt(storage);
    expect({ left: purchases.map(({ leftCents }) => leftCents), covered: history[0]?.covered.map(({ key, coveredCents }) => [key, coveredCents]) })
      .toEqual({ left: [0, 1240], covered: [['CINEMA', 1900], ['MARKET', 100]] });
  });

  it('AC-26 with the refund named in a repayment, refuses', async () => {
    const storage = await storageWith([MARKET, refund(1000)]);

    const refused = recordRepayment(storage, REPAID_ON, 1000, { lines: [{ account: MAIN_ACCOUNT, key: 'REFUND' }] });

    await expect(refused).rejects.toThrow('lines: REFUND is not a personal purchase');
  });
});

function randomFrom(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state * 48271) % 2147483647;
    return state % below;
  };
}

function wrongIn(debt: OwnerDebt): string[] {
  const { purchases, owedCents, history, repaidCents } = debt;
  const left = purchases.reduce((total, { leftCents }) => total + leftCents, 0);
  const covered = history.flatMap((repayment) => repayment.covered).reduce((total, { coveredCents }) => total + coveredCents, 0);
  return [
    ...(left === Math.max(0, owedCents) ? [] : [`left ${left}, owed ${owedCents}`]),
    ...(purchases.every(({ leftCents, amountCents }) => leftCents >= 0 && leftCents <= amountCents) ? [] : ['a purchase is below zero or above its amount']),
    ...(covered <= repaidCents ? [] : [`covered ${covered}, repaid ${repaidCents}`]),
  ];
}

async function randomStep(storage: InvoiceStorage, random: (below: number) => number, lines: LedgerLine[]): Promise<void> {
  const { key, account } = lines[random(lines.length)] ?? CINEMA;
  const { purchases, repayments } = await readOwnerDebt(storage);
  const open = purchases.filter(({ leftCents }) => leftCents > 0).filter(() => random(2) === 0);
  const steps: Array<() => Promise<unknown>> = [
    () => setLineKind(storage, { account, key }, LineKind.OwnerPersonal, null),
    () => setLineKind(storage, { account, key }, LineKind.OwnTransfer, null),
    () => markPersonal(storage, { account, key }).catch(() => undefined),
    () => undoPersonal(storage, { account, key }).catch(() => undefined),
    () => recordRepayment(storage, `2026-12-${10 + random(20)}`, 1 + random(4000)),
    () => (open.length === 0 ? Promise.resolve() : recordRepayment(storage, REPAID_ON, open.reduce((total, { leftCents }) => total + leftCents, 0), { lines: open })),
    () => cancelRepayment(storage, repayments[random(Math.max(1, repayments.length))]?.id ?? '', '2026-12-31').catch(() => undefined),
  ];
  await steps[random(steps.length)]?.();
}

describe('readOwnerDebt after any sequence of marks, refunds, repayments and cancellations', () => {
  it('AC-26 with 40 random sequences of 25 steps, what is left always adds up to what is owed', async () => {
    const wrong: string[] = [];
    for (let seed = 1; seed <= SEQUENCES; seed += 1) {
      const random = randomFrom(seed * 7919);
      const lines = Array.from({ length: 8 }, (_, index) =>
        cardLine(`K${index}`, `2026-11-${10 + random(18)}`, (random(4) === 0 ? 1 : -1) * (100 + random(3000)), { description: `${SHOPS[random(SHOPS.length)] ?? ''} PURCHASE ${index}` }));
      const storage = await storageWith(lines);
      for (let step = 1; step <= STEPS; step += 1) {
        await randomStep(storage, random, lines);
        wrong.push(...wrongIn(await readOwnerDebt(storage)).map((problem) => `seed ${seed} step ${step}: ${problem}`));
      }
    }

    expect(wrong.slice(0, 5)).toEqual([]);
  });
});
