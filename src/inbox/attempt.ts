import { InvoiceError } from '../types';
import type { FieldError } from '../types';

export interface Attempt<T> {
  value: T | null;
  errors: FieldError[];
}

/** Runs work and returns the field errors it was refused with; a storage failure is thrown on. */
export async function attempt<T>(work: () => Promise<T>): Promise<Attempt<T>> {
  try {
    return { value: await work(), errors: [] };
  } catch (error) {
    if (error instanceof InvoiceError) {
      return { value: null, errors: error.errors };
    }
    throw error;
  }
}
