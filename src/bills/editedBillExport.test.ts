import { describe, expect, it } from 'vitest';

import { exportCostsZip } from '../expenses/expenseExport';
import { createMemoryStorage } from '../memoryStorage';
import type { InvoiceStorage } from '../storage';
import { billInput, PDF_BYTES, readZipNames } from '../testing/billFixtures';
import { openPack } from '../testing/openPack';
import { addOldBill, OLD_BILL_DIR, yearStorage } from '../testing/yearPackFixtures';
import { exportBillsZip, exportBillZip } from './billExport';
import { addBill } from './billFolder';
import { updateBill } from './editBill';

const FROM = '2026-11-01';
const TO = '2026-11-30';
const FILED_DIR = 'bills/2025/example-26300';

async function correctedBill(): Promise<InvoiceStorage> {
  const storage = createMemoryStorage();
  await addBill(storage, PDF_BYTES, billInput({ number: '26300', issueDate: '2025-11-10' }));
  await updateBill(storage, FILED_DIR, billInput({ number: '26301', issueDate: '2026-11-10' }));
  return storage;
}

describe('exportBillZip', () => {
  it('with the number corrected, names the zip and its folder after the new number', async () => {
    const storage = await correctedBill();

    const { fileName, bytes } = await exportBillZip(storage, FILED_DIR);

    expect({ fileName, names: readZipNames(bytes) }).toEqual({ fileName: 'bill-example-26301.zip', names: ['example-26301/bill.pdf', 'example-26301/bill.json'] });
  });
});

describe('exportBillsZip', () => {
  it('with the year and number corrected, files the bill under the new ones', async () => {
    const storage = await correctedBill();

    const { bytes } = await exportBillsZip(storage, FROM, TO);

    expect(readZipNames(bytes)).toEqual([`bills-${FROM}-to-${TO}.csv`, '2026/example-26301/bill.pdf', '2026/example-26301/bill.json']);
  });

  it('with two numbers that make one folder name, gives each bill its own folder', async () => {
    const storage = createMemoryStorage();
    await addBill(storage, PDF_BYTES, billInput({ number: 'A/1' }));
    await addBill(storage, PDF_BYTES, billInput({ number: 'a-1' }));

    const { bytes } = await exportBillsZip(storage, FROM, TO);

    expect(readZipNames(bytes).filter((name) => name.endsWith('.pdf'))).toEqual(['2026/example-A-1/bill.pdf', '2026/example-a-1-2/bill.pdf']);
  });
});

describe('exportCostsZip', () => {
  it('with the year and number corrected, files the bill under the new ones', async () => {
    const storage = await correctedBill();

    const { bytes } = await exportCostsZip(storage, FROM, TO);

    expect(readZipNames(bytes).filter((name) => name.endsWith('.pdf'))).toEqual(['bills/2026/example-26301/bill.pdf']);
  });
});

describe('exportYearPack', () => {
  it('with a bill of another year corrected into the year, files it in its month under its new number', async () => {
    const storage = await yearStorage();
    await addOldBill(storage);
    await updateBill(storage, OLD_BILL_DIR, billInput({ number: '78', issueDate: '2026-11-03' }));

    const { names } = await openPack(storage);

    expect(new Set(names.filter((name) => name.endsWith('/bill.pdf')))).toEqual(new Set(['2026-11/purchases/example-77/bill.pdf', '2026-11/purchases/example-78/bill.pdf']));
  });
});
