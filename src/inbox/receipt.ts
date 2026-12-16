import type { LedgerLine, LineRef } from '../bank/bankLine';
import type { ProofKind } from '../bank/ProofKind';
import type { ExpenseInput } from '../expenses/expenseFile';
import type { FieldError } from '../types';
import type { LinkedBy } from './LinkedBy';
import type { ReceiptRoute } from './ReceiptRoute';
import type { ReceiptState } from './ReceiptState';
import type { SuggestionReason } from './SuggestionReason';

export interface ReceiptValues {
  date: string | null;
  amountCents: number | null;
  currency: string | null;
  supplier: string | null;
  supplierVat: string | null;
  vatCents: number | null;
  category: string | null;
}

export interface ReceiptMail {
  messageId: string;
  partId: string | null;
  sender: string;
  subject: string;
  date: string;
}

export interface ReceiptSource {
  route: ReceiptRoute;
  mail: ReceiptMail | null;
}

export interface RecordRef {
  kind: ProofKind.Expense | ProofKind.Bill;
  ref: string;
}

export interface NewExpense {
  expense: ExpenseInput;
  dirsBefore: string[];
}

export interface ReceiptLink extends LineRef {
  by: LinkedBy;
  record: RecordRef | null;
  created: NewExpense | null;
  attachedAs: string | null;
}

export interface LinkChoice {
  record: RecordRef | null;
}

export interface ExistingCost extends RecordRef {
  number: string | null;
  supplier: string;
  date: string;
  paidOn: string | null;
  totalCents: number;
  currency: string;
  linked: boolean;
  sameFile: boolean;
}

export interface EnteredCost extends ExistingCost {
  /** Whether its total is not the amount of the picked bank line. */
  amountDiffers: boolean;
}

export interface EnteredCosts {
  costs: EnteredCost[];
  /** Folders of expenses and bills that cannot be read, so may hold the cost unseen. */
  unreadable: string[];
}

export interface InboxReceipt {
  id: string;
  state: ReceiptState;
  addedAt: string;
  source: ReceiptSource;
  fileName: string | null;
  file: string | null;
  values: ReceiptValues;
  link: ReceiptLink | null;
  undoneLines: LineRef[];
}

export interface IncomingFile {
  name: string;
  bytes: Uint8Array;
  mail: ReceiptMail | null;
  values: ReceiptValues;
}

export interface AddedReceipt {
  receipt: InboxReceipt;
  isNew: boolean;
}

export interface InboxList {
  receipts: InboxReceipt[];
  broken: string[];
}

export interface LineSuggestion {
  line: LedgerLine;
  reason: SuggestionReason;
}

export interface ReceiptSuggestions {
  receiptId: string;
  existing: ExistingCost[];
  lines: LineSuggestion[];
}

export interface MatchProblem {
  receiptId: string | null;
  errors: FieldError[];
}

export interface MatchResult {
  linked: InboxReceipt[];
  suggestions: ReceiptSuggestions[];
  problems: MatchProblem[];
}

export interface AddedFiles {
  added: AddedReceipt[];
  matching: MatchResult;
}
