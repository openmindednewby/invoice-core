import { describe, expect, it } from 'vitest';

import type { LedgerLine } from '../bank/bankLine';
import { LineKind } from '../bank/LineKind';
import { readLedger } from '../bank/ledgerStore';
import { ProofKind } from '../bank/ProofKind';
import { PaidFrom } from '../expenses/PaidFrom';
import { listExpenses } from '../expenses/expenseFolder';
import type { InvoiceStorage } from '../storage';
import { bocRows, bocXlsx } from '../testing/bankFixtures';
import { cardLine, filesOf, incoming, NOW, storageWith } from '../testing/inboxFixtures';
import { MAIN_ACCOUNT, MAIN_AUTUMN } from '../testing/yearPackFixtures';
import { addInboxFiles, saveReceiptValues } from './inbox';
import { LinkedBy } from './LinkedBy';
import { matchReceipts } from './matching';
import type { IncomingFile } from './receipt';
import { listInbox } from './receiptStore';
import { ReceiptState } from './ReceiptState';
import { SuggestionReason } from './SuggestionReason';

interface Matched {
  storage: InvoiceStorage;
  linked: Array<string | undefined>;
  suggested: string[][];
}

async function matched(lines: LedgerLine[], files: IncomingFile[]): Promise<Matched> {
  const storage = await storageWith(lines);
  const { matching } = await addInboxFiles(storage, files, NOW);
  return { storage, linked: matching.linked.map(({ link }) => link?.key), suggested: matching.suggestions.map(({ lines: found }) => found.map(({ line, reason }) => `${line.key} ${reason}`)) };
}

describe('matchReceipts sure matches', () => {
  it('AC-14 with the same amount and exactly one line, files an expense with the original and links it by the app', async () => {
    const file = incoming('till.pdf', { supplier: null, vatCents: 112, supplierVat: '10000002X' });

    const { storage } = await matched([cardLine('L1', '2026-11-15')], [file]);

    const { expenses: [expense] } = await listExpenses(storage);
    const dir = expense?.dir ?? '';
    expect({ expense, file: await storage.readBytes(`${dir}/receipt/till.pdf`), proof: (await readLedger(storage, MAIN_ACCOUNT))[0]?.proof, receipt: (await listInbox(storage)).receipts[0] }).toMatchObject({
      expense: {
        date: '2026-11-14', supplier: 'SAMPLE SHOP LTD', supplierVat: '10000002X', category: 'meals-and-entertainment', netCents: 588, vatCents: 112, vatRate: null, vatReclaimable: false,
        totalCents: 700, currency: 'EUR', paidFrom: PaidFrom.CompanyCard, receiptFiles: ['till.pdf'],
      },
      file: file.bytes, proof: { kind: ProofKind.Expense, ref: dir, files: [`${dir}/receipt/till.pdf`] },
      receipt: { state: ReceiptState.Linked, link: { by: LinkedBy.App, account: MAIN_ACCOUNT, key: 'L1', record: { kind: ProofKind.Expense, ref: dir } } },
    });
  });

  it('AC-14 with a line that has no category, files the expense as other', async () => {
    const { storage } = await matched([cardLine('L1', '2026-11-15', -700, { category: null })], [incoming('a.pdf')]);

    const { expenses } = await listExpenses(storage);

    expect(expenses.map(({ category, supplier }) => [category, supplier])).toEqual([['other', 'Example Cafe']]);
  });

  it('AC-14 with lines 5 and 6 days away, links the one at 5 days', async () => {
    const { linked } = await matched([cardLine('FIVE', '2026-11-19'), cardLine('SIX', '2026-11-08')], [incoming('a.pdf')]);

    expect(linked).toEqual(['FIVE']);
  });

  it.each([['DD/MM/YY', '14/11/26'], ['YYYY-MM-DD', '2026-11-14']])('AC-14 with the purchase date in the card text as %s, uses it and not the later bank date', async (_format, written) => {
    const line = cardLine('L1', '2026-11-30', -700, { description: `SAMPLE SHOP LTD PURCHASE CY Card 4***0000 ${written} 7.00 EUR Auth 000001 Trace 000002` });

    const { linked } = await matched([line], [incoming('a.pdf')]);

    expect(linked).toEqual(['L1']);
  });

  it('AC-14 with a near bank date and a purchase date in the card text 10 days off, links nothing', async () => {
    const line = cardLine('L1', '2026-11-15', -700, { description: 'SAMPLE SHOP LTD PURCHASE CY Card 4***0000 04/11/26 7.00 EUR Auth 000001 Trace 000002' });

    const { linked, suggested } = await matched([line], [incoming('a.pdf')]);

    expect({ linked, suggested }).toEqual({ linked: [], suggested: [[`L1 ${SuggestionReason.DateFar}`]] });
  });

  it('AC-14 with a currency other than EUR, links it only when the statement says the account has it', async () => {
    const receipt = incoming('a.pdf', { currency: 'USD' });
    const dollar = await storageWith([cardLine('L1', '2026-11-15')]);
    await dollar.writeNew(MAIN_AUTUMN, bocXlsx(bocRows().map((row) => (row[0] === 'Account currency' ? ['Account currency', null, 'USD'] : row))));
    const unknown = await matched([cardLine('L1', '2026-11-15')], [receipt]);

    const { matching } = await addInboxFiles(dollar, [receipt], NOW);

    expect({ unknown: unknown.linked, suggested: unknown.suggested, dollar: matching.linked.map(({ link }) => link?.key) })
      .toEqual({ unknown: [], suggested: [[`L1 ${SuggestionReason.CurrencyUnsure}`]], dollar: ['L1'] });
  });

  it('AC-14 with the date filled in later by the owner, links on the next run', async () => {
    const { storage } = await matched([cardLine('L1', '2026-11-15')], [incoming('a.pdf', { date: null })]);
    const receipt = (await listInbox(storage)).receipts[0];
    await saveReceiptValues(storage, receipt?.id ?? '', incoming('a.pdf').values);

    const { linked } = await matchReceipts(storage);

    expect(linked.map(({ link }) => link?.key)).toEqual(['L1']);
  });
});

