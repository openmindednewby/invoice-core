import type { LineRef } from '../bank/bankLine';
import type { StoredPayMonth } from './payMonths';
import type { SalaryPart } from './SalaryPart';

/** The part of one person's month that a bank line paid. */
export interface SalaryPaymentItem {
  readonly personId: string;
  readonly period: string;
  readonly part: SalaryPart;
  readonly cents: number;
}

/** One bank line and everything it paid. */
export interface SalaryPaymentEntry extends Readonly<LineRef> {
  readonly items: readonly SalaryPaymentItem[];
}

export interface SalaryPayments {
  readonly entries: readonly SalaryPaymentEntry[];
  readonly months: readonly StoredPayMonth[];
}

/** A bank line with the part of it that paid salaries. */
export interface LinkedSalaryLine extends Readonly<LineRef> {
  readonly cents: number;
}

/** Whether two references name the same bank line. */
export function isSameLine(a: LineRef, b: LineRef): boolean {
  return a.account === b.account && a.key === b.key;
}

/** Whether two items or stored months belong to the same month of the same person. */
export function isSameMonth(a: Pick<SalaryPaymentItem, 'personId' | 'period'>, b: Pick<SalaryPaymentItem, 'personId' | 'period'>): boolean {
  return a.personId === b.personId && a.period === b.period;
}

/** The linked bank lines, each with the cents of it that paid salaries. */
export function linkedSalaryLines({ entries }: SalaryPayments): LinkedSalaryLine[] {
  return entries.map(({ account, key, items }) => ({ account, key, cents: itemsCents(items) }));
}

/** The sum of the items of a payment. */
export function itemsCents(items: readonly SalaryPaymentItem[]): number {
  return items.reduce((sum, item) => sum + item.cents, 0);
}
