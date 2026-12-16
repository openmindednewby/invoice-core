import type { ZipEntry } from '@dloizides/utils/zip';

import type { InvoiceStorage } from './storage';

export interface FileCopy {
  from: string;
  to: string;
}

export interface CopiedFiles {
  entries: ZipEntry[];
  missing: string[];
}

/** Reads stored files as zip entries and names each one that is absent or empty. */
export async function copyFiles(storage: InvoiceStorage, copies: readonly FileCopy[]): Promise<CopiedFiles> {
  const files = await Promise.all(copies.map(async (copy) => ({ ...copy, bytes: await storage.readBytes(copy.from) })));
  return {
    entries: files.flatMap(({ to, bytes }) => (bytes === null ? [] : [{ path: to, bytes }])),
    missing: files.filter(({ bytes }) => bytes === null || bytes.length === 0).map(({ from }) => from),
  };
}
