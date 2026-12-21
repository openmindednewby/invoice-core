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
  /** The shop the owner confirmed or a sure source gave; a guess goes in shopGuess. */
  supplier: string | null;
  /** The shop guessed from the text, to show for confirmation; an automatic link never files it. */
  shopGuess?: string | null;
  supplierVat: string | null;
  vatCents: number | null;
  category: string | null;
  billedTo?: string | null;
  cardLast4?: string | null;
}

export interface ReceiptMail {
  messageId: string;
  partId: string | null;
  sender: string;
  subject: string;
  date: string;
  /** False when the mail failed its sender checks, so the app never links it by itself; missing counts as verified. */
  senderVerified?: boolean;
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
  /** Set when the record was an expense proven by its bank line alone, so an undo makes it that again. */
  bankOnly?: boolean;
}

export type ExpectedLink = Pick<ReceiptLink, 'account' | 'key' | 'by'>;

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
  /** Whether its total or its currency is not that of the picked bank line; an account whose currency is not known counts as euro. */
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
  /** Whether the owner had removed it and adding its file by hand put it back; isNew is then false. */
  isBroughtBack: boolean;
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
