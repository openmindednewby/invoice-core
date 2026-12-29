import { describe, expect, it } from 'vitest';

import { createMemoryStorage } from '../memoryStorage';
import { bocRows, bocXlsx, FIXTURE_LINES, TEST_ACCOUNT } from '../testing/bankFixtures';
import { parseBocRows } from './bocExport';
import { importStatement, lineKey, readLedger } from './importLedger';

const CAFE = { date: '2026-10-09', description: 'EXAMPLE CAFE LTD PURCHASE', type: 'Card Purchase - Local', debit: 7, credit: null, balance: 989.66, bankReference: 'BR0000000002' };
const SHOP = { ...CAFE, date: '2026-10-10', description: 'EXAMPLE SHOP LTD PURCHASE', debit: 3, balance: 986.66 };
const SPACED = { ...CAFE, description: 'EXAMPLE BUTCHER PURCHASE CY Card 4***0000 2026-10-08 7.00 EUR Auth 378036 Trace 398693' };
const UNSPACED = { ...SPACED, description: 'EXAMPLE BUTCHER PURCHASE CY Card 4***0000 2026-10-08 7.00 EUR Auth378036 Trace 398693' };
const OPTIONS = { fileName: 'TransactionHistory_x.xlsx', bytes: bocXlsx(), directors: [] };

describe('lineKey', () => {
  it('with a bank reference, is the account plus the reference', () => {
    const line = parseBocRows(bocRows([{ ...CAFE, bankReference: 'BR0000000005' }])).lines[0];

    const key = line === undefined ? '' : lineKey('000000000000', line);

    expect(key).toBe('000000000000:BR0000000005');
  });

  it('with no bank reference, is the account plus a hash of date, amount, description and balance', () => {
    const lines = parseBocRows(bocRows()).lines;
    const first = lines[4];
    const changed = first === undefined ? undefined : { ...first, balanceCents: 1 };

    const keys = [first, changed].map((line) => (line === undefined ? '' : lineKey(TEST_ACCOUNT, line)));

    expect({ shape: /^000000000000:h[0-9a-f]{8}$/.test(keys[0] ?? ''), differ: keys[0] !== keys[1] }).toEqual({ shape: true, differ: true });
  });
});

