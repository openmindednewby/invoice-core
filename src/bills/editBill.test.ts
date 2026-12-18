import { describe, expect, it } from 'vitest';

import { findLine } from '../bank/ledgerStore';
import { createMemoryStorage } from '../memoryStorage';
import type { InvoiceStorage } from '../storage';
import { billInput, PDF_BYTES } from '../testing/billFixtures';
import { BILL_DIR, BILL_LINE, saveLines, SECOND_ACCOUNT } from '../testing/yearPackFixtures';
import type { BillInput } from './billFile';
import { addBill, readBill } from './billFolder';
import { addProof } from './billProof';
import { updateBill } from './editBill';

const DIR = 'bills/2026/example-26300';
const JSON_PATH = `${DIR}/bill.json`;
const PAID_ON = '2026-11-20';
const PROOF_BYTES = new Uint8Array([137, 80, 78, 71]);

async function readJson(storage: InvoiceStorage): Promise<Record<string, unknown>> {
  return JSON.parse((await storage.readText(JSON_PATH)) ?? '{}') as Record<string, unknown>;
}

async function paidBill(): Promise<InvoiceStorage> {
  const storage = createMemoryStorage();
  await addBill(storage, PDF_BYTES, billInput());
  await addProof(storage, DIR, [{ name: 'transfer.png', bytes: PROOF_BYTES }], PAID_ON);
  return storage;
}

