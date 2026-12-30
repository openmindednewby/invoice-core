import type { LedgerLine, LineRef } from '../bank/bankLine';
import { LineKind } from '../bank/LineKind';
import { contributionsCents } from './salaryMonths';
import type { SalaryMonth } from './salaryMonths';
import { SalaryPart } from './SalaryPart';
import { isSameLine, isSameMonth, itemsCents } from './salaryPayments';
import type { SalaryPaymentItem, SalaryPayments } from './salaryPayments';

export interface PersonSalaryMonths {
  readonly personId: string;
  readonly months: readonly SalaryMonth[];
}

export interface SalarySuggestionsInput {
  readonly people: readonly PersonSalaryMonths[];
  readonly lines: readonly LedgerLine[];
  readonly payments: SalaryPayments;
}

/** What a bank line may have paid: one choice is a suggestion, more than one is a question. */
export interface SalarySuggestion {
  readonly line: LineRef;
  readonly choices: readonly (readonly SalaryPaymentItem[])[];
}

const PERIOD_LENGTH = 7;
const PART_OF_KIND: ReadonlyMap<LineKind, SalaryPart> = new Map([
  [LineKind.Salary, SalaryPart.Net],
  [LineKind.TaxPayment, SalaryPart.Contributions],
]);

function openItems({ personId, months }: PersonSalaryMonths): SalaryPaymentItem[] {
  return months.flatMap((month) => [
    { personId, period: month.period, part: SalaryPart.Net, cents: month.netCents - month.netPaidCents },
    { personId, period: month.period, part: SalaryPart.Contributions, cents: contributionsCents(month) - month.contributionsPaidCents },
  ]).filter((item) => item.cents > 0);
}

function onePersonChoices(open: readonly SalaryPaymentItem[], cents: number): SalaryPaymentItem[][] {
  const equal = open.filter((item) => item.cents === cents);
  return equal.filter((item, index) => equal.findIndex((other) => other.personId === item.personId) === index).map((item) => [item]);
}

function everyoneChoices(open: readonly SalaryPaymentItem[], cents: number): SalaryPaymentItem[][] {
  const periods = [...new Set(open.map((item) => item.period))];
  const groups = periods.map((period) => open.filter((item) => item.period === period));
  return groups.filter((group) => group.length > 1 && itemsCents(group) === cents).slice(0, 1);
}

function choicesFor(line: LedgerLine, open: readonly SalaryPaymentItem[]): SalaryPaymentItem[][] {
  const part = PART_OF_KIND.get(line.kind);
  const lineMonth = line.date.slice(0, PERIOD_LENGTH);
  const ofPart = open.filter((item) => item.part === part && item.period <= lineMonth);
  const cents = -line.amountCents;
  return [...onePersonChoices(ofPart, cents), ...(part === SalaryPart.Contributions ? everyoneChoices(ofPart, cents) : [])];
}

/** The months each unlinked salary or tax payment line may have paid, oldest line and oldest open month first; never a month that starts after the line. */
export function salarySuggestions({ people, lines, payments }: SalarySuggestionsInput): SalarySuggestion[] {
  const unlinked = lines.filter((line) => !payments.entries.some((entry) => isSameLine(entry, line)));
  let open = people.flatMap(openItems).sort((a, b) => a.period.localeCompare(b.period));
  return [...unlinked].sort((a, b) => a.date.localeCompare(b.date)).flatMap((line) => {
    const choices = choicesFor(line, open);
    const [only] = choices;
    if (only === undefined) {
      return [];
    }
    if (choices.length === 1) {
      open = open.filter((item) => !only.some((taken) => isSameMonth(taken, item) && taken.part === item.part));
    }
    return [{ line: { account: line.account, key: line.key }, choices }];
  });
}
