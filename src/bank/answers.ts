import type { InvoiceStorage } from '../storage';
import type { AnswerScope } from './AnswerScope';
import type { LedgerLine, LineRef } from './bankLine';
import type { LineKind } from './LineKind';
import type { PayeeRule } from './payeeRules';
import type { RuleProof } from './RuleProof';

export interface LineAnswer {
  line: LineRef;
  kind: LineKind;
  category: string | null;
  scope: AnswerScope;
  /** How the line is proven; left out, the kind alone answers it. */
  proof?: RuleProof;
}

export interface AnswerResult {
  id: string;
  line: LedgerLine;
  rule: PayeeRule | null;
  covered: number;
}

export function answerLine(_storage: InvoiceStorage, _answer: LineAnswer): Promise<AnswerResult> {
  return Promise.reject(new Error('not built'));
}

export function answerCoverage(_storage: InvoiceStorage, _target: LineRef): Promise<number> {
  return Promise.reject(new Error('not built'));
}

export function undoAnswer(_storage: InvoiceStorage, _id: string): Promise<LedgerLine> {
  return Promise.reject(new Error('not built'));
}

export function lastAnswerOf(_storage: InvoiceStorage, _target: LineRef): Promise<string | null> {
  return Promise.reject(new Error('not built'));
}
