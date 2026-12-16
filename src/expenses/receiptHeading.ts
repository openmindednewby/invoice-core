const LINE_BREAKS = /[\n\r\p{Zl}\p{Zp}]+/u;
const SPACES = /\s+/g;
const ACCENTS = /\p{M}/gu;
const NOT_A_WORD = /[^\p{L}\p{N}]+/u;
const MOST_LINES = 5;
const MOST_LETTERS = 60;
const NAME_CHARACTERS = /^[\p{L}\p{M}\p{N} &'’.,()+*-]+$/u;
const TWO_LETTERS = /\p{L}\p{M}*\p{L}/u;
const STARTS_AS_ADDRESS = /^\d+\s/;
const LONG_NUMBER = /\d{4}|\d[.,]\d{2}(?!\d)/;
const WEB_ADDRESS = /\bwww\b|\.(?:com|net|org|eu|cy|gr)\b/i;

const HEADING_WORDS = new Set([
  'RECEIPT', 'INVOICE', 'TAX', 'VAT', 'CASH', 'SALE', 'SALES', 'PAYMENT', 'SIMPLIFIED', 'LEGAL', 'FISCAL', 'COPY', 'ORIGINAL', 'PAID',
  'CREDIT', 'DEBIT', 'DELIVERY', 'NOTE', 'REFUND', 'PROFORMA', 'PURCHASE', 'CARD', 'VISA', 'MASTERCARD', 'MAESTRO', 'CONTACTLESS', 'TRANSACTION', 'APPROVED', 'APPROVAL',
  'RECHNUNG', 'QUITTUNG', 'BELEG', 'KASSENBON', 'GUTSCHRIFT', 'LIEFERSCHEIN', 'FACTURE', 'RECU', 'AVOIR',
  'ΑΠΟΔΕΙΞΗ', 'ΤΙΜΟΛΟΓΙΟ', 'ΛΙΑΝΙΚΗΣ', 'ΠΩΛΗΣΗΣ', 'ΕΙΣΠΡΑΞΗΣ', 'ΠΛΗΡΩΜΗΣ', 'ΦΟΡΟΛΟΓΙΚΟ', 'ΝΟΜΙΜΗ', 'ΑΝΤΙΓΡΑΦΟ', 'ΠΡΩΤΟΤΥΠΟ',
  'ΠΑΡΟΧΗΣ', 'ΥΠΗΡΕΣΙΩΝ', 'ΠΙΣΤΩΤΙΚΟ', 'ΣΗΜΕΙΩΜΑ', 'ΔΕΛΤΙΟ', 'ΑΠΟΣΤΟΛΗΣ', 'ΠΑΡΑΔΟΣΗΣ', 'ΚΑΡΤΑ', 'ΚΑΡΤΑΣ', 'ΑΓΟΡΑ', 'ΣΥΝΑΛΛΑΓΗ', 'ΕΓΚΡΙΣΗ', 'ΕΓΚΡΙΘΗΚΕ', 'ΕΓΚΕΚΡΙΜΕΝΗ',
]);

const OTHER_WORDS = new Set([
  ...HEADING_WORDS,
  'DATE', 'TIME', 'NUMBER', 'TOTAL', 'SUBTOTAL', 'AMOUNT', 'BALANCE', 'DUE', 'ORDER', 'MERCHANT', 'TERMINAL', 'AUTH', 'AUTHORISATION', 'AUTHORIZATION', 'CONFIRMATION', 'STATEMENT', 'PAGE', 'DESCRIPTION', 'QTY', 'ITEM', 'TABLE', 'CASHIER',
  'BILL', 'BILLED', 'TO', 'FROM', 'FOR', 'CUSTOMER', 'CLIENT', 'BUYER', 'SHIP', 'DEAR', 'HELLO', 'WELCOME', 'THANK', 'THANKS', 'YOU', 'YOUR',
  'TEL', 'PHONE', 'MOBILE', 'FAX', 'EMAIL', 'TIC', 'REG', 'STREET', 'STR', 'AVENUE', 'AVE', 'ROAD', 'RD', 'BOX',
  'ΗΜΕΡΟΜΗΝΙΑ', 'ΩΡΑ', 'ΑΡΙΘΜΟΣ', 'ΑΡ', 'ΣΥΝΟΛΟ', 'ΠΟΣΟ', 'ΠΑΡΑΓΓΕΛΙΑ', 'ΣΕΛΙΔΑ', 'ΠΕΡΙΓΡΑΦΗ', 'ΠΕΛΑΤΗΣ', 'ΠΡΟΣ', 'ΕΥΧΑΡΙΣΤΟΥΜΕ', 'ΣΑΣ', 'ΤΗΛ', 'ΦΠΑ', 'ΑΦΜ',
  'ΟΔΟΣ', 'ΛΕΩΦΟΡΟΣ', 'ΛΕΩΦ', 'ΔΙΕΥΘΥΝΣΗ',
]);

const CURRENCY_SIGNS: ReadonlyArray<[string, RegExp]> = [['EUR', /€|\d\s?EURO\b(?!\s*\p{L})|\bEURO\s?\d/iu], ['GBP', /£/]];
const CURRENCY_CODES = /\b(?:EUR|USD|GBP|CHF|SEK|NOK|DKK|PLN|CZK|HUF|CAD|AUD)\b/g;
const US_DOLLAR = /\bUS\$/;

function wordsOf(line: string): string[] {
  return line.normalize('NFD').replace(ACCENTS, '').toUpperCase().split(NOT_A_WORD).filter((word) => word !== '');
}

function isHeading(line: string): boolean {
  const words = wordsOf(line);
  return words.length > 0 && words.every((word) => HEADING_WORDS.has(word));
}

function isName(line: string): boolean {
  const hasNameShape = line.length <= MOST_LETTERS && NAME_CHARACTERS.test(line) && TWO_LETTERS.test(line);
  const isAddressOrNumber = STARTS_AS_ADDRESS.test(line) || LONG_NUMBER.test(line) || WEB_ADDRESS.test(line);
  return hasNameShape && !isAddressOrNumber && !wordsOf(line).some((word) => OTHER_WORDS.has(word));
}

/** A guess at the shop, for the owner to confirm: the first line under any "Receipt" heading, when it reads as a name. */
export function guessShop(text: string): string | undefined {
  const lines = text.split(LINE_BREAKS).map((line) => line.replace(SPACES, ' ').trim()).filter((line) => line !== '').slice(0, MOST_LINES);
  const first = lines.find((line) => !isHeading(line));
  return first !== undefined && isName(first) ? first : undefined;
}

/** The one currency a text names; undefined when it names none or several, or only a "$", which many countries use. */
export function currencyOf(text: string): string | undefined {
  const signs = CURRENCY_SIGNS.filter(([, sign]) => sign.test(text)).map(([currency]) => currency);
  const found = new Set([...signs, ...(US_DOLLAR.test(text) ? ['USD'] : []), ...(text.match(CURRENCY_CODES) ?? [])]);
  const [only] = found;
  return found.size === 1 ? only : undefined;
}
