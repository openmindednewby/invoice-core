import { describe, expect, it } from 'vitest';

import { prefillExpenseFromText } from './expensePrefill';

const REST = 'Date: 23/11/2026\nTotal €4,50\n';

describe('prefillExpenseFromText shop guess', () => {
  it.each([
    ['the shop on the first line', `Harbour Cafe\n${REST}`, 'Harbour Cafe'],
    ['blank lines before the shop', `\n  \n  Harbour  Cafe  \n${REST}`, 'Harbour Cafe'],
    ['a heading before the shop', `TAX INVOICE\nHarbour Cafe Ltd\n${REST}`, 'Harbour Cafe Ltd'],
    ['a Greek heading before a Greek shop', `Απόδειξη Λιανικής Πώλησης\nΚαφέ Λιμάνι\n${REST}`, 'Καφέ Λιμάνι'],
    ['marks and a number in the name', `O'Hara & Sons No. 7\n${REST}`, "O'Hara & Sons No. 7"],
  ])('AC-12 with %s, gives it as a guess and not as the supplier', (_case, text, shop) => {
    const prefill = prefillExpenseFromText(text);

    expect({ guess: prefill.shopGuess, isSupplier: 'supplier' in prefill }).toEqual({ guess: shop, isSupplier: false });
  });

  it.each([
    'Credit Note', 'Delivery note', 'Rechnung', 'Facture', 'Reçu', 'Gutschrift', 'VISA Debit', 'Card payment', 'APPROVED', 'Approval', 'Πιστωτικό Σημείωμα', 'Δελτίο Αποστολής', 'Κάρτα', 'Εγκρίθηκε', 'Απόδειξη Παροχής Υπηρεσιών',
  ])('AC-13 with "%s" on the first line, takes the shop under it and never the heading', (heading) => {
    const { shopGuess } = prefillExpenseFromText(`${heading}\nHarbour Cafe\n${REST}`);

    expect(shopGuess).toBe('Harbour Cafe');
  });

  it.each([
    ['only a heading', `Receipt\n${REST}`], ['a labelled number after the heading', `Invoice\nInvoice number A-17\nHarbour Cafe\n${REST}`], ['the buyer first', `Bill to\nSample Client Ltd\n${REST}`],
    ['an address first', `12 Example Street\nHarbour Cafe\n${REST}`], ['a postcode first', `Testville 1095\n${REST}`], ['a greeting first', `Thank you for your order\n${REST}`],
    ['a phone number first', `Tel. 22 000 000\n${REST}`], ['a web address first', `www.shop.example\n${REST}`], ['misread marks first', `~ |_ #\n${REST}`], ['a single letter first', `H\n${REST}`],
    ['everything on one line', 'Harbour Cafe Date: 23/11/2026 Total 4,50'], ['no text', ''],
  ])('AC-13 with %s, gives no guess', (_case, text) => {
    const prefill = prefillExpenseFromText(text);

    expect('shopGuess' in prefill).toBe(false);
  });
});

describe('prefillExpenseFromText currency', () => {
  it.each([['€4,50', 'EUR'], ['4,50 EUR', 'EUR'], ['EURO 4,50', 'EUR'], ['£4.50', 'GBP'], ['$4.50 USD', 'USD'], ['US$4.50', 'USD'], ['CHF 4.50', 'CHF'], ['$4.50 CAD', 'CAD']])('AC-12 with a total of %s, gives %s', (total, expected) => {
    const { currency } = prefillExpenseFromText(`Harbour Cafe\nTotal ${total}`);

    expect(currency).toBe(expected);
  });

  it.each([['no currency', '4,50'], ['two currencies', '$4.50 USD (€4,10)'], ['a dollar sign that does not say which dollar', '$4.50'], ['the word euro in a name only', '4,50 Euro Market']])('AC-13 with %s, gives no currency', (_case, total) => {
    const prefill = prefillExpenseFromText(`Harbour Cafe\nTotal ${total}`);

    expect('currency' in prefill).toBe(false);
  });
});
