import type { LedgerLine, LineRef } from '../bank/bankLine';
import { findLine, readLedger } from '../bank/ledgerStore';
import type { InvoiceStorage } from '../storage';
import type { TaxRules } from '../tax/taxRuleTypes';
import { InvoiceError } from '../types';
import { payMonths } from './payMonths';
import type { PayMonth, StoredPayMonth } from './payMonths';
import type { PayPlan } from './payPlan';
import { readPayPlans } from './payPlanStore';
import { contributionsCents } from './salaryMonths';
import { SalaryPart } from './SalaryPart';
import { isPaymentItem, PAYROLL_LOCK, requireSalaryPayments, writeSalaryPayments } from './salaryPaymentFile';
import { isSameLine, isSameMonth, itemsCents } from './salaryPayments';
import type { SalaryPaymentEntry, SalaryPaymentItem, SalaryPayments } from './salaryPayments';

export interface LinkSalaryOptions {
  readonly ruleSets?: readonly TaxRules[];
}

function refusal(path: string, message: string): InvoiceError {
  return new InvoiceError([{ path, message }]);
}

function assertItems(items: readonly SalaryPaymentItem[]): void {
  if (items.length === 0 || !items.every(isPaymentItem)) {
    throw refusal('items', 'must hold at least one person, month, part and whole number of cents above 0');
  }
  const repeated = items.find((item, index) => items.slice(0, index).some((other) => isSameMonth(item, other) && item.part === other.part));
  if (repeated !== undefined) {
    throw refusal('items', `hold ${repeated.part} of ${repeated.period} for ${repeated.personId} two times`);
  }
}

function assertFits(line: LedgerLine | undefined, key: string, items: readonly SalaryPaymentItem[]): void {
  if (line === undefined) {
    throw refusal('key', `no bank line ${key}`);
  }
  if (line.amountCents >= 0) {
    throw refusal('key', 'must be a bank line with money out');
  }
  if (itemsCents(items) > -line.amountCents) {
    throw refusal('items', `add up to ${String(itemsCents(items))} cents, more than the bank line of ${String(-line.amountCents)}`);
  }
}

async function entriesInBank(storage: InvoiceStorage, entries: readonly SalaryPaymentEntry[]): Promise<SalaryPaymentEntry[]> {
  const accounts = [...new Set(entries.map((entry) => entry.account))];
  const lines = (await Promise.all(accounts.map((account) => readLedger(storage, account)))).flat();
  return entries.filter((entry) => lines.some((line) => isSameLine(line, entry)));
}

function assertOpen(item: SalaryPaymentItem, month: StoredPayMonth, paidByOthers: readonly SalaryPaymentItem[]): void {
  const paidCents = itemsCents(paidByOthers.filter((other) => isSameMonth(other, item) && other.part === item.part));
  const openCents = Math.max(0, (item.part === SalaryPart.Net ? month.netCents : contributionsCents(month)) - paidCents);
  if (item.cents > openCents) {
    throw refusal('items', `pay ${String(item.cents)} cents for ${item.part} of ${item.period} for ${item.personId}, with ${String(openCents)} cents open`);
  }
}

function toStored(personId: string, { budgetLeftCents: _budgetLeftCents, last: _last, ...amounts }: PayMonth): StoredPayMonth {
  return { ...amounts, personId };
}

function storedMonth(item: SalaryPaymentItem, plans: readonly PayPlan[], payments: SalaryPayments, options: LinkSalaryOptions): StoredPayMonth {
  const kept = payments.months.find((month) => isSameMonth(month, item));
  if (kept !== undefined) {
    return kept;
  }
  const plan = plans.find(({ id }) => id === item.personId);
  if (plan === undefined) {
    throw refusal('items', `no person ${item.personId}`);
  }
  const month = payMonths(plan, { ...options, through: item.period, storedMonths: payments.months }).find(({ period }) => period === item.period);
  if (month === undefined || month.grossCents === 0) {
    throw refusal('items', `no pay in ${item.period} for ${item.personId}`);
  }
  return toStored(item.personId, month);
}

/** Links a bank line to the months it paid, added to what it already pays; the first payment of a month stores its amounts. Refuses more than what is open. */
export function linkSalaryPayment(storage: InvoiceStorage, link: SalaryPaymentEntry, options: LinkSalaryOptions = {}): Promise<SalaryPayments> {
  return storage.withLock(PAYROLL_LOCK, async () => {
    const { account, key } = link;
    const payments = await requireSalaryPayments(storage);
    const others = payments.entries.filter((entry) => !isSameLine(entry, link));
    const items = [...(payments.entries.find((entry) => isSameLine(entry, link))?.items ?? []), ...link.items];
    assertItems(link.items);
    assertItems(items);
    assertFits(await findLine(storage, link), key, items);
    const { plans } = await readPayPlans(storage);
    const paidByOthers = (await entriesInBank(storage, others)).flatMap((entry) => entry.items);
    const linked = link.items.map((item) => {
      const month = storedMonth(item, plans, payments, options);
      assertOpen(item, month, paidByOthers);
      return month;
    });
    const added = linked.filter((month, index) => ![...payments.months, ...linked.slice(0, index)].some((other) => isSameMonth(month, other)));
    const changed: SalaryPayments = { entries: [...others, { account, key, items }], months: [...payments.months, ...added] };
    await writeSalaryPayments(storage, changed);
    return changed;
  });
}

/** Removes every link of a bank line; a month with no link left forgets its stored amounts. */
export function unlinkSalaryPayment(storage: InvoiceStorage, line: LineRef): Promise<SalaryPayments> {
  return storage.withLock(PAYROLL_LOCK, async () => {
    const payments = await requireSalaryPayments(storage);
    const entries = payments.entries.filter((entry) => !isSameLine(entry, line));
    if (entries.length === payments.entries.length) {
      throw refusal('key', `no salary payment linked to ${line.key}`);
    }
    const linkedItems = entries.flatMap(({ items }) => items);
    const months = payments.months.filter((month) => linkedItems.some((item) => isSameMonth(item, month)));
    const changed: SalaryPayments = { entries, months };
    await writeSalaryPayments(storage, changed);
    return changed;
  });
}
