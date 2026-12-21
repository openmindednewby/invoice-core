import { describe, expect, it } from 'vitest';

import { ledgerPath } from '../bank/bankPaths';
import { readLedger } from '../bank/ledgerStore';
import type { InvoiceStorage } from '../storage';
import { cardLine, incoming, mailOf, NOW, storageWith } from '../testing/inboxFixtures';
import { MAIN_ACCOUNT } from '../testing/yearPackFixtures';
import { addInboxFiles, moveBackReceipt, setAsideReceipt } from './inbox';
import { matchReceipts } from './matching';
import { ReceiptState } from './ReceiptState';
import { readInboxReceipt } from './receiptStore';

const L1 = cardLine('L1', '2026-11-15');

interface SetAside {
  storage: InvoiceStorage;
  id: string;
}

async function setAsideWithLine(): Promise<SetAside> {
  const storage = await storageWith([]);
  const { added } = await addInboxFiles(storage, [incoming('a.pdf', {}, mailOf('m1', '2'))], NOW);
  const id = added[0]?.receipt.id ?? '';
  await setAsideReceipt(storage, id);
  await storage.replace(ledgerPath(MAIN_ACCOUNT), JSON.stringify([L1]));
  return { storage, id };
}

describe('matchReceipts with a set-aside receipt', () => {
  it('AC-07 with a line it fits, never links or suggests it', async () => {
    const { storage } = await setAsideWithLine();

    const result = await matchReceipts(storage);

    expect({ linked: result.linked.length, suggestions: result.suggestions.length, proof: (await readLedger(storage, MAIN_ACCOUNT))[0]?.proof }).toEqual({ linked: 0, suggestions: 0, proof: null });
  });

  it('AC-07 with the same mail collected again, keeps it set aside', async () => {
    const { storage } = await setAsideWithLine();

    const { added } = await addInboxFiles(storage, [incoming('a.pdf', {}, mailOf('m1', '2'))], NOW);

    expect({ state: added[0]?.receipt.state, isNew: added[0]?.isNew }).toEqual({ state: ReceiptState.SetAside, isNew: false });
  });
});

describe('moveBackReceipt', () => {
  it('AC-07 with a set-aside receipt, makes it waiting so the next matching links it', async () => {
    const { storage, id } = await setAsideWithLine();
    await moveBackReceipt(storage, id);

    const result = await matchReceipts(storage);

    expect({ linked: result.linked.map((receipt) => receipt.id), state: (await readInboxReceipt(storage, id)).state }).toEqual({ linked: [id], state: ReceiptState.Linked });
  });
});