describe('updateBill', () => {
  it('AC-02 with every detail corrected on a paid bill, saves them and keeps the PDF, proofs and paid state', async () => {
    const storage = await paidBill();
    const corrected: BillInput = {
      supplier: 'Sample Supplier', supplierVat: '10000003X', number: '26301', issueDate: '2026-11-11', dueDate: null, currency: 'USD',
      netCents: 15000, vatCents: 2850, notSubjectToVatCents: 10, totalCents: 17860, payTo: { accountName: 'Sample', bank: 'Other Bank', iban: 'X1', swift: 'Y1' },
    };
    const expected = { ...corrected, dir: DIR, status: 'paid', paidOn: PAID_ON, proofFiles: ['transfer.png'] };

    const bill = await updateBill(storage, DIR, corrected);

    expect({ bill, read: await readBill(storage, DIR), pdf: await storage.readBytes(`${DIR}/bill.pdf`), proof: await storage.readBytes(`${DIR}/proof/transfer.png`) })
      .toEqual({ bill: expected, read: expected, pdf: PDF_BYTES, proof: PROOF_BYTES });
  });

  it('AC-02 with fields in bill.json we do not know, keeps them and clears a removed account name', async () => {
    const storage = await paidBill();
    const payTo = { accountName: 'Old name', bank: 'Example Bank', iban: 'X1', swift: 'Y1', branch: 'Nicosia' };
    await storage.replace(JSON_PATH, JSON.stringify({ ...(await readJson(storage)), supplierTic: '12000001T', payTo }));

    await updateBill(storage, DIR, billInput({ payTo: { bank: 'Example Bank', iban: 'X1', swift: 'Y1' } }));

    expect(await readJson(storage)).toMatchObject({ supplierTic: '12000001T' });
    expect((await readJson(storage)).payTo).toEqual({ bank: 'Example Bank', iban: 'X1', swift: 'Y1', branch: 'Nicosia' });
  });

  it('AC-03 with the number, supplier and year changed, keeps the folder and the linked bank line opens the bill', async () => {
    const storage = createMemoryStorage();
    await addBill(storage, PDF_BYTES, billInput({ number: '77' }));
    await saveLines(storage, SECOND_ACCOUNT, [BILL_LINE]);

    const bill = await updateBill(storage, BILL_DIR, billInput({ number: '78', supplier: 'Sample Supplier', issueDate: '2025-12-30' }));

    const line = await findLine(storage, { account: SECOND_ACCOUNT, key: BILL_LINE.key });
    expect({ dir: bill.dir, folders: await storage.list('bills/2026'), opened: await readBill(storage, line?.proof?.ref ?? '') }).toEqual({
      dir: BILL_DIR, folders: ['example-77'], opened: expect.objectContaining({ number: '78', supplier: 'Sample Supplier', issueDate: '2025-12-30' }),
    });
  });

  it.each<[string, Partial<BillInput>, string[]]>([
    ['no supplier', { supplier: ' ' }, ['supplier']],
    ['no number', { number: '' }, ['number']],
    ['an issue date that is not real', { issueDate: '2026-02-30' }, ['issueDate']],
    ['a due date that is not real', { dueDate: '30/11/2026' }, ['dueDate']],
    ['totals that do not add up', { totalCents: 12000 }, ['total']],
    ['an issue date after the paid date', { issueDate: '2026-11-21' }, ['issueDate']],
    ['two wrong fields', { number: '', issueDate: '2026-11-21' }, ['number', 'issueDate']],
  ])('AC-04 with %s, names the field and writes nothing', async (_case, wrong, paths) => {
    const storage = await paidBill();
    const before = await storage.readText(JSON_PATH);

    const saving = updateBill(storage, DIR, billInput(wrong));

    await expect(saving).rejects.toMatchObject({ errors: paths.map((path) => expect.objectContaining({ path })) });
    expect(await storage.readText(JSON_PATH)).toBe(before);
  });

  it('AC-04 with an issue date on the paid date, saves', async () => {
    const storage = await paidBill();

    const bill = await updateBill(storage, DIR, billInput({ issueDate: PAID_ON }));

    expect(bill.issueDate).toBe(PAID_ON);
  });

  it('AC-05 with the number another bill of the supplier has in the same issue year, filed under another folder name, refuses and names the number', async () => {
    const storage = await paidBill();
    const before = await storage.readText(JSON_PATH);
    await storage.writeNew('bills/2025/wrong-1/bill.json', JSON.stringify({ supplier: 'EXAMPLE other words', number: '444', issueDate: '2026-01-05' }));

    const saving = updateBill(storage, DIR, billInput({ number: '444' }));

    await expect(saving).rejects.toMatchObject({ errors: [{ path: 'number', message: 'bill 444 from this supplier is already filed' }] });
    expect(await storage.readText(JSON_PATH)).toBe(before);
  });

  it.each([
    ['only the folder name of another bill has', 'bills/2026/example-444', { supplier: 'Example Supplier', number: '445', issueDate: '2026-01-05' }],
    ['another supplier has', 'bills/2026/sample-444', { supplier: 'Sample Supplier', number: '444', issueDate: '2026-01-05' }],
    ['the supplier used in another year', 'bills/2025/example-444', { supplier: 'Example Supplier', number: '444', issueDate: '2025-01-05' }],
  ])('AC-05 with a number %s, saves', async (_case, otherDir, other) => {
    const storage = await paidBill();
    await storage.writeNew(`${otherDir}/bill.json`, JSON.stringify(other));

    const bill = await updateBill(storage, DIR, billInput({ number: '444' }));

    expect(bill.number).toBe('444');
  });

  it('AC-05 with the issue date moved into a year where the supplier has that number, refuses and writes nothing', async () => {
    const number = '26300';
    const storage = createMemoryStorage();
    await addBill(storage, PDF_BYTES, billInput({ number, issueDate: '2026-11-10' }));
    await addBill(storage, PDF_BYTES, billInput({ number, issueDate: '2025-11-10' }));
    const before = await storage.readText(JSON_PATH);

    const saving = updateBill(storage, DIR, billInput({ number, issueDate: '2025-12-30' }));

    await expect(saving).rejects.toMatchObject({ errors: [{ path: 'number', message: `bill ${number} from this supplier is already filed` }] });
    expect(await storage.readText(JSON_PATH)).toBe(before);
  });

  it('AC-05 with another bill of the same year that already shares its number, still corrects another field', async () => {
    const storage = await paidBill();
    await storage.writeNew('bills/2025/example-26300/bill.json', JSON.stringify({ supplier: 'Example Supplier', number: '26300', issueDate: '2026-01-05' }));

    const bill = await updateBill(storage, DIR, billInput({ supplierVat: '10000009X' }));

    expect(bill.supplierVat).toBe('10000009X');
  });

  it('AC-05 with two bills changed to one number at the same time, saves only the first', async () => {
    const storage = await paidBill();
    const other = await addBill(storage, PDF_BYTES, billInput({ number: '26400' }));

    const results = await Promise.allSettled([DIR, other.dir].map((dir) => updateBill(storage, dir, billInput({ number: '500' }))));

    expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'rejected']);
  });

  it('AC-07 with two edits, lists when, which fields and the old values of each, oldest first', async () => {
    const storage = await paidBill();
    const first = '2026-12-18T10:00:00.000Z';
    const second = '2026-12-19T11:00:00.000Z';

    await updateBill(storage, DIR, billInput({ number: '26301' }), { now: () => new Date(first) });
    await updateBill(storage, DIR, billInput({ number: '26301', netCents: 10050, totalCents: 11950, dueDate: null }), { now: () => new Date(second) });

    expect((await readJson(storage)).edits).toEqual([
      { at: first, fields: ['number'], before: { number: '26300' } },
      { at: second, fields: ['dueDate', 'net', 'total'], before: { dueDate: '2026-11-30', net: 100, total: 119 } },
    ]);
  });

  it('AC-07 with nothing changed, writes nothing', async () => {
    const stored = await paidBill();
    const written: string[] = [];
    const storage: InvoiceStorage = { ...stored, replace: (path, data) => { written.push(path); return stored.replace(path, data); } };
    const samePayTo = { accountName: '', swift: 'EXBKCY2N', iban: 'CY17002001280000001200527600', bank: 'Example Bank' };

    const bill = await updateBill(storage, DIR, billInput({ payTo: samePayTo }));

    expect({ written, number: bill.number, paidOn: bill.paidOn }).toEqual({ written: [], number: '26300', paidOn: PAID_ON });
  });
});
