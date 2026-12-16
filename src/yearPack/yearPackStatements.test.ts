import { describe, expect, it } from 'vitest';

import { parseBocRows } from '../bank/bocExport';
import { importStatement } from '../bank/importLedger';
import { createMemoryStorage } from '../memoryStorage';
import { bocRows, bocXlsx, TEST_ACCOUNT } from '../testing/bankFixtures';
import { inFolder, openPack } from '../testing/openPack';
import { AFTER_YEAR, MAIN_ACCOUNT, MAIN_AUTUMN, MAIN_DECEMBER, saveImports, textBytes, yearStorage } from '../testing/yearPackFixtures';
import { yearPackPreview } from './yearPack';

const YEAR_PERIOD = '01/10/2026 - 31/12/2026';

function importedAt(iso: string): { fileName: string; bytes: Uint8Array; directors: string[]; now: () => Date } {
  return { fileName: 'export.xlsx', bytes: bocXlsx(), directors: [], now: () => new Date(iso) };
}

describe('statement import date', () => {
  it('AC-09 with an export to 31 December imported in November, after the year covers nothing past the import day', async () => {
    const storage = createMemoryStorage();
    await importStatement(storage, parseBocRows(bocRows(undefined, YEAR_PERIOD)), importedAt('2026-11-25T10:00:00Z'));

    const { coverage } = await yearPackPreview(storage, '2026', AFTER_YEAR);

    expect(coverage).toEqual([{ account: TEST_ACCOUNT, ranges: [{ from: '2026-10-01', to: '2026-11-25' }], uncovered: [{ from: '2026-11-26', to: '2026-12-31' }], lastLineDate: '2026-10-30' }]);
  });

  it('AC-09 with the same period imported again later, covers up to the later import day', async () => {
    const storage = createMemoryStorage();
    const statement = parseBocRows(bocRows(undefined, YEAR_PERIOD));
    await importStatement(storage, statement, importedAt('2026-11-25T10:00:00Z'));
    await importStatement(storage, statement, importedAt('2026-12-20T10:00:00Z'));

    const { coverage } = await yearPackPreview(storage, '2026', AFTER_YEAR);

    expect(coverage[0]?.ranges).toEqual([{ from: '2026-10-01', to: '2026-12-20' }]);
  });

  it('AC-09 with a folder written before import dates were kept, opens it and covers each statement up to its last bank line', async () => {
    const storage = await yearStorage();
    await storage.remove(`bank/${MAIN_ACCOUNT}/statements.json`);

    const { coverage } = await yearPackPreview(storage, '2026', AFTER_YEAR);

    expect(coverage[0]?.ranges).toEqual([{ from: '2026-10-01', to: '2026-10-30' }, { from: '2026-12-01', to: '2026-12-03' }]);
  });
});

describe('exportYearPack quiet months', () => {
  it('AC-03 with a statement of a month that has no lines and no documents, still puts it in the zip in that month', async () => {
    const storage = await yearStorage();
    await storage.writeNew(`bank/statements/${MAIN_ACCOUNT}/2026-08-01_2026-08-31.xlsx`, textBytes('xlsx quiet'));

    const { names } = await openPack(storage);

    expect(inFolder(names, '2026-08')).toEqual([`bank/${MAIN_ACCOUNT}/2026-08-01_2026-08-31.xlsx`]);
  });

  it('AC-03 with a quiet statement over new year, puts only the months of this year in the zip', async () => {
    const storage = await yearStorage();
    await storage.writeNew(`bank/statements/${MAIN_ACCOUNT}/2025-12-15_2026-02-10.xlsx`, textBytes('xlsx quiet'));

    const { names } = await openPack(storage);

    expect(names.filter((name) => name.endsWith('2025-12-15_2026-02-10.xlsx')).map((name) => name.split('/')[0])).toEqual(['2026-01', '2026-02']);
  });

  it('AC-09 with a corrupt list of import dates, stops with an error that names the file', async () => {
    const storage = await yearStorage();
    await saveImports(storage, MAIN_ACCOUNT, [MAIN_AUTUMN, MAIN_DECEMBER]);
    await storage.replace(`bank/${MAIN_ACCOUNT}/statements.json`, '[{');

    const previewing = yearPackPreview(storage, '2026', AFTER_YEAR);

    await expect(previewing).rejects.toThrow(`invalid JSON: bank/${MAIN_ACCOUNT}/statements.json`);
  });
});
