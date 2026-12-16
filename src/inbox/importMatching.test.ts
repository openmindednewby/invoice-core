import { describe, expect, it } from 'vitest';

import { parseBocRows } from '../bank/bocExport';
import { importStatement } from '../bank/importLedger';
import { createMemoryStorage } from '../memoryStorage';
import { bocRows, TEST_ACCOUNT } from '../testing/bankFixtures';
import { incoming, NOW } from '../testing/inboxFixtures';
import { addInboxFiles } from './inbox';

const OPTIONS = { fileName: 'a.xlsx', bytes: null, directors: [] };

describe('importStatement with an inbox', () => {
  it('AC-17 with a receipt that came before the bank file, links it to the new line and returns the linked line', async () => {
    const storage = createMemoryStorage();
    const before = await addInboxFiles(storage, [incoming('coffee.pdf', { date: '2026-10-09' })], NOW);

    const result = await importStatement(storage, parseBocRows(bocRows()), OPTIONS);

    const key = `${TEST_ACCOUNT}:BR0000000002`;
    expect({
      before: before.matching.linked.length, linked: result.matching?.linked.map(({ link }) => [link?.account, link?.key]), added: result.added,
      proven: result.lines.filter(({ proof }) => proof !== null).map((line) => [line.key, line.proof?.ref]),
    }).toEqual({ before: 0, linked: [[TEST_ACCOUNT, key]], added: 5, proven: [[key, 'expenses/2026/2026-10-09-example']] });
  });
});
