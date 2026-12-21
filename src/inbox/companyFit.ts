import { readJsonFile } from '../folder';
import type { InvoiceStorage } from '../storage';
import type { Company } from '../types';
import type { OpenLine } from './openLines';
import type { InboxReceipt } from './receipt';
import { SuggestionReason } from './SuggestionReason';

const COMPANY_FILE = 'company.json';
const LAST_FOUR = /^\d{4}$/;
const CARD_IN_TEXT = /(?:\*|XX|\bcard )(\d{4})\b/gi;
const NOT_A_LETTER_OR_DIGIT = /[^A-Z0-9]+/g;
const COMPANY_ENDINGS = new Set(['LTD', 'LIMITED', 'LLC', 'INC']);

export interface CompanyFacts {
  name: string | null;
  cards: string[];
}

export const NO_COMPANY: CompanyFacts = { name: null, cards: [] };

function plainName(name: string): string {
  const parts = name.toUpperCase().replace(NOT_A_LETTER_OR_DIGIT, ' ').trim().split(' ');
  return (COMPANY_ENDINGS.has(parts[parts.length - 1] ?? '') ? parts.slice(0, -1) : parts).join(' ');
}

/** Whether a billed-to name is the company's, ignoring case, punctuation and the endings LTD, LIMITED, LLC and INC. */
export function isCompanyName(billedTo: string, companyName: string): boolean {
  return plainName(billedTo) === plainName(companyName);
}

/** The last 4 card digits a bank text shows, as in *6584, XXXX6584 or card 6584. */
export function cardDigitsOf(text: string): string[] {
  return [...new Set([...text.matchAll(CARD_IN_TEXT)].flatMap(([, digits]) => digits ?? []))];
}

/** The company name and the card digits typed in Settings; no profile, or one that cannot be read, gives none. */
export async function readCompanyFacts(storage: InvoiceStorage): Promise<CompanyFacts> {
  const company = await readJsonFile<Company>(storage, COMPANY_FILE, 'company').catch(() => null);
  if (company === null) {
    return NO_COMPANY;
  }
  const cards = Array.isArray(company.cardLast4s) ? company.cardLast4s.filter((card) => typeof card === 'string' && LAST_FOUR.test(card)) : [];
  return { name: typeof company.name === 'string' && company.name.trim() !== '' ? company.name : null, cards };
}

function isOtherCard({ values }: InboxReceipt, { line }: OpenLine, { cards }: CompanyFacts): boolean {
  const known = [...cards, ...cardDigitsOf(line.description)];
  const card = values.cardLast4 ?? null;
  return card !== null && known.length > 0 && !known.includes(card);
}

/** Why a receipt is not the company's cost: billed to someone else or paid by another card; null when nothing says so. */
export function companyDoubt(receipt: InboxReceipt, line: OpenLine, company: CompanyFacts): SuggestionReason | null {
  const billedTo = receipt.values.billedTo ?? null;
  if (billedTo !== null && company.name !== null && !isCompanyName(billedTo, company.name)) {
    return SuggestionReason.BilledToSomeoneElse;
  }
  return isOtherCard(receipt, line, company) ? SuggestionReason.PaidWithAnotherCard : null;
}
