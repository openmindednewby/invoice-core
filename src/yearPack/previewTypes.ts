import type { CategoryTotal, KindTotal } from '../audit/auditTotals';
import type { LineRef } from '../bank/bankLine';
import type { GapReason } from './GapReason';
import type { GapTargetKind } from './GapTargetKind';
import type { MonthCoverage } from './MonthCoverage';
import type { StatementCoverage } from './packBank';

export interface LineTarget extends LineRef {
  kind: GapTargetKind.BankLine;
}

export interface DocumentTarget {
  kind: GapTargetKind.Expense | GapTargetKind.Bill | GapTargetKind.Invoice;
  /** The expense or bill folder, or the invoice number. */
  ref: string;
}

export type GapTarget = LineTarget | DocumentTarget;

export interface YearPackGap {
  reason: GapReason;
  /** Null when the record is too damaged to tell; such a gap is in no month. */
  date: string | null;
  account: string | null;
  name: string;
  amountCents: number | null;
  /** Null for a bank line, whose amount is in the currency of its account. */
  currency: string | null;
  unknownInvoices: string[];
  /** The missing file or the record that cannot be read. */
  path: string | null;
  open: GapTarget | null;
}

export interface GapCount {
  reason: GapReason;
  count: number;
}

export interface PaidNotInBank {
  open: DocumentTarget;
  number: string;
  name: string;
  date: string;
  paidOn: string;
  amountCents: number;
  currency: string;
}

export interface BankOnlyLine {
  date: string;
  account: string;
  name: string;
  amountCents: number;
  category: string | null;
  /** The expense folder the line is filed as. */
  expense: string;
  open: LineTarget;
}

export interface YearPackMonth {
  month: string;
  salesCount: number;
  purchasesCount: number;
  lineCount: number;
  proofNeededCount: number;
  /** Lines that need proof and have it, with every file of their documents in the folder. */
  provenCount: number;
  coverage: MonthCoverage;
  gaps: YearPackGap[];
  bankOnly: BankOnlyLine[];
}

export interface YearPackPreview {
  gapCount: number;
  missingFiles: string[];
  coverage: StatementCoverage[];
  documentCount: number;
  lineCount: number;
  gaps: YearPackGap[];
  gapsByReason: GapCount[];
  paidNotInBank: PaidNotInBank[];
  byKind: KindTotal[];
  byCategory: CategoryTotal[];
  months: YearPackMonth[];
  bankOnly: BankOnlyLine[];
}
