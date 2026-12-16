import { isRealDate } from '../validate';
import type { BankLine } from './bankLine';
import { textDate } from './cellValues';

const CARD_DATE = /\bCard \S+ (\S+)/i;
const SHORT_YEAR = /\/(\d{2})$/;

/** The day a card was used, as the bank text gives it, else the bank date of the line. */
export function purchaseDate({ description, date }: BankLine): string {
  const written = CARD_DATE.exec(description)?.[1] ?? '';
  const used = textDate(written.replace(SHORT_YEAR, '/20$1'));
  return used !== null && isRealDate(used) ? used : date;
}
