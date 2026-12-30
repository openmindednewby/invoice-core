import { beforeEach, describe, expect, it } from 'vitest';

import { createMemoryStorage } from '../memoryStorage';
import type { InvoiceStorage } from '../storage';
import { ACCOUNT, bankLine, DIRECTOR, DIRECTOR_NET_CENTS, EMPLOYEE, NET_CENTS, netItem, storeLines } from '../testing/payrollFixtures';
import { linkSalaryPayment, unlinkSalaryPayment } from './linkSalaryPayment';
import { payMonths } from './payMonths';
import { readPayPlans, savePayPlan } from './payPlanStore';
import { readSalaryPayments, SALARY_PAYMENTS_PATH } from './salaryPaymentFile';
import { linkedSalaryLines } from './salaryPayments';

const SEPTEMBER = netItem(EMPLOYEE.id, '2026-09', NET_CENTS);
const OCTOBER = netItem(EMPLOYEE.id, '2026-10', NET_CENTS);
const DIRECTOR_SEPTEMBER = netItem(DIRECTOR.id, '2026-09', DIRECTOR_NET_CENTS);
const TWO_NETS = { account: ACCOUNT, key: 'two' };
const PEOPLE = { account: ACCOUNT, key: 'people' };

let storage: InvoiceStorage;

beforeEach(async () => {
  storage = createMemoryStorage();
  await savePayPlan(storage, EMPLOYEE);
  await savePayPlan(storage, DIRECTOR);
  await storeLines(storage, [
    bankLine('two', -2 * NET_CENTS), bankLine('people', -(NET_CENTS + DIRECTOR_NET_CENTS)), bankLine('in', NET_CENTS),
  ]);
});

describe('linkSalaryPayment', () => {
  it.each([
    ['two months', { ...TWO_NETS, items: [SEPTEMBER, OCTOBER] }],
    ['two people', { ...PEOPLE, items: [SEPTEMBER, DIRECTOR_SEPTEMBER] }],
  ])('with one transfer for %s, stores both items and the amounts of both months', async (_case, link) => {
    const { items } = link;

    await linkSalaryPayment(storage, link);

    const { payments, broken } = await readSalaryPayments(storage);
    expect({ entries: payments.entries, broken }).toEqual({ entries: [link], broken: [] });
    expect(payments.months.map(({ personId, period, netCents }) => ({ personId, period, netCents })))
      .toEqual(items.map(({ personId, period, cents }) => ({ personId, period, netCents: cents })));
  });

  it('with a second item for a line that is already linked, adds it to the same entry', async () => {
    await linkSalaryPayment(storage, { ...TWO_NETS, items: [SEPTEMBER] });

    const payments = await linkSalaryPayment(storage, { ...TWO_NETS, items: [OCTOBER] });

    expect(payments.entries).toEqual([{ ...TWO_NETS, items: [SEPTEMBER, OCTOBER] }]);
  });

  it('with items one cent over what the line has left, refuses and stores nothing new', async () => {
    await linkSalaryPayment(storage, { ...TWO_NETS, items: [SEPTEMBER] });

    const act = linkSalaryPayment(storage, { ...TWO_NETS, items: [{ ...OCTOBER, cents: NET_CENTS + 1 }] });

    await expect(act).rejects.toThrow(/items: .*more than the bank line/);
    expect((await readSalaryPayments(storage)).payments.entries).toEqual([{ ...TWO_NETS, items: [SEPTEMBER] }]);
  });

  it.each([
    ['a line that is not in the bank', { key: 'gone', items: [SEPTEMBER] }, /key: no bank line/],
    ['money coming in', { key: 'in', items: [SEPTEMBER] }, /key: .*money out/],
    ['no items', { key: 'two', items: [] }, /items/],
    ['a person without a plan', { key: 'two', items: [netItem('nobody', '2026-09', 1)] }, /items: .*nobody/],
    ['a month without pay', { key: 'two', items: [netItem(EMPLOYEE.id, '2027-08', 1)] }, /items: .*2027-08/],
    ['a fraction of a cent', { key: 'two', items: [{ ...SEPTEMBER, cents: 0.5 }] }, /items/],
    ['the same part of a month two times', { key: 'two', items: [{ ...SEPTEMBER, cents: 1 }, { ...SEPTEMBER, cents: 1 }] }, /items: .*two times/],
  ])('with %s, refuses and writes no file', async (_case, link, message) => {
    const refused = { account: ACCOUNT, ...link };

    const act = linkSalaryPayment(storage, refused);

    await expect(act).rejects.toThrow(message);
    expect(await storage.readText(SALARY_PAYMENTS_PATH)).toBeNull();
  });

  it('with one cent more than the net of the month, refuses and says how much is open', async () => {
    const link = { ...TWO_NETS, items: [{ ...SEPTEMBER, cents: NET_CENTS + 1 }] };

    const act = linkSalaryPayment(storage, link);

    await expect(act).rejects.toThrow(/items: .*2026-09.*153466 cents open/);
  });

  it('with part of the net paid by another bank line, refuses more than the rest', async () => {
    await linkSalaryPayment(storage, { ...TWO_NETS, items: [{ ...SEPTEMBER, cents: 100 }] });

    const act = linkSalaryPayment(storage, { ...PEOPLE, items: [{ ...SEPTEMBER, cents: NET_CENTS - 99 }] });

    await expect(act).rejects.toThrow(/items: .*153366 cents open/);
    expect((await readSalaryPayments(storage)).payments.entries).toHaveLength(1);
  });

  it('with part of the net paid by another bank line, accepts exactly the rest', async () => {
    await linkSalaryPayment(storage, { ...TWO_NETS, items: [{ ...SEPTEMBER, cents: 100 }] });

    const payments = await linkSalaryPayment(storage, { ...PEOPLE, items: [{ ...SEPTEMBER, cents: NET_CENTS - 100 }] });

    expect(payments.entries).toHaveLength(2);
  });

  it('with the bank line of the first link gone, accepts the full net from another line', async () => {
    await linkSalaryPayment(storage, { ...TWO_NETS, items: [SEPTEMBER] });
    await storeLines(storage, [bankLine('people', -(NET_CENTS + DIRECTOR_NET_CENTS))]);

    const payments = await linkSalaryPayment(storage, { ...PEOPLE, items: [SEPTEMBER] });

    expect(payments.entries.map((entry) => entry.key)).toEqual(['two', 'people']);
  });

  it('with two links at the same time, keeps both', async () => {
    const links = [{ ...TWO_NETS, items: [SEPTEMBER] }, { ...PEOPLE, items: [DIRECTOR_SEPTEMBER] }];

    await Promise.all(links.map((link) => linkSalaryPayment(storage, link)));

    expect((await readSalaryPayments(storage)).payments.entries).toHaveLength(2);
  });

  it('with the payments file saved, keeps it out of the people', async () => {
    await linkSalaryPayment(storage, { ...TWO_NETS, items: [SEPTEMBER] });

    const list = await readPayPlans(storage);

    expect({ ids: list.plans.map((plan) => plan.id).sort(), broken: list.broken }).toEqual({ ids: ['director', 'employee-a'], broken: [] });
  });
});

