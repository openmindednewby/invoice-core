import { describe, expect, it } from 'vitest';

import { createMemoryStorage } from '../memoryStorage';
import { cardLine, filesOf, incoming, mailOf, NOTHING_READ, NOW, readValues, stoppingAt, storageWith } from '../testing/inboxFixtures';
import { addDownloadMail, addInboxFiles, closeDownload, removeInboxReceipt, saveReceiptValues } from './inbox';
import { undoReceiptLink } from './matching';
import { ReceiptRoute } from './ReceiptRoute';
import { listInbox } from './receiptStore';
import { ReceiptState } from './ReceiptState';

describe('addInboxFiles', () => {
  it('AC-10 with a photo, keeps its exact bytes in the folder and lists it as waiting with its route, time and values', async () => {
    const storage = createMemoryStorage();
    const bytes = new Uint8Array([0xff, 0xd8, 0x00, 0x80, 0x0a]);

    const { added } = await addInboxFiles(storage, [{ ...incoming('till.JPG'), bytes }], NOW);

    const { receipts } = await listInbox(storage);
    expect({ isNew: added[0]?.isNew, count: receipts.length, stored: await storage.readBytes(receipts[0]?.file ?? ''), receipt: receipts[0] }).toMatchObject({
      isNew: true, count: 1, stored: bytes,
      receipt: { state: ReceiptState.Waiting, fileName: 'till.JPG', addedAt: '2026-11-20T09:30:00.000Z', source: { route: ReceiptRoute.File, mail: null }, values: readValues() },
    });
  });

  it('AC-10 with a file that is no PDF or photo among others, refuses by name and stores none', async () => {
    const storage = createMemoryStorage();

    const adding = addInboxFiles(storage, [incoming('a.pdf'), incoming('notes.txt')], NOW);

    await expect(adding).rejects.toThrow('notes.txt is not a PDF, PNG or JPG');
    expect(await filesOf(storage)).toEqual({});
  });

  it('AC-10 with an empty file, refuses it', async () => {
    const storage = createMemoryStorage();

    const adding = addInboxFiles(storage, [{ ...incoming('a.pdf'), bytes: new Uint8Array() }], NOW);

    await expect(adding).rejects.toThrow('a.pdf is empty');
  });

  it('AC-11 with the same bytes by file and by mail, adds them once', async () => {
    const storage = createMemoryStorage();
    await addInboxFiles(storage, [incoming('a.pdf')], NOW);

    const { added } = await addInboxFiles(storage, [{ ...incoming('b.pdf', {}, mailOf('m1', '1')), bytes: incoming('a.pdf').bytes }], NOW);

    expect({ isNew: added[0]?.isNew, names: (await listInbox(storage)).receipts.map(({ fileName }) => fileName) }).toEqual({ isNew: false, names: ['a.pdf'] });
  });

  it('AC-11 with the same mail part and other bytes, adds it once; another part of that mail is new', async () => {
    const storage = createMemoryStorage();
    await addInboxFiles(storage, [incoming('a.pdf', {}, mailOf('m1', '1'))], NOW);

    const { added } = await addInboxFiles(storage, [incoming('b.pdf', {}, mailOf('m1', '1')), incoming('c.pdf', {}, mailOf('m1', '2'))], NOW);

    expect(added.map(({ isNew, receipt }) => [isNew, receipt.fileName])).toEqual([[false, 'a.pdf'], [true, 'c.pdf']]);
  });

  it('AC-11 with two attachments of one mail that have no part id, keeps both and drops only the same bytes', async () => {
    const storage = createMemoryStorage();
    const mail = mailOf('m1', null);

    const { added } = await addInboxFiles(storage, [incoming('a.pdf', {}, mail), incoming('b.pdf', {}, mail), incoming('a.pdf', {}, mail)], NOW);

    expect(added.map(({ isNew, receipt }) => [isNew, receipt.fileName])).toEqual([[true, 'a.pdf'], [true, 'b.pdf'], [false, 'a.pdf']]);
  });

  it('AC-11 with a linked and a removed receipt arriving by mail, adds neither again', async () => {
    const storage = await storageWith([cardLine('L1', '2026-11-15')]);
    await addInboxFiles(storage, [incoming('linked.pdf')], NOW);
    const second = await addInboxFiles(storage, [incoming('removed.pdf', { amountCents: 900 })], NOW);
    await removeInboxReceipt(storage, second.added[0]?.receipt.id ?? '');

    const { added } = await addInboxFiles(storage, [incoming('linked.pdf', {}, mailOf('m1', '1')), incoming('removed.pdf', {}, mailOf('m1', '2'))], NOW);

    expect(added.map(({ isNew, receipt }) => [isNew, receipt.state])).toEqual([[false, ReceiptState.Linked], [false, ReceiptState.Removed]]);
  });

  it('AC-11 with a stop between the file and its record, adds it once when tried again', async () => {
    const storage = createMemoryStorage();
    const stopped = await addInboxFiles(stoppingAt(storage, 2), [incoming('a.pdf')], NOW).then(() => false, () => true);

    const { added } = await addInboxFiles(storage, [incoming('a.pdf')], NOW);

    expect({ stopped, isNew: added[0]?.isNew, count: (await listInbox(storage)).receipts.length }).toEqual({ stopped: true, isNew: true, count: 1 });
  });

  it('AC-10 with matching that fails after the file is stored, returns the receipt and the failure', async () => {
    const storage = createMemoryStorage();
    const failing = { ...storage, list: (dir: string): Promise<string[]> => (dir === 'bank' ? Promise.reject(new Error('disk gone')) : storage.list(dir)) };

    const { added, matching } = await addInboxFiles(failing, [incoming('a.pdf')], NOW);

    expect({ isNew: added[0]?.isNew, stored: (await listInbox(storage)).receipts.length, problems: matching.problems })
      .toEqual({ isNew: true, stored: 1, problems: [{ receiptId: null, errors: [{ path: 'matching', message: 'disk gone' }] }] });
  });

  it('AC-13 with nothing read, stores every value as absent', async () => {
    const storage = createMemoryStorage();

    await addInboxFiles(storage, [{ ...incoming('blurred.png'), values: NOTHING_READ }], NOW);

    expect((await listInbox(storage)).receipts.map(({ state, values }) => ({ state, values }))).toEqual([{ state: ReceiptState.Waiting, values: NOTHING_READ }]);
  });

  it('AC-13 with a date that does not exist, refuses instead of storing it', async () => {
    const storage = createMemoryStorage();

    const adding = addInboxFiles(storage, [incoming('a.pdf', { date: '2026-02-30' })], NOW);

    await expect(adding).rejects.toThrow('date: must be a real date as YYYY-MM-DD');
  });
});