describe('matchReceipts suggestions', () => {
  it('AC-15 with two lines that fit, links nothing and suggests the one that names the shop first', async () => {
    const lines = [cardLine('L1', '2026-11-14'), cardLine('L2', '2026-11-16', -700, { description: 'EXAMPLE CAFE LTD PURCHASE L2' })];

    const { storage, linked, suggested } = await matched(lines, [incoming('a.pdf')]);

    expect({ linked, suggested, expenses: (await listExpenses(storage)).expenses })
      .toEqual({ linked: [], suggested: [[`L2 ${SuggestionReason.SeveralLines}`, `L1 ${SuggestionReason.SeveralLines}`]], expenses: [] });
  });

  it('AC-15 with two receipts added together that fit one line, links neither', async () => {
    const { linked, suggested } = await matched([cardLine('L1', '2026-11-15')], [incoming('a.pdf'), incoming('b.pdf')]);

    expect({ linked, suggested }).toEqual({ linked: [], suggested: [[`L1 ${SuggestionReason.SeveralReceipts}`], [`L1 ${SuggestionReason.SeveralReceipts}`]] });
  });

  it.each([
    ['no date', { date: null }, SuggestionReason.DateNotRead], ['no amount', { amountCents: null }, SuggestionReason.AmountNotRead],
    ['no currency', { currency: null }, SuggestionReason.CurrencyUnsure],
  ])('AC-15 with %s read, links nothing and says why', async (_case, values, reason) => {
    const { linked, suggested } = await matched([cardLine('L1', '2026-11-15')], [incoming('a.pdf', values)]);

    expect({ linked, suggested }).toEqual({ linked: [], suggested: [[`L1 ${reason}`]] });
  });

  it('AC-15 with an amount one cent off at the same shop, links nothing and suggests the line', async () => {
    const line = cardLine('L1', '2026-11-15', -701, { description: 'EXAMPLE CAFE LTD PURCHASE L1' });

    const { linked, suggested } = await matched([line], [incoming('a.pdf')]);

    expect({ linked, suggested }).toEqual({ linked: [], suggested: [[`L1 ${SuggestionReason.AmountDiffers}`]] });
  });

  it.each([
    ['money in', cardLine('L1', '2026-11-15', 700, { kind: LineKind.Income })], ['a personal line', cardLine('L1', '2026-11-15', -700, { kind: LineKind.OwnerPersonal })],
    ['a line linked by hand', cardLine('L1', '2026-11-15', -700, { proof: { kind: ProofKind.Bill, ref: 'bills/2026/a', files: [] } })],
  ])('AC-16 with %s of the same amount, leaves it and links the open line', async (_case, line) => {
    const { linked, suggested } = await matched([line, cardLine('OPEN', '2026-11-16')], [incoming('a.pdf')]);

    expect({ linked, suggested }).toEqual({ linked: ['OPEN'], suggested: [] });
  });

  it('with a folder written by 0.24.0, changes no file', async () => {
    const storage = await storageWith([cardLine('L1', '2026-11-15')]);
    const before = await filesOf(storage);

    const result = await matchReceipts(storage);

    expect({ result, files: await filesOf(storage) }).toEqual({ result: { linked: [], suggestions: [], problems: [] }, files: before });
  });

  it('with a damaged ledger of another account, links nothing and names the file', async () => {
    const storage = await storageWith([cardLine('L1', '2026-11-15')]);
    await storage.writeNew('bank/000000000002/lines.json', '{');

    const { matching } = await addInboxFiles(storage, [incoming('a.pdf')], NOW);

    expect({ linked: matching.linked, problems: matching.problems })
      .toEqual({ linked: [], problems: [{ receiptId: null, errors: [{ path: 'file', message: 'invalid JSON: bank/000000000002/lines.json' }] }] });
  });
});
