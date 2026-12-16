import { describe, expect, it } from 'vitest';

import { createMemoryStorage } from '../memoryStorage';
import type { InvoiceStorage } from '../storage';
import { cardLine, filesOf, incoming, mailOf, NOW, readValues, storageWith } from '../testing/inboxFixtures';
import { MAIN_ACCOUNT, saveLines } from '../testing/yearPackFixtures';
import { addInboxFiles, removeInboxReceipt } from './inbox';
import { undoReceiptLink } from './matching';
import type { AddedReceipt, IncomingFile } from './receipt';
import { listInbox } from './receiptStore';
import { ReceiptState } from './ReceiptState';
import { SuggestionReason } from './SuggestionReason';

const L1 = cardLine('L1', '2026-11-15');
const LATER = { now: (): Date => new Date('2026-12-01T08:00:00Z') };
const BY_HAND = incoming('a.pdf');
const BY_MAIL = incoming('a.pdf', {}, mailOf('m1', '1'));

async function addOne(storage: InvoiceStorage, file: IncomingFile): Promise<string> {
  return (await addInboxFiles(storage, [file], NOW)).added[0]?.receipt.id ?? '';
}

async function withRemoved(file: IncomingFile): Promise<InvoiceStorage> {
  const storage = createMemoryStorage();
  await removeInboxReceipt(storage, await addOne(storage, file));
  return storage;
}

function outcomes(added: AddedReceipt[]): unknown[] {
  return added.map(({ isNew, isBroughtBack, receipt }) => ({ isNew, isBroughtBack, state: receipt.state }));
}

describe('addInboxFiles after a removal', () => {
  it.each([['by hand', BY_HAND], ['by mail', BY_MAIL]])('with a receipt first added %s and its file added by hand, brings it back as it was stored', async (_route, first) => {
    const storage = createMemoryStorage();
    const id = await addOne(storage, first);
    const before = await filesOf(storage);
    await removeInboxReceipt(storage, id);

    const { added } = await addInboxFiles(storage, [{ ...BY_HAND, name: 'copy.png', values: readValues({ amountCents: 999, supplier: 'Other Shop' }) }], LATER);

    expect({ added: outcomes(added), files: await filesOf(storage) }).toEqual({ added: [{ isNew: false, isBroughtBack: true, state: ReceiptState.Waiting }], files: before });
  });

  it('with a new file and one still waiting, says neither was brought back', async () => {
    const storage = createMemoryStorage();
    await addOne(storage, BY_HAND);

    const { added } = await addInboxFiles(storage, [BY_HAND, incoming('b.pdf')], NOW);

    expect(outcomes(added)).toEqual([{ isNew: false, isBroughtBack: false, state: ReceiptState.Waiting }, { isNew: true, isBroughtBack: false, state: ReceiptState.Waiting }]);
  });

  it.each([
    ['the same mail part', BY_MAIL, BY_MAIL], ['the same part with other bytes', BY_MAIL, incoming('b.pdf', {}, mailOf('m1', '1'))],
    ['the same bytes in another mail', BY_MAIL, { ...BY_MAIL, mail: mailOf('m2', '1') }], ['the bytes of a file added by hand', BY_HAND, BY_MAIL],
  ])('AC-11 with %s arriving by mail, stays removed', async (_case, first, again) => {
    const storage = await withRemoved(first);
    const before = await filesOf(storage);

    const { added } = await addInboxFiles(storage, [again], LATER);

    expect({ added: outcomes(added), files: await filesOf(storage) }).toEqual({ added: [{ isNew: false, isBroughtBack: false, state: ReceiptState.Removed }], files: before });
  });

  it('with a linked receipt added by hand again, changes no file', async () => {
    const storage = await storageWith([L1]);
    await addOne(storage, BY_HAND);
    const before = await filesOf(storage);

    const { added } = await addInboxFiles(storage, [BY_HAND], LATER);

    expect({ added: outcomes(added), files: await filesOf(storage) }).toEqual({ added: [{ isNew: false, isBroughtBack: false, state: ReceiptState.Linked }], files: before });
  });

  it('AC-16 with a pair undone before the removal, suggests the line and does not link it', async () => {
    const storage = await storageWith([L1]);
    const id = await addOne(storage, BY_HAND);
    await undoReceiptLink(storage, id);
    await removeInboxReceipt(storage, id);

    const { added, matching } = await addInboxFiles(storage, [BY_HAND], LATER);

    expect({ added: outcomes(added), undone: added[0]?.receipt.undoneLines, reasons: matching.suggestions.map(({ lines }) => lines.map(({ reason }) => reason)) }).toEqual({
      added: [{ isNew: false, isBroughtBack: true, state: ReceiptState.Waiting }], undone: [{ account: MAIN_ACCOUNT, key: 'L1' }], reasons: [[SuggestionReason.Undone]],
    });
  });

  it('with a sure bank line imported since the removal, brings it back and links it', async () => {
    const storage = await withRemoved(BY_HAND);
    await saveLines(storage, MAIN_ACCOUNT, [L1]);

    const { added } = await addInboxFiles(storage, [BY_HAND], LATER);

    expect(outcomes(added)).toEqual([{ isNew: false, isBroughtBack: true, state: ReceiptState.Linked }]);
  });

  it('with the file chosen twice in one go, brings it back once', async () => {
    const storage = await withRemoved(BY_HAND);

    const { added } = await addInboxFiles(storage, [BY_HAND, BY_HAND], LATER);

    expect(outcomes(added)).toEqual([{ isNew: false, isBroughtBack: true, state: ReceiptState.Waiting }, { isNew: false, isBroughtBack: false, state: ReceiptState.Waiting }]);
  });

  it('with a mail copy before two hand copies in one go, brings it back once and returns the one receipt now waiting', async () => {
    const storage = await withRemoved(BY_HAND);

    const { added } = await addInboxFiles(storage, [BY_MAIL, BY_HAND, BY_HAND], LATER);

    expect({ added: outcomes(added), count: (await listInbox(storage)).receipts.length })
      .toEqual({ added: [false, true, false].map((isBroughtBack) => ({ isNew: false, isBroughtBack, state: ReceiptState.Waiting })), count: 1 });
  });
});
