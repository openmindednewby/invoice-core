import { readJsonList, toJson } from '../folder';
import type { InvoiceStorage } from '../storage';
import { InvoiceError } from '../types';
import { AnswerScope } from './AnswerScope';
import type { LedgerLine, LineRef } from './bankLine';
import { BANK_DIR, bankLock } from './bankPaths';
import { applyMappingLines, mappable, mappingFor } from './classify';
import { ClassSource } from './ClassSource';
import { findLine, listBankAccounts, readLedger, saveLedger, updateLedgerLine } from './ledgerStore';
import { LineKind } from './LineKind';
import { nextNumberedId } from './numberedId';
import { PAYEE_RULES_LOCK, readPayeeRules, savePayeeRules, withRule } from './payeeRules';
import type { PayeeRule } from './payeeRules';
import { normalise } from './payeeText';
import { withProofAnswer } from './ruleAnswerProof';
import { RuleProof } from './RuleProof';

const ANSWERS_JSON = `${BANK_DIR}/answers.json`;
const ANSWERS_LOCK = 'bank-answers';
const ANSWER_PREFIX = 'answer-';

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

type LineBefore = Pick<LedgerLine, 'kind' | 'category' | 'needsReview' | 'why' | 'proof'>;

interface ChangedLine extends LineRef {
  before: LineBefore;
}

interface RuleChange {
  saved: PayeeRule;
  previous: PayeeRule | null;
}

interface AnswerRecord {
  id: string;
  line: ChangedLine;
  rule: RuleChange | null;
  applied: ChangedLine[];
}

function refuse(path: string, message: string): InvoiceError {
  return new InvoiceError([{ path, message }]);
}

function isRecord(value: unknown): value is AnswerRecord {
  const raw = typeof value === 'object' && value !== null ? (value as Partial<AnswerRecord>) : {};
  return typeof raw.id === 'string' && typeof raw.line?.key === 'string' && Array.isArray(raw.applied);
}

function readAnswers(storage: InvoiceStorage): Promise<AnswerRecord[]> {
  return readJsonList(storage, ANSWERS_JSON, isRecord);
}

function changedOf({ account, key, kind, category, needsReview, why, proof }: LedgerLine): ChangedLine {
  return { account, key, before: { kind, category, needsReview, why, proof } };
}

function ruleOf(line: LedgerLine, { scope, kind, category, proof }: Omit<LineAnswer, 'line'>): PayeeRule | null {
  if (scope !== AnswerScope.AllFromPayee || line.billNumber !== null) {
    return null;
  }
  const isPersonal = proof === RuleProof.Personal;
  const rule = mappingFor(line, isPersonal ? LineKind.OwnerPersonal : kind, isPersonal ? null : category);
  return rule.contains === '' ? null : { ...rule, ...(proof === undefined ? {} : { proof }) };
}

function answered(line: LedgerLine, { kind, category, proof }: LineAnswer): LedgerLine {
  if (proof !== undefined && line.proof !== null) {
    throw refuse('line', 'has a document; remove that link first');
  }
  return withProofAnswer({ ...line, kind, category, needsReview: false, why: { source: ClassSource.Manual, match: null } }, proof);
}

function saveRule(storage: InvoiceStorage, rule: PayeeRule): Promise<RuleChange> {
  return storage.withLock(PAYEE_RULES_LOCK, async () => {
    const rules = await readPayeeRules(storage);
    const previous = rules.find(({ contains }) => normalise(contains) === normalise(rule.contains)) ?? null;
    await savePayeeRules(storage, withRule(rules, rule.contains, rule));
    return { saved: rule, previous };
  });
}

async function applyEverywhere(storage: InvoiceStorage, rule: PayeeRule): Promise<ChangedLine[]> {
  const accounts = await listBankAccounts(storage);
  return (await Promise.all(accounts.map((account) => applyMappingLines(storage, account, rule)))).flat().map(changedOf);
}

function addRecord(storage: InvoiceStorage, record: Omit<AnswerRecord, 'id'>): Promise<string> {
  return storage.withLock(ANSWERS_LOCK, async () => {
    const records = await readAnswers(storage);
    const id = nextNumberedId(records.map((stored) => stored.id), ANSWER_PREFIX);
    await storage.replace(ANSWERS_JSON, toJson([...records, { id, ...record }]));
    return id;
  });
}

