import { describe, expect, it } from 'vitest';

import { COMPANY_NAME, companyStorage } from '../testing/companyFixtures';
import { cardLine, incoming, NOW } from '../testing/inboxFixtures';
import { addInboxFiles } from './inbox';
import type { AddedFiles } from './receipt';
import { SuggestionReason } from './SuggestionReason';

const L1 = cardLine('L1', '2026-11-15');

function outcome({ matching }: AddedFiles): object {
  return { linked: matching.linked.length, reasons: matching.suggestions.flatMap(({ lines }) => lines.map(({ reason }) => reason)) };
}

describe('addInboxFiles with a receipt billed to someone else', () => {
  it('AC-01 with a person named where the company should be, links nothing and says it is billed to someone else', async () => {
    const storage = await companyStorage([L1]);

    const added = await addInboxFiles(storage, [incoming('a.pdf', { billedTo: 'DEMETRIOS LOIZIDES' })], NOW);

    expect(outcome(added)).toEqual({ linked: 0, reasons: [SuggestionReason.BilledToSomeoneElse] });
  });
});

describe('addInboxFiles with a receipt billed to the company', () => {
  it.each(['Acme Trading Ltd', 'ACME TRADING LIMITED', 'Acme Trading, Ltd.', COMPANY_NAME])('AC-03 with the company written as %s, links it', async (billedTo) => {
    const storage = await companyStorage([L1]);

    const added = await addInboxFiles(storage, [incoming('a.pdf', { billedTo })], NOW);

    expect(outcome(added)).toEqual({ linked: 1, reasons: [] });
  });

  it('AC-04 with no billed-to name read, links it as before', async () => {
    const storage = await companyStorage([L1]);

    const added = await addInboxFiles(storage, [incoming('a.pdf', { billedTo: null })], NOW);

    expect(outcome(added)).toEqual({ linked: 1, reasons: [] });
  });

  it('AC-04 with no company profile in the folder, links a receipt billed to anyone as before', async () => {
    const storage = await companyStorage([L1]);
    await storage.remove('company.json');

    const added = await addInboxFiles(storage, [incoming('a.pdf', { billedTo: 'DEMETRIOS LOIZIDES' })], NOW);

    expect(outcome(added)).toEqual({ linked: 1, reasons: [] });
  });
});
