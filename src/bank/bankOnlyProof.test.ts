import { describe, expect, it } from 'vitest';

import { auditSummary } from '../audit/auditSummary';
import { readCategories } from '../expenses/categories';
import type { InvoiceStorage } from '../storage';
import { AFTER_YEAR, FEE_LINE, GAP_LINE, INCOME_LINE, MAIN_ACCOUNT, packLine, saveLines, yearStorage } from '../testing/yearPackFixtures';
import { yearPackPreview } from '../yearPack/yearPack';
import { fileBankOnly } from './bankOnly';
import { readLedger } from './ledgerStore';
import { LineKind } from './LineKind';
import { proofMissing } from './proof';
import { bankProofPack } from './proofPack';

const CATEGORY = 'meals-and-entertainment';
const NEW_YEAR_LINE = packLine({ date: '2027-01-04', kind: LineKind.Expense, amountCents: -1200 }, { key: 'new-year', description: 'Card 1234 30/12/2026 SAMPLE SHOP' });

async function filedGapLine(): Promise<InvoiceStorage> {
  const storage = await yearStorage();
  await fileBankOnly(storage, [{ account: MAIN_ACCOUNT, key: GAP_LINE.key }], CATEGORY);
  return storage;
}

async function filedLine(storage: InvoiceStorage): Promise<Awaited<ReturnType<typeof readLedger>>[number] | undefined> {
  return (await readLedger(storage, MAIN_ACCOUNT)).find(({ key }) => key === GAP_LINE.key);
}

describe('proofMissing with a bank line only', () => {
  it('AC-43 with a line filed with no receipt, counts it as proven', async () => {
    const storage = await filedGapLine();
    const line = await filedLine(storage);

    const missing = line === undefined || proofMissing(line);

    expect(missing).toBe(false);
  });
});

describe('auditSummary with a bank line only', () => {
  it('AC-43 with a line filed with no receipt, counts its month as all proven', async () => {
    const storage = await filedGapLine();

    const october = auditSummary(await readLedger(storage, MAIN_ACCOUNT), 2026).months.find(({ month }) => month === '2026-10');

    expect({ needed: october?.proof.neededCount, proven: october?.proof.provenCount }).toEqual({ needed: 1, proven: 1 });
  });
});

describe('bankProofPack with a bank line only', () => {
  it('AC-43 with a line filed with no receipt, counts nothing missing', async () => {
    const storage = await filedGapLine();

    const pack = bankProofPack(await readLedger(storage, MAIN_ACCOUNT), '2026-10', await readCategories(storage));

    expect(pack.missingCount).toBe(0);
  });
});

describe('yearPackPreview with a bank line only', () => {
  it('AC-43 with a line filed with no receipt, shows its month as all in', async () => {
    const storage = await filedGapLine();

    const october = (await yearPackPreview(storage, '2026', AFTER_YEAR)).months.find(({ month }) => month === '2026-10');

    expect({ needed: october?.proofNeededCount, proven: october?.provenCount }).toEqual({ needed: 1, proven: 1 });
  });

  it('AC-43 with a card purchase of December paid in January filed with no receipt, counts no gap in either year', async () => {
    const storage = await yearStorage();
    await saveLines(storage, MAIN_ACCOUNT, [INCOME_LINE, FEE_LINE, GAP_LINE, NEW_YEAR_LINE]);
    await fileBankOnly(storage, [{ account: MAIN_ACCOUNT, key: NEW_YEAR_LINE.key }], CATEGORY);

    const [ended, next] = await Promise.all([yearPackPreview(storage, '2026', AFTER_YEAR), yearPackPreview(storage, '2027', '2028-01-31')]);

    expect({ ended: ended.gaps.map(({ name }) => name), next: next.gaps.length, listed: next.bankOnly.length }).toEqual({ ended: [GAP_LINE.description], next: 0, listed: 1 });
  });
});