/** Answers one line by hand; with all lines from the payee, also saves the payee rule and answers its other open lines. */
export async function answerLine(storage: InvoiceStorage, answer: LineAnswer): Promise<AnswerResult> {
  const seen: LedgerLine[] = [];
  const line = await updateLedgerLine(storage, answer.line.account, answer.line.key, (current) => {
    seen.push(current);
    return Promise.resolve(answered(current, answer));
  });
  const rule = ruleOf(line, answer);
  const ruleChange = rule === null ? null : await saveRule(storage, rule);
  const applied = rule === null ? [] : await applyEverywhere(storage, rule);
  const id = await addRecord(storage, { line: changedOf(seen[0] ?? line), rule: ruleChange, applied });
  return { id, line, rule, covered: applied.length + 1 };
}

/** How many lines an answer for all lines from this line's payee would cover, this line included. */
export async function answerCoverage(storage: InvoiceStorage, target: LineRef): Promise<number> {
  const line = await findLine(storage, target);
  if (line === undefined) {
    throw refuse('key', `no bank line ${target.key}`);
  }
  const rule = ruleOf(line, { scope: AnswerScope.AllFromPayee, kind: line.kind, category: line.category });
  if (rule === null) {
    return 1;
  }
  const lines = (await Promise.all((await listBankAccounts(storage)).map((account) => readLedger(storage, account)))).flat();
  return 1 + lines.filter((other) => !(other.account === line.account && other.key === line.key) && mappable(other, rule)).length;
}

function restoreRule(storage: InvoiceStorage, { saved, previous }: RuleChange): Promise<void> {
  return storage.withLock(PAYEE_RULES_LOCK, async () => {
    const rules = await readPayeeRules(storage);
    const without = rules.filter(({ contains }) => normalise(contains) !== normalise(saved.contains));
    await savePayeeRules(storage, previous === null ? without : withRule(rules, saved.contains, previous));
  });
}

function isStillByRule({ why }: LedgerLine, rule: PayeeRule): boolean {
  return why.source === ClassSource.Mapping && why.match === rule.contains;
}

async function restoreApplied(storage: InvoiceStorage, rule: PayeeRule, applied: ChangedLine[]): Promise<void> {
  for (const account of new Set(applied.map((change) => change.account))) {
    const byKey = new Map(applied.filter((change) => change.account === account).map((change) => [change.key, change]));
    await storage.withLock(bankLock(account), async () => {
      const lines = await readLedger(storage, account);
      await saveLedger(storage, account, lines.map((line) => {
        const change = byKey.get(line.key);
        return change !== undefined && isStillByRule(line, rule) ? { ...line, ...change.before } : line;
      }));
    });
  }
}

/** Takes an answer back: the line, the rule it saved and the other lines that rule answered return to how they were. */
export function undoAnswer(storage: InvoiceStorage, id: string): Promise<LedgerLine> {
  return storage.withLock(ANSWERS_LOCK, async () => {
    const records = await readAnswers(storage);
    const record = records.find((stored) => stored.id === id);
    if (record === undefined) {
      throw refuse('answer', `no answer ${id}`);
    }
    if (record.rule !== null) {
      await restoreRule(storage, record.rule);
      await restoreApplied(storage, record.rule.saved, record.applied);
    }
    const { account, key, before } = record.line;
    const restored = await updateLedgerLine(storage, account, key, (current) => Promise.resolve({ ...current, ...before }));
    await storage.replace(ANSWERS_JSON, toJson(records.filter((stored) => stored.id !== id)));
    return restored;
  });
}

function touches({ line, applied }: AnswerRecord, target: LineRef): boolean {
  return [line, ...applied].some(({ account, key }) => account === target.account && key === target.key);
}

/** The id of the latest answer that changed the line, so it can be undone; null when none did. */
export async function lastAnswerOf(storage: InvoiceStorage, target: LineRef): Promise<string | null> {
  return (await readAnswers(storage)).filter((record) => touches(record, target)).slice(-1)[0]?.id ?? null;
}
