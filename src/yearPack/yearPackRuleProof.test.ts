import { describe, expect, it } from 'vitest';

import { AnswerScope } from '../bank/AnswerScope';
import { answerLine } from '../bank/answers';
import type { LineRef } from '../bank/bankLine';
import { LineKind } from '../bank/LineKind';
import { RuleProof } from '../bank/RuleProof';
import { AFTER_YEAR, GAP_LINE, MAIN_ACCOUNT, yearStorage } from '../testing/yearPackFixtures';
import { yearPackPreview } from './yearPack';

const GAP_REF: LineRef = { account: MAIN_ACCOUNT, key: GAP_LINE.key };

describe('yearPackPreview bank line as proof', () => {
  it('with a line answered with the bank line as its proof, counts no gap for it', async () => {
    const storage = await yearStorage();
    await answerLine(storage, { line: GAP_REF, kind: LineKind.Expense, category: 'travel', scope: AnswerScope.OnlyThisLine, proof: RuleProof.BankLine });

    const preview = await yearPackPreview(storage, '2026', AFTER_YEAR);

    expect(preview.gapCount).toBe(0);
  });

  it('with a payee rule whose proof is the bank line, counts no gap for the lines it answered', async () => {
    const storage = await yearStorage();
    await answerLine(storage, { line: GAP_REF, kind: LineKind.Expense, category: 'travel', scope: AnswerScope.AllFromPayee, proof: RuleProof.BankLine });

    const preview = await yearPackPreview(storage, '2026', AFTER_YEAR);

    expect(preview.gapCount).toBe(0);
  });
});