describe('importStatement', () => {
  it('with a first import, adds every line and keeps the original file', async () => {
    const storage = createMemoryStorage();

    const result = await importStatement(storage, parseBocRows(bocRows()), OPTIONS);

    expect({ added: result.added, already: result.alreadyImported, file: result.statementFile, kept: await storage.readBytes(result.statementFile) })
      .toEqual({ added: 5, already: 0, file: `bank/statements/${TEST_ACCOUNT}/2026-10-01_2026-10-31.xlsx`, kept: OPTIONS.bytes });
  });

  it('with the same statement twice, adds nothing the second time', async () => {
    const storage = createMemoryStorage();
    await importStatement(storage, parseBocRows(bocRows()), OPTIONS);

    const again = await importStatement(storage, parseBocRows(bocRows()), OPTIONS);

    expect({ added: again.added, already: again.alreadyImported, stored: (await readLedger(storage, TEST_ACCOUNT)).length })
      .toEqual({ added: 0, already: 5, stored: 5 });
  });

  it('with an overlapping period, merges the new lines and keeps the newest first', async () => {
    const storage = createMemoryStorage();
    await importStatement(storage, parseBocRows(bocRows(FIXTURE_LINES.slice(2))), OPTIONS);
    const newer = { date: '2026-11-03', description: 'Transfer 000333 from SAMPLE CLIENT LTD>nov', type: 'BOC Transfer', debit: null, credit: 10, balance: 1244.56, bankReference: 'BR0000000006' };

    const result = await importStatement(storage, parseBocRows(bocRows([newer, ...FIXTURE_LINES], '01/10/2026 - 05/11/2026')), OPTIONS);

    expect({ added: result.added, already: result.alreadyImported, dates: (await readLedger(storage, TEST_ACCOUNT)).map((line) => line.date) })
      .toEqual({ added: 3, already: 3, dates: ['2026-11-03', '2026-10-30', '2026-10-21', '2026-10-15', '2026-10-09', '2026-10-02'] });
  });

  it('with two lines of one bank reference in one statement, keeps both and stays idempotent', async () => {
    const storage = createMemoryStorage();
    const twin = { ...FIXTURE_LINES[0], bankReference: 'BR0000000002' } as (typeof FIXTURE_LINES)[number];
    const statement = parseBocRows(bocRows([twin, ...FIXTURE_LINES.slice(1)]));
    await importStatement(storage, statement, OPTIONS);

    const again = await importStatement(storage, statement, OPTIONS);

    expect({ stored: (await readLedger(storage, TEST_ACCOUNT)).length, added: again.added }).toEqual({ stored: 5, added: 0 });
  });

  it('with a fresh import, sorts each new line into a kind', async () => {
    const storage = createMemoryStorage();

    const result = await importStatement(storage, parseBocRows(bocRows()), OPTIONS);

    expect(result.lines.map((line) => line.kind)).toEqual(['bank-fee', 'to-review', 'expense', 'expense', 'to-review']);
  });

  it('with a repeated bank reference whose older line was imported first, adds only the newer line', async () => {
    const storage = createMemoryStorage();
    await importStatement(storage, parseBocRows(bocRows([CAFE])), OPTIONS);

    const result = await importStatement(storage, parseBocRows(bocRows([SHOP, CAFE])), OPTIONS);

    expect({ added: result.added, already: result.alreadyImported, stored: (await readLedger(storage, TEST_ACCOUNT)).map((line) => line.description) })
      .toEqual({ added: 1, already: 1, stored: ['EXAMPLE SHOP LTD PURCHASE', 'EXAMPLE CAFE LTD PURCHASE'] });
  });

  it('with a repeated bank reference whose newer line was imported first, adds only the older line', async () => {
    const storage = createMemoryStorage();
    await importStatement(storage, parseBocRows(bocRows([SHOP])), OPTIONS);

    const result = await importStatement(storage, parseBocRows(bocRows([SHOP, CAFE])), OPTIONS);

    expect({ added: result.added, stored: (await readLedger(storage, TEST_ACCOUNT)).map((line) => line.description) })
      .toEqual({ added: 1, stored: ['EXAMPLE SHOP LTD PURCHASE', 'EXAMPLE CAFE LTD PURCHASE'] });
  });

  it('with two identical lines imported, then three, adds only the third', async () => {
    const storage = createMemoryStorage();
    await importStatement(storage, parseBocRows(bocRows([CAFE, CAFE])), OPTIONS);

    const again = await importStatement(storage, parseBocRows(bocRows([CAFE, CAFE, CAFE])), OPTIONS);

    expect({ added: again.added, stored: (await readLedger(storage, TEST_ACCOUNT)).length }).toEqual({ added: 1, stored: 3 });
  });

  it.each([
    ['with the space first', SPACED, UNSPACED],
    ['without the space first', UNSPACED, SPACED],
  ])('with one payment whose text differs only in spaces between two files, %s, stores it once', async (_order, first, second) => {
    const storage = createMemoryStorage();
    await importStatement(storage, parseBocRows(bocRows([first])), OPTIONS);

    const again = await importStatement(storage, parseBocRows(bocRows([second])), OPTIONS);

    expect({ added: again.added, already: again.alreadyImported, stored: (await readLedger(storage, TEST_ACCOUNT)).map((line) => line.description) })
      .toEqual({ added: 0, already: 1, stored: [first.description] });
  });

  it('with one payment whose text differs only in spaces and that has no bank reference, stores it once', async () => {
    const storage = createMemoryStorage();
    await importStatement(storage, parseBocRows(bocRows([{ ...SPACED, bankReference: '' }])), OPTIONS);

    const again = await importStatement(storage, parseBocRows(bocRows([{ ...UNSPACED, bankReference: '' }])), OPTIONS);

    expect({ added: again.added, stored: (await readLedger(storage, TEST_ACCOUNT)).length }).toEqual({ added: 0, stored: 1 });
  });

  it('with the same text but another balance, keeps both payments', async () => {
    const storage = createMemoryStorage();
    await importStatement(storage, parseBocRows(bocRows([SPACED])), OPTIONS);

    const again = await importStatement(storage, parseBocRows(bocRows([{ ...UNSPACED, balance: 982.66 }])), OPTIONS);

    expect({ added: again.added, stored: (await readLedger(storage, TEST_ACCOUNT)).length }).toEqual({ added: 1, stored: 2 });
  });
});

