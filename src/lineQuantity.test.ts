import { describe, expect, it } from 'vitest';

import { quantityFields, quantityOf } from './lineQuantity';

describe('quantityOf', () => {
  it('with a line that has qty and unit price, returns them', () => {
    const line = { description: 'Support', amount: '200.00', qty: '2', unitPrice: '100.00' };

    const quantity = quantityOf(line);

    expect(quantity).toEqual({ qty: '2', unitPrice: '100.00' });
  });

  it('with an old line that has only an amount, reads it as one times the amount', () => {
    const line = { description: 'Support', amount: '200.00' };

    const quantity = quantityOf(line);

    expect(quantity).toEqual({ qty: '1', unitPrice: '200.00' });
  });

  it('with a qty but no unit price, reads it as one times the amount', () => {
    const line = { description: 'Support', amount: '200.00', qty: '2' };

    const quantity = quantityOf(line);

    expect(quantity).toEqual({ qty: '1', unitPrice: '200.00' });
  });
});

describe('quantityFields', () => {
  it('with no qty or unit price, returns no keys', () => {
    const line = { description: 'Support', cents: 20000 };

    const fields = quantityFields(line);

    expect(fields).toEqual({});
  });
});
