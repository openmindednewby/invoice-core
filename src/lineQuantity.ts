import type { InvoiceLine } from './types';

export interface LineQuantity { qty: string; unitPrice: string; }

type QuantitySource = Partial<LineQuantity>;

/** The qty and unit price a line was written with; an older line without both reads as one times its amount. */
export function quantityOf(line: InvoiceLine): LineQuantity {
  if (line.qty !== undefined && line.unitPrice !== undefined) {
    return { qty: line.qty, unitPrice: line.unitPrice };
  }
  return { qty: '1', unitPrice: line.amount };
}

/** Only the qty and unit price keys a line actually has, ready to spread onto a copy of it. */
export function quantityFields(line: QuantitySource): QuantitySource {
  return { ...(line.qty === undefined ? {} : { qty: line.qty }), ...(line.unitPrice === undefined ? {} : { unitPrice: line.unitPrice }) };
}
