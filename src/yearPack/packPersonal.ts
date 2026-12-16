import type { ZipEntry } from '@dloizides/utils/zip';

import { ownerDebtOf, readRepayments } from '../bank/personal';
import type { OwnerDebt, Repayment } from '../bank/personal';
import { csvText } from '../csvText';
import { textCell } from '../exportCsv';
import { centsToAmount } from '../money';
import type { InvoiceStorage } from '../storage';
import type { PackData } from './packData';
import { yearOf } from './packDocuments';

const COLUMNS = ['row', 'date', 'account', 'description', 'amount'];

function row(name: string, date: string, amountCents: number, account = '', description = ''): string {
  return [name, date, textCell(account), textCell(description), centsToAmount(amountCents)].join(',');
}

function repaymentRows({ date, amountCents, line, cancelledOn }: Repayment): string[] {
  const recorded = row('repayment', date, -amountCents, line?.account);
  return cancelledOn === null ? [recorded] : [recorded, row('repayment-cancelled', cancelledOn, amountCents, line?.account)];
}

function debtIn({ accounts }: PackData, repayments: Repayment[], isIncluded: (date: string) => boolean): OwnerDebt {
  return ownerDebtOf(accounts.flatMap(({ lines }) => lines).filter(({ date }) => isIncluded(date)), repayments.filter(({ date }) => isIncluded(date)));
}

/** The year's personal lines and repayments with the amount owed before and after; no file when there are none. */
export async function personalList(storage: InvoiceStorage, data: PackData): Promise<ZipEntry[]> {
  const { year } = data;
  const repayments = await readRepayments(storage);
  const before = debtIn(data, repayments, (date) => yearOf(date) < year);
  const during = debtIn(data, repayments, (date) => yearOf(date) === year);
  if (before.owedCents === 0 && during.lines.length === 0 && during.repayments.length === 0) {
    return [];
  }
  const rows = [
    row('owed-before', `${year}-01-01`, before.owedCents),
    ...during.lines.map(({ date, account, description, amountCents }) => row('personal', date, -amountCents, account, description)),
    ...during.repayments.flatMap(repaymentRows),
    row('owed-after', `${year}-12-31`, before.owedCents + during.owedCents),
  ];
  return [{ path: `owner-owes-${year}.csv`, bytes: new TextEncoder().encode(csvText(COLUMNS, rows)) }];
}
