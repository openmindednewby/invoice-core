import { describe, expect, it } from 'vitest';

import type { InvoiceStorage } from '../storage';
import { cardLine, filesOf, storageWith } from '../testing/inboxFixtures';
import { MAIN_ACCOUNT } from '../testing/yearPackFixtures';
import { ClassSource } from './ClassSource';
import { LineKind } from './LineKind';
import { readLedger } from './ledgerStore';
import { readPayeeRules } from './payeeRules';
import { markPersonal, readOwnerDebt, recordRepayment, recordRepaymentLine, undoPersonal } from './personal';
import { linkProof, missingProof } from './proof';
import { ProofKind } from './ProofKind';

const SHOP = { account: MAIN_ACCOUNT, key: 'SHOP' };
const LUNCH = { account: MAIN_ACCOUNT, key: 'LUNCH' };
const BACK = { account: MAIN_ACCOUNT, key: 'BACK' };

function ledger(): Promise<InvoiceStorage> {
  return storageWith([
    cardLine('BACK', '2026-11-28', 1500, { kind: LineKind.OwnerMoneyIn, category: null }),
    cardLine('LUNCH', '2026-11-20', -700, { why: { source: ClassSource.Word, match: 'CAFE' }, needsReview: true }),
    cardLine('SHOP', '2026-11-10', -4000),
  ]);
}

describe('markPersonal', () => {
  it('AC-25 with a card line, takes it off the missing list and adds it to what the owner owes', async () => {
    const storage = await ledger();

    const marked = await markPersonal(storage, SHOP);

    const debt = await readOwnerDebt(storage);
    expect({ kind: marked.kind, category: marked.category, missing: missingProof(await readLedger(storage, MAIN_ACCOUNT), '2026-11').map(({ key }) => key), owed: debt.owedCents, lines: debt.lines.map(({ key }) => key) })
      .toEqual({ kind: LineKind.OwnerPersonal, category: null, missing: ['LUNCH'], owed: 4000, lines: ['SHOP'] });
  });

  it('AC-25 with one purchase marked, makes no rule for later purchases at that shop', async () => {
    const storage = await ledger();

    const marked = await markPersonal(storage, SHOP);

    expect({ kind: marked.kind, rules: await readPayeeRules(storage) }).toEqual({ kind: LineKind.OwnerPersonal, rules: [] });
  });

  it('AC-25 with a line that has a document, refuses', async () => {
    const storage = await ledger();
    await linkProof(storage, SHOP, ProofKind.Invoice, '2026-001');

    const refused = markPersonal(storage, SHOP);

    await expect(refused).rejects.toThrow('line: has a document; remove that link first');
  });

  it('AC-25 with money in, refuses', async () => {
    const storage = await ledger();

    const refused = markPersonal(storage, BACK);

    await expect(refused).rejects.toThrow('line: is not a purchase');
  });
});

describe('undoPersonal', () => {
  it('AC-25 with a line marked twice, gives back its earlier kind, category and reason', async () => {
    const storage = await ledger();
    const [, before] = await readLedger(storage, MAIN_ACCOUNT);
    await markPersonal(storage, LUNCH);
    await markPersonal(storage, LUNCH);

    const undone = await undoPersonal(storage, LUNCH);

    expect({ undone, owed: (await readOwnerDebt(storage)).owedCents }).toEqual({ undone: before, owed: 0 });
  });

  it('AC-25 with a line made personal in the kind list, refuses because the earlier kind is not known', async () => {
    const storage = await storageWith([cardLine('SHOP', '2026-11-10', -4000, { kind: LineKind.OwnerPersonal })]);

    const refused = undoPersonal(storage, SHOP);

    await expect(refused).rejects.toThrow('line: the earlier kind is not known');
  });

  it('AC-25 with a line that is not personal, refuses', async () => {
    const storage = await ledger();

    const refused = undoPersonal(storage, SHOP);

    await expect(refused).rejects.toThrow('line: is not personal');
  });
});

describe('recordRepayment', () => {
  it('AC-26 with a repayment by hand and one seen in the bank, lowers the total and keeps the lines and both repayments', async () => {
    const storage = await ledger();
    await markPersonal(storage, SHOP);
    await recordRepayment(storage, '2026-11-25', 1000);

    await recordRepaymentLine(storage, BACK);

    const { personalCents, repaidCents, owedCents, lines, repayments } = await readOwnerDebt(storage);
    expect({ personalCents, repaidCents, owedCents, lines: lines.length, repayments }).toEqual({
      personalCents: 4000, repaidCents: 2500, owedCents: 1500, lines: 1,
      repayments: [{ date: '2026-11-25', amountCents: 1000, line: null }, { date: '2026-11-28', amountCents: 1500, line: BACK }],
    });
  });

  it.each([['2026-02-30', 100, 'date: must be a real date'], ['2026-11-25', 0, 'amountCents: must be whole cents, more than zero'], ['2026-11-25', 10.5, 'amountCents: must be whole cents, more than zero']])(
    'AC-26 with date %s and %s cents, refuses and records nothing', async (date, amountCents, message) => {
      const storage = await ledger();
      const before = await filesOf(storage);

      const refused = recordRepayment(storage, date, amountCents);

      await expect(refused).rejects.toThrow(message);
      expect(await filesOf(storage)).toEqual(before);
    });

  it('AC-26 with a bank line already counted, refuses', async () => {
    const storage = await ledger();
    await recordRepaymentLine(storage, BACK);

    const refused = recordRepaymentLine(storage, BACK);

    await expect(refused).rejects.toThrow('line: is already a repayment');
  });

  it('AC-26 with a bank line going out, refuses', async () => {
    const storage = await ledger();

    const refused = recordRepaymentLine(storage, LUNCH);

    await expect(refused).rejects.toThrow('line: is not money in');
  });
});
