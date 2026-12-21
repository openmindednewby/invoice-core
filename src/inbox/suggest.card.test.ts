import { describe, expect, it } from 'vitest';

import { COMPANY_CARD, companyStorage, OTHER_CARD } from '../testing/companyFixtures';
import { cardLine, incoming, NOW } from '../testing/inboxFixtures';
import { cardDigitsOf } from './companyFit';
import { addInboxFiles } from './inbox';
import type { AddedFiles } from './receipt';
import { SuggestionReason } from './SuggestionReason';

const L1 = cardLine('L1', '2026-11-15');

function outcome({ matching }: AddedFiles): object {
  return { linked: matching.linked.length, reasons: matching.suggestions.flatMap(({ lines }) => lines.map(({ reason }) => reason)) };
}

describe('addInboxFiles with a receipt paid by another card', () => {
  it('AC-02 with card digits that are not a company card, links nothing and says another card paid', async () => {
    const storage = await companyStorage([L1], [COMPANY_CARD]);

    const added = await addInboxFiles(storage, [incoming('a.pdf', { cardLast4: OTHER_CARD })], NOW);

    expect(outcome(added)).toEqual({ linked: 0, reasons: [SuggestionReason.PaidWithAnotherCard] });
  });

  it('AC-02 with no cards in Settings and other digits in the bank text, links nothing and says another card paid', async () => {
    const storage = await companyStorage([cardLine('L1', '2026-11-15', -700, { description: `SAMPLE SHOP LTD XXXX${COMPANY_CARD}` })]);

    const added = await addInboxFiles(storage, [incoming('a.pdf', { cardLast4: OTHER_CARD })], NOW);

    expect(outcome(added)).toEqual({ linked: 0, reasons: [SuggestionReason.PaidWithAnotherCard] });
  });
});

describe('addInboxFiles with a receipt paid by a company card', () => {
  it('AC-03 with the company card digits, links it', async () => {
    const storage = await companyStorage([L1], [COMPANY_CARD]);

    const added = await addInboxFiles(storage, [incoming('a.pdf', { cardLast4: COMPANY_CARD })], NOW);

    expect(outcome(added)).toEqual({ linked: 1, reasons: [] });
  });

  it('AC-04 with no card digits read, links it as before', async () => {
    const storage = await companyStorage([L1], [COMPANY_CARD]);

    const added = await addInboxFiles(storage, [incoming('a.pdf', { cardLast4: null })], NOW);

    expect(outcome(added)).toEqual({ linked: 1, reasons: [] });
  });

  it('AC-04 with card digits but no company card known anywhere, links it as before', async () => {
    const storage = await companyStorage([L1]);

    const added = await addInboxFiles(storage, [incoming('a.pdf', { cardLast4: OTHER_CARD })], NOW);

    expect(outcome(added)).toEqual({ linked: 1, reasons: [] });
  });
});

describe('cardDigitsOf', () => {
  it.each([['PURCHASE *6584 SHOP', ['6584']], ['XXXX6584 SHOP', ['6584']], ['Card 6584 shop', ['6584']], ['SHOP 2026-11-15 REF 123456', []]])('with %s, reads %j', (text, digits) => {
    const read = cardDigitsOf(text);

    expect(read).toEqual(digits);
  });
});
