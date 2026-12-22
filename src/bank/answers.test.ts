import { describe, expect, it } from 'vitest';

import { createMemoryStorage } from '../memoryStorage';
import { bocRows, FIXTURE_LINES, TEST_ACCOUNT } from '../testing/bankFixtures';
import { AnswerScope } from './AnswerScope';
import { answerCoverage, answerLine, lastAnswerOf, undoAnswer } from './answers';
import { PAYEE_RULES_JSON } from './bankPaths';
import { parseBocRows } from './bocExport';
import { setLineKind } from './classify';
import { importStatement, readLedger } from './importLedger';
import { LineKind } from './LineKind';
import { readPayeeRules, upsertPayeeRule } from './payeeRules';
import { proofMissing } from './proof';
import { RuleProof } from './RuleProof';

const CAFE = 'EXAMPLE CAFE LTD';
const CAFE_ROW = FIXTURE_LINES[3] as (typeof FIXTURE_LINES)[number];
const SECOND_CAFE = { ...CAFE_ROW, date: '2026-10-11', bankReference: 'BR0000000010' };
const LATER_CAFE = { ...CAFE_ROW, date: '2026-11-09', bankReference: 'BR0000000009' };
const NOVEMBER = '01/11/2026 - 30/11/2026';

type Storage = ReturnType<typeof createMemoryStorage>;

async function twoCafeLines(): Promise<{ storage: Storage; first: string; second: string }> {
  const storage = createMemoryStorage();
  const result = await importStatement(storage, parseBocRows(bocRows([SECOND_CAFE, ...FIXTURE_LINES])), { fileName: 'a.xlsx', bytes: null, directors: [] });
  const cafes = result.lines.filter((line) => line.description.startsWith(CAFE));
  return { storage, first: cafes[0]?.key ?? '', second: cafes[1]?.key ?? '' };
}

async function lineOf(storage: Storage, key: string): Promise<Awaited<ReturnType<typeof readLedger>>[number] | undefined> {
  return (await readLedger(storage, TEST_ACCOUNT)).find((line) => line.key === key);
}

async function importLaterCafe(storage: Storage): Promise<Awaited<ReturnType<typeof importStatement>>['lines'][number] | undefined> {
  const later = await importStatement(storage, parseBocRows(bocRows([LATER_CAFE], NOVEMBER)), { fileName: 'b.xlsx', bytes: null, directors: [] });
  return later.lines[0];
}

describe('answerLine', () => {
  it('with only this line and the bank line as proof, answers that line and writes no payee rule', async () => {
    const { storage, first, second } = await twoCafeLines();

    const result = await answerLine(storage, { line: { account: TEST_ACCOUNT, key: first }, kind: LineKind.Expense, category: 'travel', scope: AnswerScope.OnlyThisLine, proof: RuleProof.BankLine });

    const [answered, other] = [await lineOf(storage, first), await lineOf(storage, second)];
    expect({ rule: result.rule, rules: await readPayeeRules(storage), answered: answered !== undefined && proofMissing(answered), other: other !== undefined && proofMissing(other) })
      .toEqual({ rule: null, rules: [], answered: false, other: true });
  });

  it('with all lines from the payee and the bank line as proof, saves the rule with its proof and answers every open line of the payee', async () => {
    const { storage, first, second } = await twoCafeLines();

    const result = await answerLine(storage, { line: { account: TEST_ACCOUNT, key: first }, kind: LineKind.Expense, category: 'travel', scope: AnswerScope.AllFromPayee, proof: RuleProof.BankLine });

    const lines = [await lineOf(storage, first), await lineOf(storage, second)];
    expect({ covered: result.covered, rules: await readPayeeRules(storage), missing: lines.map((line) => line === undefined || proofMissing(line)) })
      .toEqual({ covered: 2, rules: [{ contains: CAFE, kind: LineKind.Expense, category: 'travel', proof: RuleProof.BankLine }], missing: [false, false] });
  });

  it('with personal for all lines from the payee, saves an owner-personal rule and makes every line of the payee the owner\'s', async () => {
    const { storage, first, second } = await twoCafeLines();

    await answerLine(storage, { line: { account: TEST_ACCOUNT, key: first }, kind: LineKind.Expense, category: 'travel', scope: AnswerScope.AllFromPayee, proof: RuleProof.Personal });

    expect({ rules: await readPayeeRules(storage), kinds: [(await lineOf(storage, first))?.kind, (await lineOf(storage, second))?.kind] })
      .toEqual({ rules: [{ contains: CAFE, kind: LineKind.OwnerPersonal, category: null, proof: RuleProof.Personal }], kinds: [LineKind.OwnerPersonal, LineKind.OwnerPersonal] });
  });
});

