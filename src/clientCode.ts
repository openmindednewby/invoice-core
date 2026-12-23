import { readJsonFile } from './folder';
import type { InvoiceStorage } from './storage';
import type { Client, FieldError } from './types';

export const CLIENT_CODE = /^[A-Z][A-Z0-9]{2,5}$/;
export const CLIENT_CODE_MESSAGE = 'must be 3 to 6 capital letters or digits, starting with a letter';

const CODE_LENGTH = 3;
const MAX_CODE_LENGTH = 6;
const INITIALS_FROM_WORDS = 3;
const CLIENT_FILE = /^([\w-]+)\.json$/;
const LEADING_DIGITS = /^\d+/;
const COMBINING_MARKS = /[\u0300-\u036f]/g;
const NOT_CODE_CHARS = /[^A-Z0-9]+/;
const LEGAL_SUFFIXES = new Set(['LTD', 'LIMITED', 'SA', 'INC', 'LLC', 'PLC', 'GMBH', 'BV', 'AG', 'CO', 'CORP']);

/** Whether a client code has 3 to 6 capital letters or digits and starts with a letter. */
export function isValidClientCode(code: string): boolean {
  return CLIENT_CODE.test(code);
}

function nameWords(name: string): string[] {
  return name.normalize('NFD').replace(COMBINING_MARKS, '').toUpperCase().split(NOT_CODE_CHARS)
    .filter((word) => word.length > 1 && !LEGAL_SUFFIXES.has(word));
}

/** Suggests a client code from a client name, such as ACM for Acme S.A.; empty when the name has no usable letters. */
export function suggestClientCode(name: string): string {
  const words = nameWords(name);
  const joined = words.length >= INITIALS_FROM_WORDS
    ? words.map((word) => word.replace(LEADING_DIGITS, '').charAt(0)).join('').slice(0, MAX_CODE_LENGTH)
    : words.join('').replace(LEADING_DIGITS, '').slice(0, CODE_LENGTH);
  return isValidClientCode(joined) ? joined : '';
}

async function clientWithCode(storage: InvoiceStorage, clientId: string, code: string): Promise<string | null> {
  const ids = (await storage.list('clients')).flatMap((name) => CLIENT_FILE.exec(name)?.[1] ?? []).filter((id) => id !== clientId);
  for (const id of ids) {
    const other = await readJsonFile<Client>(storage, `clients/${id}.json`, 'client').catch(() => null);
    if (other?.code?.toUpperCase() === code) {
      return id;
    }
  }
  return null;
}

/** Checks a client code before the client is saved: its shape, and that no other client has it. No code is fine. */
export async function clientCodeErrors(storage: InvoiceStorage, clientId: string, code: string | undefined): Promise<FieldError[]> {
  const wanted = (code ?? '').trim().toUpperCase();
  if (wanted === '') {
    return [];
  }
  if (!isValidClientCode(wanted)) {
    return [{ path: 'client.code', message: CLIENT_CODE_MESSAGE }];
  }
  const owner = await clientWithCode(storage, clientId, wanted);
  return owner === null ? [] : [{ path: 'client.code', message: `${wanted} is already used by client ${owner}` }];
}
