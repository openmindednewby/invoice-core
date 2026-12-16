import { LineKind } from '../bank/LineKind';
import { addExpense } from '../expenses/expenseFolder';
import type { InvoiceStorage } from '../storage';
import type { YearPackPreview } from '../yearPack/previewTypes';
import { yearPackPreview } from '../yearPack/yearPack';
import { expenseInput } from './expenseFixtures';
import { AFTER_YEAR, BILL_DIR, FEE_LINE, GAP_LINE, INCOME_LINE, MAIN_ACCOUNT, MAIN_AUTUMN, packLine, saveLines, yearStorage } from './yearPackFixtures';

export const STATUS_PATH = 'invoices/2026/2026-001/status.json';
export const BILL_JSON_PATH = `${BILL_DIR}/bill.json`;
export const REVIEW_LINE = packLine({ date: '2026-10-12', kind: LineKind.ToReview, amountCents: -2500 });

/** The preview of the synthetic year 2026. */
export function preview(storage: InvoiceStorage, today = AFTER_YEAR): Promise<YearPackPreview> {
  return yearPackPreview(storage, '2026', today);
}

/** A synthetic 2026 with every reason for a gap, and one missing statement that covers two months. */
export async function messyStorage(): Promise<InvoiceStorage> {
  const storage = await yearStorage();
  await saveLines(storage, MAIN_ACCOUNT, [{ ...INCOME_LINE, invoiceNumbers: ['2026-001', '2026-009'] }, REVIEW_LINE, GAP_LINE, FEE_LINE]);
  await addExpense(storage, expenseInput({ date: '2026-11-25', supplier: 'Sample Kiosk' }));
  await storage.remove(MAIN_AUTUMN);
  await storage.replace(STATUS_PATH, '{broken');
  await storage.replace(BILL_JSON_PATH, '{broken');
  return storage;
}