describe('answerCoverage', () => {
  it('with two open lines of the payee, counts both before anything is saved', async () => {
    const { storage, first } = await twoCafeLines();

    const covered = await answerCoverage(storage, { account: TEST_ACCOUNT, key: first });

    expect({ covered, rules: await readPayeeRules(storage) }).toEqual({ covered: 2, rules: [] });
  });
});

describe('setLineKind', () => {
  it('with only this line, sets the kind and writes no payee rule', async () => {
    const { storage, first } = await twoCafeLines();

    await setLineKind(storage, { account: TEST_ACCOUNT, key: first }, LineKind.Expense, 'travel', AnswerScope.OnlyThisLine);

    expect({ rules: await readPayeeRules(storage), kind: (await lineOf(storage, first))?.category }).toEqual({ rules: [], kind: 'travel' });
  });
});

describe('importStatement', () => {
  it('with a payee rule whose proof is the bank line, brings new lines of that payee in answered', async () => {
    const { storage } = await twoCafeLines();
    await upsertPayeeRule(storage, null, { contains: CAFE, kind: LineKind.Expense, category: 'travel', proof: RuleProof.BankLine });

    const later = await importLaterCafe(storage);

    expect({ kind: later?.kind, missing: later === undefined || proofMissing(later) }).toEqual({ kind: LineKind.Expense, missing: false });
  });

  it('with a payee rule saved before rules had a proof, sorts new lines as before and leaves their proof missing', async () => {
    const { storage } = await twoCafeLines();
    await storage.replace(PAYEE_RULES_JSON, JSON.stringify([{ contains: CAFE, kind: LineKind.Expense, category: 'travel' }]));

    const later = await importLaterCafe(storage);

    expect({ rules: await readPayeeRules(storage), category: later?.category, proof: later?.proof, missing: later === undefined || proofMissing(later) })
      .toEqual({ rules: [{ contains: CAFE, kind: LineKind.Expense, category: 'travel' }], category: 'travel', proof: null, missing: true });
  });
});

describe('undoAnswer', () => {
  it('with an answer for all lines from the payee, removes the rule and puts every line back as it was', async () => {
    const { storage, first, second } = await twoCafeLines();
    const before = await readLedger(storage, TEST_ACCOUNT);
    const { id } = await answerLine(storage, { line: { account: TEST_ACCOUNT, key: first }, kind: LineKind.Expense, category: 'travel', scope: AnswerScope.AllFromPayee, proof: RuleProof.BankLine });

    await undoAnswer(storage, id);

    const pick = (lines: typeof before): unknown[] => lines.filter(({ key }) => key === first || key === second);
    expect({ rules: await readPayeeRules(storage), lines: pick(await readLedger(storage, TEST_ACCOUNT)), last: await lastAnswerOf(storage, { account: TEST_ACCOUNT, key: first }) })
      .toEqual({ rules: [], lines: pick(before), last: null });
  });

  it('with an answer that replaced an earlier rule of the payee, gives the earlier rule back', async () => {
    const { storage, first } = await twoCafeLines();
    const earlier = { contains: CAFE, kind: LineKind.OwnTransfer, category: null };
    await upsertPayeeRule(storage, null, earlier);
    const { id } = await answerLine(storage, { line: { account: TEST_ACCOUNT, key: first }, kind: LineKind.Expense, category: 'travel', scope: AnswerScope.AllFromPayee, proof: RuleProof.BankLine });

    await undoAnswer(storage, id);

    expect(await readPayeeRules(storage)).toEqual([earlier]);
  });

  it('with the answer of the line just answered, is found from the line so it can be undone', async () => {
    const { storage, first } = await twoCafeLines();
    const { id } = await answerLine(storage, { line: { account: TEST_ACCOUNT, key: first }, kind: LineKind.Expense, category: 'travel', scope: AnswerScope.OnlyThisLine, proof: RuleProof.BankLine });

    const last = await lastAnswerOf(storage, { account: TEST_ACCOUNT, key: first });

    expect(last).toBe(id);
  });

  it('with an unknown answer id, refuses it', async () => {
    const storage = createMemoryStorage();

    const undo = undoAnswer(storage, 'answer-9');

    await expect(undo).rejects.toThrow('answer: no answer answer-9');
  });
});
