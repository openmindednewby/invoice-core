import { InvoiceError } from '../types';
import type { FieldError } from '../types';
import { isRealDate } from '../validate';
import type { ReceiptValues } from './receipt';

const CURRENCY = /^[A-Z]{3}$/;
const LAST_FOUR = /^\d{4}$/;

function textOrNull(value: string | null): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

function isWholeCents(value: number, least: number): boolean {
  return Number.isSafeInteger(value) && value >= least;
}

function valueErrors({ date, amountCents, currency, vatCents, cardLast4 }: ReceiptValues): FieldError[] {
  const vatFits = vatCents === null || (isWholeCents(vatCents, 0) && vatCents <= (amountCents ?? vatCents));
  return [
    ...(date === null || isRealDate(date) ? [] : [{ path: 'date', message: 'must be a real date as YYYY-MM-DD' }]),
    ...(amountCents === null || isWholeCents(amountCents, 1) ? [] : [{ path: 'amountCents', message: 'must be whole cents, more than zero' }]),
    ...(currency === null || CURRENCY.test(currency) ? [] : [{ path: 'currency', message: 'must be three letters such as EUR' }]),
    ...(vatFits ? [] : [{ path: 'vatCents', message: 'must be whole cents, not more than the amount' }]),
    ...(cardLast4 === undefined || cardLast4 === null || LAST_FOUR.test(cardLast4) ? [] : [{ path: 'cardLast4', message: 'must be the last 4 digits of the card' }]),
  ];
}

/** The values to store: blank text becomes absent, and a value that cannot be true is refused, never guessed. */
export function checkedValues(values: ReceiptValues): ReceiptValues {
  const { date, amountCents, currency, supplier, shopGuess, supplierVat, vatCents, category, billedTo, cardLast4 } = values;
  const tidy: ReceiptValues = {
    date: textOrNull(date), amountCents, currency: textOrNull(currency), supplier: textOrNull(supplier), supplierVat: textOrNull(supplierVat), vatCents, category: textOrNull(category),
    ...(shopGuess === undefined ? {} : { shopGuess: textOrNull(shopGuess) }),
    ...(billedTo === undefined ? {} : { billedTo: textOrNull(billedTo) }),
    ...(cardLast4 === undefined ? {} : { cardLast4: textOrNull(cardLast4) }),
  };
  const errors = valueErrors(tidy);
  if (errors.length > 0) {
    throw new InvoiceError(errors);
  }
  return tidy;
}
