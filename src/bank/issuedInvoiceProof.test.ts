import { describe, expect, it } from 'vitest';

import { auditSummary } from '../audit/auditSummary';
import type { InvoiceStorage } from '../storage';
import { INCOME_LINE, MAIN_ACCOUNT, saveLines, yearStorage } from '../testing/yearPackFixtures';
import { setLineKind } from './classify';
import { ledgerPath } from './bankPaths';
import { readLedger } from './ledgerStore';
import { LineKind } from './LineKind';
import { missingProof } from './proof';
import { bankProofPack } from './proofPack';

async function ledgerNaming(invoiceNumbers: string[]): Promise<InvoiceStorage> {
  const storage = await yearStorage();
  await saveLines(storage, MAIN_ACCOUNT, [{ ...INCOME_LINE, invoiceNumbers }]);
  return storage;
}

describe('missingProof with invoices named by the bank', () => {
  it('AC-06 with a line paying two issued invoices and no link, is proven for the bank list, the month CSV and the tax screen', async () => {
    const lines = await readLedger(await ledgerNaming(['2026-001', '2026-002']), MAIN_ACCOUNT);

    const counts = { bank: missingProof(lines, '2026-12').length, csv: bankProofPack(lines, '2026-12', []).missingCount, tax: auditSummary(lines, 2026).months[11]?.proof.missing.length };

    expect(counts).toEqual({ bank: 0, csv: 0, tax: 0 });
  });

  it('AC-06 with a proven line that was never linked, the month CSV names its invoices', async () => {
    const lines = await readLedger(await ledgerNaming(['2026-001', '2026-002']), MAIN_ACCOUNT);

    const { csv } = bankProofPack(lines, '2026-12', []);

    expect(csv).toContain(',238.00,2026-001 ; 2026-002,');
  });

  it('AC-06 with one of the invoices never issued, stays a missing proof', async () => {
    const lines = await readLedger(await ledgerNaming(['2026-001', '2026-009']), MAIN_ACCOUNT);

    const missing = missingProof(lines, '2026-12');

    expect(missing).toHaveLength(1);
  });

  it('AC-06 with the record of the invoice broken, stays a missing proof', async () => {
    const storage = await ledgerNaming(['2026-001']);
    await storage.replace('invoices/2026/2026-001/invoice.json', '{broken');

    const missing = missingProof(await readLedger(storage, MAIN_ACCOUNT), '2026-12');

    expect(missing).toHaveLength(1);
  });

  it('AC-06 with a change saved to the line, does not store the answer, as an invoice can change later', async () => {
    const storage = await ledgerNaming(['2026-001']);

    const updated = await setLineKind(storage, { account: MAIN_ACCOUNT, key: INCOME_LINE.key }, LineKind.Income, null);

    expect({ read: updated.invoicesIssued, stored: String(await storage.readText(ledgerPath(MAIN_ACCOUNT))).includes('invoicesIssued') }).toEqual({ read: true, stored: false });
  });
});
