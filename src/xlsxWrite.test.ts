import { readXlsxRows } from '@dloizides/utils/xlsx';
import { readZipEntries } from '@dloizides/utils/zip';
import { describe, expect, it } from 'vitest';

import { createXlsx } from './xlsxWrite';

describe('createXlsx', () => {
  it('with Greek text, markup characters, amounts and blanks, reads back the same cells', async () => {
    const bytes = createXlsx('Summary 2026', [['Καφέ & <Co> "1"', -7.5, null, '=1+1'], [null, 1234.56]]);

    const rows = await readXlsxRows(bytes, 'Summary 2026');

    expect(rows).toEqual([['Καφέ & <Co> "1"', '-7.5', null, '=1+1'], [null, '1234.56']]);
  });

  it('with markup characters, escapes them in the sheet and its name', async () => {
    const bytes = createXlsx('A&B', [['<Co> & "1"']]);

    const files = await readZipEntries(bytes);

    const text = (path: string): string => new TextDecoder().decode(files.get(path));
    expect({ cell: text('xl/worksheets/sheet1.xml').includes('&lt;Co&gt; &amp; &quot;1&quot;'), name: text('xl/workbook.xml').includes('name="A&amp;B"') }).toEqual({ cell: true, name: true });
  });

  it('with any sheet, declares the default cell style that spreadsheet programs expect', async () => {
    const bytes = createXlsx('S', [['a']]);

    const styles = (await readZipEntries(bytes)).get('xl/styles.xml');

    expect(new TextDecoder().decode(styles)).toContain('<cellStyle name="Normal" xfId="0" builtinId="0"/>');
  });

  it('with a control character XML does not allow, leaves it out', async () => {
    const bytes = createXlsx('S', [['a\u0001b\tc']]);

    const rows = await readXlsxRows(bytes, 'S');

    expect(rows).toEqual([['ab\tc']]);
  });
});
