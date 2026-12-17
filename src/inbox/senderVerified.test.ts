import { describe, expect, it } from 'vitest';

import { toJson } from '../folder';
import { cardLine, incoming, mailOf, NOW, storageWith } from '../testing/inboxFixtures';
import { MAIN_ACCOUNT } from '../testing/yearPackFixtures';
import { addInboxFiles } from './inbox';
import { LinkedBy } from './LinkedBy';
import { linkReceipt } from './matching';
import type { InboxReceipt, ReceiptMail } from './receipt';
import { ReceiptRoute } from './ReceiptRoute';
import { listInbox, readInboxReceipt } from './receiptStore';
import { ReceiptState } from './ReceiptState';
import { isSenderVerified } from './senderVerified';
import { SuggestionReason } from './SuggestionReason';

const L1 = cardLine('L1', '2026-11-15');

function mailFrom(senderVerified: boolean | undefined): ReceiptMail {
  return senderVerified === undefined ? mailOf('m1', '1') : { ...mailOf('m1', '1'), senderVerified };
}

describe('runMatching with the sender of the mail', () => {
  it('with a sender not verified and one sure line, leaves the receipt waiting and suggests the line as fitting', async () => {
    const storage = await storageWith([L1]);
    const expected = { linked: [], state: ReceiptState.Waiting, suggested: [[`L1 ${SuggestionReason.Fits}`]], senderVerified: false };

    const { matching } = await addInboxFiles(storage, [incoming('a.pdf', {}, mailFrom(false))], NOW);

    const [receipt] = (await listInbox(storage)).receipts;
    expect({
      linked: matching.linked, state: receipt?.state,
      suggested: matching.suggestions.map(({ lines }) => lines.map(({ line, reason }) => `${line.key} ${reason}`)), senderVerified: receipt?.source.mail?.senderVerified,
    }).toEqual(expected);
  });

  it.each([['verified', true], ['without the flag', undefined]])('with a sender %s and one sure line, links it by the app', async (_case, flag) => {
    const storage = await storageWith([L1]);
    const expected = { linked: ['L1'], state: ReceiptState.Linked, by: LinkedBy.App };

    const { matching } = await addInboxFiles(storage, [incoming('a.pdf', {}, mailFrom(flag))], NOW);

    const [receipt] = (await listInbox(storage)).receipts;
    expect({ linked: matching.linked.map(({ link }) => link?.key), state: receipt?.state, by: receipt?.link?.by }).toEqual(expected);
  });
});

describe('linkReceipt with a sender not verified', () => {
  it('with the line picked by hand, links it by the owner', async () => {
    const storage = await storageWith([L1]);
    const { added: [added] } = await addInboxFiles(storage, [incoming('a.pdf', {}, mailFrom(false))], NOW);
    const expected = { state: ReceiptState.Linked, by: LinkedBy.Owner, key: 'L1' };

    const linked = await linkReceipt(storage, added?.receipt.id ?? '', { account: MAIN_ACCOUNT, key: 'L1' });

    expect({ state: linked.state, by: linked.link?.by, key: linked.link?.key }).toEqual(expected);
  });
});

describe('isSenderVerified', () => {
  it.each([[false, false], [true, true], [undefined, true]])('with the flag %s, returns %s', (flag, expected) => {
    const receipt = { source: { route: ReceiptRoute.Mail, mail: mailFrom(flag) } } as InboxReceipt;

    const verified = isSenderVerified(receipt);

    expect(verified).toBe(expected);
  });

  it('with a receipt added by file, returns true', () => {
    const receipt = { source: { route: ReceiptRoute.File, mail: null } } as InboxReceipt;

    const verified = isSenderVerified(receipt);

    expect(verified).toBe(true);
  });
});

describe('readInboxReceipt with a record written by 0.28.0', () => {
  it('with a mail that has no sender flag, reads it back unchanged and as verified', async () => {
    const storage = await storageWith([]);
    const stored: InboxReceipt = {
      id: 'old1', state: ReceiptState.Waiting, addedAt: '2026-11-20T09:30:00.000Z', source: { route: ReceiptRoute.Mail, mail: mailOf('m1', '1') },
      fileName: 'a.pdf', file: 'inbox/old1/original.pdf', values: incoming('a.pdf').values, link: null, undoneLines: [],
    };
    await storage.replace('inbox/old1/receipt.json', toJson(stored));

    const read = await readInboxReceipt(storage, 'old1');

    expect({ read, hasFlag: 'senderVerified' in (read.source.mail ?? {}), verified: isSenderVerified(read) }).toEqual({ read: stored, hasFlag: false, verified: true });
  });
});
