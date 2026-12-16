import { readXlsxRows } from '@dloizides/utils/xlsx';
import type { CellValue } from '@dloizides/utils/xlsx';
import { readZipEntries } from '@dloizides/utils/zip';

import type { InvoiceStorage } from '../storage';
import { exportYearPack } from '../yearPack/yearPack';

export type SummaryRow = Record<string, CellValue>;

export interface OpenedPack {
  names: string[];
  text: (path: string) => string;
  rows: SummaryRow[];
  gapCount: number;
  missingFiles: string[];
}

/** Exports a year pack and opens it: zip names, file text and the summary rows by column name. */
export async function openPack(storage: InvoiceStorage, year = '2026'): Promise<OpenedPack> {
  const pack = await exportYearPack(storage, year);
  const files = await readZipEntries(pack.bytes);
  const summary = files.get(`summary-${year}.xlsx`);
  const [header = [], ...body] = summary === undefined ? [] : await readXlsxRows(summary, null);
  return {
    names: [...files.keys()], text: (path) => new TextDecoder().decode(files.get(path)), gapCount: pack.gapCount, missingFiles: pack.missingFiles,
    rows: body.map((cells) => Object.fromEntries(header.map((name, index) => [String(name), cells[index] ?? null]))),
  };
}

/** The sorted names under one folder of the zip. */
export function inFolder(names: string[], folder: string): string[] {
  return names.filter((name) => name.startsWith(`${folder}/`)).map((name) => name.slice(folder.length + 1)).sort((a, b) => a.localeCompare(b));
}