describe('importStatement import date', () => {
  const FIRST = `bank/statements/${TEST_ACCOUNT}/2026-10-01_2026-10-31.xlsx`;
  const SECOND = `bank/statements/${TEST_ACCOUNT}/2026-10-01_2026-10-31-2.xlsx`;
  const IMPORTS = `bank/${TEST_ACCOUNT}/statements.json`;
  const OLDER = bocRows(FIXTURE_LINES.slice(1));
  const on = (day: string, bytes: Uint8Array): typeof OPTIONS & { now: () => Date } => ({ ...OPTIONS, bytes, now: () => new Date(`${day}T09:00:00Z`) });

  it('with the same file imported again, keeps the first import day and one original', async () => {
    const storage = createMemoryStorage();
    await importStatement(storage, parseBocRows(bocRows()), on('2026-11-02', OPTIONS.bytes));

    const again = await importStatement(storage, parseBocRows(bocRows()), on('2026-12-01', OPTIONS.bytes));

    expect({ file: again.statementFile, imports: JSON.parse(String(await storage.readText(IMPORTS))), second: await storage.readBytes(SECOND) })
      .toEqual({ file: FIRST, imports: [{ file: FIRST, importedOn: '2026-11-02' }], second: null });
  });

  it('with another file of the same period, keeps both originals with their own days and names the file each line came from', async () => {
    const storage = createMemoryStorage();
    const newer = new Uint8Array([1, 2, 3]);
    await importStatement(storage, parseBocRows(OLDER), on('2026-11-02', OPTIONS.bytes));

    await importStatement(storage, parseBocRows(bocRows()), on('2026-11-20', newer));

    expect({
      first: await storage.readBytes(FIRST), second: await storage.readBytes(SECOND), imports: JSON.parse(String(await storage.readText(IMPORTS))),
      lines: (await readLedger(storage, TEST_ACCOUNT)).map((line) => line.statementFile),
    }).toEqual({
      first: OPTIONS.bytes, second: newer, imports: [{ file: FIRST, importedOn: '2026-11-02' }, { file: SECOND, importedOn: '2026-11-20' }], lines: [SECOND, FIRST, FIRST, FIRST, FIRST],
    });
  });

  it('with a file that was imported before days were kept, gives it no day, as the real one is not known', async () => {
    const storage = createMemoryStorage();
    await importStatement(storage, parseBocRows(bocRows()), OPTIONS);
    await storage.remove(IMPORTS);

    await importStatement(storage, parseBocRows(bocRows()), on('2026-12-20', OPTIONS.bytes));

    expect(await storage.readText(IMPORTS)).toBeNull();
  });

  it('with a damaged list of import days, refuses by name and writes nothing', async () => {
    const storage = createMemoryStorage({ [IMPORTS]: '[{' });

    const importing = importStatement(storage, parseBocRows(bocRows()), OPTIONS);

    await expect(importing).rejects.toThrow(IMPORTS);
    expect({ ledger: await storage.readText(`bank/${TEST_ACCOUNT}/lines.json`), original: await storage.readBytes(FIRST) }).toEqual({ ledger: null, original: null });
  });
});
