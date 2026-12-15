import { describe, expect, it } from 'vitest';

import { resolveLayout } from './layouts';
import { checkRequest } from './parties';
import { buildPdfDefinition } from './pdfDefinition';
import { clientShape } from './schema';
import { makeStorage, REQUEST } from './testing/fixtures';
import { buildInvoiceView } from './view';

const PERIOD_LABEL = 'Period / Περίοδος';

async function pdfText(layoutName: string, client: object): Promise<string> {
  const storage = makeStorage({}, client);
  const parties = await checkRequest(storage, REQUEST);
  const layout = await resolveLayout(storage, layoutName);
  const view = buildInvoiceView({ request: REQUEST, number: '2030-001', parties });
  return JSON.stringify(buildPdfDefinition(view, layout));
}

describe('client periodShownEnabled INV-NOPERIOD-1', () => {
  it.each(['standard', 'classic'])('%s layout leaves out the period row when false', async (layoutName) => {
    const text = await pdfText(layoutName, { periodShownEnabled: false });

    expect(text).not.toContain(PERIOD_LABEL);
  });

  it.each(['standard', 'classic'])('%s layout prints the period row when the setting is absent', async (layoutName) => {
    const text = await pdfText(layoutName, {});

    expect(text).toContain(PERIOD_LABEL);
  });

  it('client file with a non-boolean periodShownEnabled is refused', () => {
    const errors = clientShape({ name: 'A', vatNumber: 'V', vatRule: 'r', description: 'd', addressLines: [], taxLines: [], paymentTermsDays: null, periodShownEnabled: 'no' });

    expect(errors.map((error) => error.path)).toContain('client.periodShownEnabled');
  });
});
