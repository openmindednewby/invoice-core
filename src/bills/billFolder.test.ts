import { describe, expect, it } from 'vitest';

import { createMemoryStorage } from '../memoryStorage';
import { billInput as input, FILED_BILL_JSON, PDF_BYTES } from '../testing/billFixtures';
import { BillStatus } from './BillStatus';
import { addBill, billDir, listBills, readBill } from './billFolder';
import { vatSplitMissing } from './billFile';

const FILED_DIR = 'bills/2026/example-26223';

describe('listBills', () => {
  it('with a bill filed by hand, reads it without re-entry', async () => {
    const storage = createMemoryStorage({ [`${FILED_DIR}/bill.json`]: FILED_BILL_JSON, [`${FILED_DIR}/bill.pdf`]: PDF_BYTES });

    const { bills } = await listBills(storage);

    expect(bills).toEqual([expect.objectContaining({
      dir: FILED_DIR, number: '26223', issueDate: '2026-11-02', dueDate: null, totalCents: 84400, netCents: 20000, vatCents: 3800,
      notSubjectToVatCents: 60600, status: BillStatus.Unpaid, proofFiles: [],
    })]);
  });

  it('with a malformed bill.json, lists it as broken and keeps the others', async () => {
    const storage = createMemoryStorage({ [`${FILED_DIR}/bill.json`]: FILED_BILL_JSON, 'bills/2026/bad-1/bill.json': '{ nope' });

    const result = await listBills(storage);

    expect({ count: result.bills.length, broken: result.broken }).toEqual({ count: 1, broken: ['bills/2026/bad-1'] });
  });

  it('with no bills folder, returns an empty list', async () => {
    const storage = createMemoryStorage();

    const result = await listBills(storage);

    expect(result).toEqual({ bills: [], broken: [] });
  });
});

describe('addBill', () => {
  it('with a confirmed input, copies the PDF and writes bill.json in the layout', async () => {
    const storage = createMemoryStorage();

    const bill = await addBill(storage, PDF_BYTES, input());

    expect({ dir: bill.dir, pdf: await storage.readBytes(`${bill.dir}/bill.pdf`), read: await readBill(storage, bill.dir) })
      .toEqual({ dir: 'bills/2026/example-26300', pdf: PDF_BYTES, read: bill });
  });

  it('with parts that do not add up to the total, refuses', async () => {
    const storage = createMemoryStorage();

    const adding = addBill(storage, PDF_BYTES, input({ totalCents: 12000 }));

    await expect(adding).rejects.toMatchObject({ errors: [expect.objectContaining({ path: 'total' })] });
  });

  it('with only the total entered, saves the bill flagged VAT split missing', async () => {
    const storage = createMemoryStorage();

    const bill = await addBill(storage, PDF_BYTES, input({ netCents: 0, vatCents: 0, totalCents: 11900 }));

    expect({ total: (await readBill(storage, bill.dir)).totalCents, missing: vatSplitMissing(bill) }).toEqual({ total: 11900, missing: true });
  });

  it('with the same supplier and number filed already, refuses', async () => {
    const storage = createMemoryStorage();
    await addBill(storage, PDF_BYTES, input());

    const adding = addBill(storage, new TextEncoder().encode('other'), input());

    await expect(adding).rejects.toMatchObject({ errors: [expect.objectContaining({ path: 'number' })] });
  });

  it('with the number filed in the same issue year under a folder of another name and year, refuses and names the number', async () => {
    const number = '26300';
    const storage = createMemoryStorage({ 'bills/2025/example-99/bill.json': JSON.stringify({ supplier: 'Example Supplier', number, issueDate: '2026-01-05' }) });

    const adding = addBill(storage, PDF_BYTES, input({ number, issueDate: '2026-11-10' }));

    await expect(adding).rejects.toMatchObject({ errors: [{ path: 'number', message: `bill ${number} from this supplier is already filed` }] });
    expect(await storage.list('bills/2026')).toEqual([]);
  });

  it('with the same number in another year, files both', async () => {
    const number = '26300';
    const storage = createMemoryStorage();
    await addBill(storage, PDF_BYTES, input({ number, issueDate: '2025-11-10' }));

    const bill = await addBill(storage, PDF_BYTES, input({ number, issueDate: '2026-11-10' }));

    expect({ dir: bill.dir, count: (await listBills(storage)).bills.length }).toEqual({ dir: 'bills/2026/example-26300', count: 2 });
  });

  it('with a folder name taken by a bill that now has another number, files under the next free name', async () => {
    const takenJson = JSON.stringify({ supplier: 'Example Supplier', number: '555' });
    const storage = createMemoryStorage({ 'bills/2026/example-26300/bill.json': takenJson, 'bills/2026/example-26300-2/bill.json': takenJson.replace('555', '556') });

    const bill = await addBill(storage, PDF_BYTES, input({ number: '26300' }));

    expect({ dir: bill.dir, read: (await readBill(storage, bill.dir)).number, taken: await storage.readText('bills/2026/example-26300/bill.json') })
      .toEqual({ dir: 'bills/2026/example-26300-3', read: '26300', taken: takenJson });
  });

  it('with a folder name taken in other letter case, files under the next free name', async () => {
    const storage = createMemoryStorage({ 'bills/2026/example-A1/bill.json': JSON.stringify({ supplier: 'Example Supplier', number: '555' }) });

    const bill = await addBill(storage, PDF_BYTES, input({ number: 'a1' }));

    expect(bill.dir).toBe('bills/2026/example-a1-2');
  });

  it('with a folder name taken by a bill that cannot be read, refuses and keeps its file', async () => {
    const broken = '{ nope';
    const storage = createMemoryStorage({ 'bills/2026/example-26300/bill.json': broken });

    const adding = addBill(storage, PDF_BYTES, input({ number: '26300' }));

    await expect(adding).rejects.toMatchObject({ errors: [expect.objectContaining({ path: 'number' })] });
    expect(await storage.readText('bills/2026/example-26300/bill.json')).toBe(broken);
  });

  it('with no due date, saves the bill with a null due date', async () => {
    const storage = createMemoryStorage();

    const bill = await addBill(storage, PDF_BYTES, input({ dueDate: null }));

    expect(bill.dueDate).toBeNull();
  });
});

describe('billDir', () => {
  it('with a supplier name with brackets, uses the first word as slug', () => {
    const name = 'Example (A. Person)';

    const dir = billDir(name, '26223', '2026-11-02');

    expect(dir).toBe(FILED_DIR);
  });
});

describe('vatSplitMissing', () => {
  it('with net and VAT entered, returns false', () => {
    const bill = input({ netCents: 10000, vatCents: 1900, totalCents: 11900 });

    const missing = vatSplitMissing(bill);

    expect(missing).toBe(false);
  });

  it('with only not subject to VAT entered, returns false', () => {
    const bill = input({ netCents: 0, vatCents: 0, notSubjectToVatCents: 11900, totalCents: 11900 });

    const missing = vatSplitMissing(bill);

    expect(missing).toBe(false);
  });
});
