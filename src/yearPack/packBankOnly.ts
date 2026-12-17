import type { ZipEntry } from '@dloizides/utils/zip';

import { folderName } from '../bills/billExport';
import { csvText } from '../csvText';
import { textCell } from '../exportCsv';
import { centsToAmount } from '../money';
import { GapTargetKind } from './GapTargetKind';
import type { PackData, PackLine } from './packData';
import { monthOf } from './packDocuments';
import type { BankOnlyLine } from './previewTypes';

const COLUMNS = ['date', 'account', 'description', 'amount', 'category', 'expense'];
const BANK_ONLY_CSV = 'bank-only.csv';

/** Whether a line is proven by its bank line alone: every document it is linked to is an expense with no receipt filed that way. */
export function isBankOnlyLine({ documents }: PackLine): boolean {
  return documents.length > 0 && documents.every(({ bankOnly }) => bankOnly);
}

/** The lines of the year whose only proof is the bank line, oldest first. */
export function bankOnlyLines({ lines }: PackData): BankOnlyLine[] {
  return lines.filter(isBankOnlyLine).flatMap(({ line, documents: [first] }) => (first === undefined ? [] : [{
    date: line.date, account: line.account, name: line.description, amountCents: line.amountCents, category: line.category,
    expense: first.open.ref, open: { kind: GapTargetKind.BankLine, account: line.account, key: line.key },
  }]));
}

function row({ date, account, name, amountCents, category, expense }: BankOnlyLine): string {
  return [date, textCell(account), textCell(name), centsToAmount(amountCents), textCell(category ?? ''), textCell(folderName(expense))].join(',');
}

/** The bank-only.csv of a month, when it has lines proven by the bank line alone. */
export function bankOnlyCsv(data: PackData, month: string): ZipEntry[] {
  const inMonth = bankOnlyLines(data).filter(({ date }) => monthOf(date) === month);
  return inMonth.length === 0 ? [] : [{ path: `${month}/${BANK_ONLY_CSV}`, bytes: new TextEncoder().encode(csvText(COLUMNS, inMonth.map(row))) }];
}
