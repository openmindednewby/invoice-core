import type { ZipEntry } from '@dloizides/utils/zip';

import { ownerDebtOf } from '../bank/ownerDebt';
import type { OwnerDebt, Repayment, RepaymentHistory } from '../bank/ownerDebt';
import { readRepayments } from '../bank/personal';
import { csvText } from '../csvText';
import { textCell } from '../exportCsv';
import { centsToAmount } from '../money';
import type { InvoiceStorage } from '../storage';
import type { PackData } from './packData';
import { yearOf } from './packDocuments';

const COLUMNS = ['row', 'date', 'account', 'description', 'amount', 'covers'];
const SEPARATOR = ' ; ';

function row(name: string, date: string, amountCents: number, { account = '', description = '', covers = '' }: { account?: string; description?: string; covers?: string } = {}): string {
  return [name, date, textCell(account), textCell(description), centsToAmount(amountCents), textCell(covers)].join(',');
}

function coversText({ covered }: RepaymentHistory): string {
  return covered.map(({ date, shop, coveredCents }) => [date, shop, ...(coveredCents === 0 ? [] : [centsToAmount(coveredCents)])].join(' ')).join(SEPARATOR);
}

function repaymentRows(repayment: RepaymentHistory): string[] {
  const { date, amountCents, line, cancelledOn } = repayment;
  const recorded = row('repayment', date, -amountCents, { account: line?.account, covers: coversText(repayment) });
  return cancelledOn === null ? [recorded] : [recorded, row('repayment-cancelled', cancelledOn, amountCents, { account: line?.account })];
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
  const { history } = debtIn(data, repayments, (date) => yearOf(date) <= year);
  const rows = [
    row('owed-before', `${year}-01-01`, before.owedCents),
    ...during.lines.map(({ date, account, description, amountCents }) => row('personal', date, -amountCents, { account, description })),
    ...history.filter(({ date }) => yearOf(date) === year).flatMap(repaymentRows),
    row('owed-after', `${year}-12-31`, before.owedCents + during.owedCents),
  ];
  return [{ path: `owner-owes-${year}.csv`, bytes: new TextEncoder().encode(csvText(COLUMNS, rows)) }];
}