describe('saveReceiptValues', () => {
  it('AC-13 with values typed by the owner, replaces the absent ones and keeps blank text absent', async () => {
    const storage = createMemoryStorage();
    const { added } = await addInboxFiles(storage, [{ ...incoming('blurred.png'), values: NOTHING_READ }], NOW);

    const saved = await saveReceiptValues(storage, added[0]?.receipt.id ?? '', { ...NOTHING_READ, date: '2026-11-14', amountCents: 700, supplier: ' ' });

    expect({ saved: saved.values, stored: (await listInbox(storage)).receipts[0]?.values })
      .toEqual({ saved: { ...NOTHING_READ, date: '2026-11-14', amountCents: 700 }, stored: { ...NOTHING_READ, date: '2026-11-14', amountCents: 700 } });
  });
});

describe('addDownloadMail', () => {
  it('AC-22 with a supplier mail without a file, lists sender, subject and date to download, once', async () => {
    const storage = createMemoryStorage();
    await addDownloadMail(storage, mailOf('m9', null), NOW);

    const again = await addDownloadMail(storage, mailOf('m9', null), NOW);

    expect({ isNew: again.isNew, receipts: (await listInbox(storage)).receipts.map(({ state, file, source }) => ({ state, file, mail: source.mail })) })
      .toEqual({ isNew: false, receipts: [{ state: ReceiptState.ToDownload, file: null, mail: mailOf('m9', null) }] });
  });

  it('AC-22 with a closed mail collected again, keeps it closed', async () => {
    const storage = createMemoryStorage();
    const { receipt } = await addDownloadMail(storage, mailOf('m9', null), NOW);
    await closeDownload(storage, receipt.id);

    await addDownloadMail(storage, mailOf('m9', null), NOW);

    expect((await listInbox(storage)).receipts.map(({ state }) => state)).toEqual([ReceiptState.Closed]);
  });
});

describe('removeInboxReceipt', () => {
  it('AC-11 with a linked receipt, refuses until the link is undone', async () => {
    const storage = await storageWith([cardLine('L1', '2026-11-15')]);
    const { added } = await addInboxFiles(storage, [incoming('a.pdf')], NOW);
    const id = added[0]?.receipt.id ?? '';

    const refused = removeInboxReceipt(storage, id);

    await expect(refused).rejects.toThrow('receipt: is linked, not waiting');
    await undoReceiptLink(storage, id);
    expect((await removeInboxReceipt(storage, id)).state).toBe(ReceiptState.Removed);
  });
});

describe('listInbox', () => {
  it.each(['values', 'source', 'undoneLines'])('with a record whose %s is null, lists it as broken', async (field) => {
    const storage = createMemoryStorage();
    const { added } = await addInboxFiles(storage, [incoming('a.pdf')], NOW);
    const id = added[0]?.receipt.id ?? '';
    const record = JSON.parse(String(await storage.readText(`inbox/${id}/receipt.json`))) as object;
    await storage.replace(`inbox/${id}/receipt.json`, JSON.stringify({ ...record, [field]: null }));

    const listed = await listInbox(storage);

    expect(listed).toEqual({ receipts: [], broken: [`inbox/${id}`] });
  });

  it('with a linked record that holds no link, lists it as broken', async () => {
    const storage = createMemoryStorage();
    const { added } = await addInboxFiles(storage, [incoming('a.pdf')], NOW);
    const id = added[0]?.receipt.id ?? '';
    await storage.replace(`inbox/${id}/receipt.json`, JSON.stringify({ ...added[0]?.receipt, state: ReceiptState.Linked }));

    const listed = await listInbox(storage);

    expect(listed).toEqual({ receipts: [], broken: [`inbox/${id}`] });
  });

  it('with a damaged record, names its folder and still lists the others', async () => {
    const storage = createMemoryStorage({ 'inbox/bad/receipt.json': '{', 'inbox/desktop.ini': 'x' });
    const { matching } = await addInboxFiles(storage, [incoming('a.pdf')], NOW);

    const { receipts, broken } = await listInbox(storage);

    expect({ names: receipts.map(({ fileName }) => fileName), broken, problems: matching.problems })
      .toEqual({ names: ['a.pdf'], broken: ['inbox/bad'], problems: [{ receiptId: 'bad', errors: [{ path: 'receipt', message: 'cannot be read: inbox/bad' }] }] });
  });
});
