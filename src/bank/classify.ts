import type { InvoiceStorage } from '../storage';
import { byBankType, byCardCode, byWord, sorted, unsorted } from './autoClass';
import type { BankLine, LedgerLine, LineClass, LineRef } from './bankLine';
import { AnswerScope } from './AnswerScope';
import { bankLock } from './bankPaths';
import { ClassSource } from './ClassSource';
import { readLedger, saveLedger, updateLedgerLine } from './ledgerStore';
import type { LineKind } from './LineKind';
import { PAYEE_RULES_LOCK, readPayeeRules, savePayeeRules, withRule } from './payeeRules';
import type { PayeeRule } from './payeeRules';
import { withProofAnswer } from './ruleAnswerProof';
import { hasPhrase, isBareInternetDebit, payeeKey, payeeOf } from './payeeText';

export { payeeOf } from './payeeText';

export interface ClassifyContext {
  directors: string[];
  rules: PayeeRule[];
}

/** Whether a mapping applies to a line: its description holds the mapping text as whole words. */
export function matchesMapping(line: BankLine, rule: PayeeRule): boolean {
  return hasPhrase(line.description, rule.contains);
}

/** The mapping that sorts a line: of those that match it, the one with the longest text; null when none matches. */
export function mappingRule(line: BankLine, rules: PayeeRule[]): PayeeRule | null {
  return rules.filter((candidate) => matchesMapping(line, candidate)).reduce<PayeeRule | null>(
    (best, candidate) => (best === null || candidate.contains.trim().length > best.contains.trim().length ? candidate : best), null);
}

function byMapping(line: BankLine, rules: PayeeRule[]): LineClass | null {
  const rule = mappingRule(line, rules);
  return rule === null ? null : sorted(rule, ClassSource.Mapping, rule.contains);
}

/** Sorts a line by mapping, card code, bank type, then word; a line none of them sorts is to review. */
export function classifyLine(line: BankLine, context: ClassifyContext): LineClass {
  return byMapping(line, context.rules) ?? byCardCode(line) ?? byBankType(line, context.directors) ?? byWord(line) ?? unsorted(line);
}

/** A line a mapping sorted, with the proof answer of that mapping; any other line as it is. */
export function answeredByRules(line: LedgerLine, rules: PayeeRule[]): LedgerLine {
  const rule = line.why.source === ClassSource.Mapping ? mappingRule(line, rules) : null;
  return rule === null ? line : withProofAnswer(line, rule.proof);
}

/** The mapping that sorts every line of this line's payee the way the owner chose; empty text when nothing names the payee. */
export function mappingFor(line: BankLine, kind: LineKind, category: string | null): PayeeRule {
  return { contains: isBareInternetDebit(line.description) ? '' : payeeKey(payeeOf(line)), kind, category };
}

/** Sets a line's kind and category by hand, so no rule re-sorts it; with all lines from the payee, maps its payee for later lines. */
export function setLineKind(storage: InvoiceStorage, target: LineRef, kind: LineKind, category: string | null, scope = AnswerScope.AllFromPayee): Promise<LedgerLine> {
  const { account, key } = target;
  return updateLedgerLine(storage, account, key, async (line) => {
    const rule = mappingFor(line, kind, category);
    if (scope === AnswerScope.AllFromPayee && line.billNumber === null && rule.contains !== '') {
      await storage.withLock(PAYEE_RULES_LOCK, async () => savePayeeRules(storage, withRule(await readPayeeRules(storage), rule.contains, rule)));
    }
    return { ...line, kind, category, needsReview: false, why: { source: ClassSource.Manual, match: null } };
  });
}

/** Whether a mapping may re-sort a line: it matches, and the line is neither set by hand nor paying a bill. */
export function mappable(line: LedgerLine, rule: PayeeRule): boolean {
  return line.why.source !== ClassSource.Manual && line.billNumber === null && matchesMapping(line, rule);
}

/** Sorts the earlier lines a mapping matches, with its proof answer, never one set by hand or paying a bill; returns those lines as they were. */
export function applyMappingLines(storage: InvoiceStorage, account: string, rule: PayeeRule): Promise<LedgerLine[]> {
  return storage.withLock(bankLock(account), async () => {
    const lines = await readLedger(storage, account);
    const changed = lines.filter((line) => mappable(line, rule));
    if (changed.length > 0) {
      await saveLedger(storage, account, lines.map((line) => (mappable(line, rule)
        ? withProofAnswer({ ...line, ...sorted(rule, ClassSource.Mapping, rule.contains), invoiceNumbers: line.invoiceNumbers }, rule.proof)
        : line)));
    }
    return changed;
  });
}

/** Sorts the earlier lines a mapping matches, never one set by hand or paying a bill; returns the count. */
export async function applyMapping(storage: InvoiceStorage, account: string, rule: PayeeRule): Promise<number> {
  return (await applyMappingLines(storage, account, rule)).length;
}