describe('linkedSalaryLines', () => {
  it('with one transfer for two people, gives the line once with the sum of both', async () => {
    const payments = await linkSalaryPayment(storage, { ...PEOPLE, items: [SEPTEMBER, DIRECTOR_SEPTEMBER] });

    const lines = linkedSalaryLines(payments);

    expect(lines).toEqual([{ ...PEOPLE, cents: NET_CENTS + DIRECTOR_NET_CENTS }]);
  });
});

describe('unlinkSalaryPayment', () => {
  it('with one of the two links of a month removed, keeps the stored amounts of the month', async () => {
    await linkSalaryPayment(storage, { ...TWO_NETS, items: [{ ...SEPTEMBER, cents: 100 }] });
    await linkSalaryPayment(storage, { ...PEOPLE, items: [{ ...SEPTEMBER, cents: 200 }] });

    const payments = await unlinkSalaryPayment(storage, TWO_NETS);

    expect([payments.entries.map((entry) => entry.key), payments.months.map((month) => month.period)]).toEqual([['people'], ['2026-09']]);
  });

  it('with the only link of a month removed, forgets its stored amounts', async () => {
    await linkSalaryPayment(storage, { ...TWO_NETS, items: [SEPTEMBER] });

    await unlinkSalaryPayment(storage, TWO_NETS);

    expect((await readSalaryPayments(storage)).payments).toEqual({ entries: [], months: [] });
  });

  it('with a line that has no link, refuses', async () => {
    const line = TWO_NETS;

    const act = unlinkSalaryPayment(storage, line);

    await expect(act).rejects.toThrow(/key: no salary payment/);
  });
});

describe('readSalaryPayments', () => {
  it.each([
    ['cut off', '{"entries": ['],
    ['without its lists', '{}'],
    ['with an unknown part', JSON.stringify({ entries: [{ ...TWO_NETS, items: [{ ...SEPTEMBER, part: 'tip' }] }], months: [] })],
    ['without the amounts of a linked month', JSON.stringify({ entries: [{ ...TWO_NETS, items: [SEPTEMBER] }], months: [] })],
    ['with the same bank line two times', JSON.stringify({
      entries: [{ ...TWO_NETS, items: [SEPTEMBER] }, { ...TWO_NETS, items: [SEPTEMBER] }], months: payMonths(EMPLOYEE).slice(0, 1).map((month) => ({ ...month, personId: EMPLOYEE.id })),
    })],
  ])('with a file %s, reports it and a link does not overwrite it', async (_case, text) => {
    await storage.replace(SALARY_PAYMENTS_PATH, text);

    const { broken } = await readSalaryPayments(storage);

    await expect(linkSalaryPayment(storage, { ...TWO_NETS, items: [SEPTEMBER] })).rejects.toThrow(/damaged file, not overwritten/);
    expect({ broken, text: await storage.readText(SALARY_PAYMENTS_PATH) }).toEqual({ broken: [SALARY_PAYMENTS_PATH], text });
  });
});
