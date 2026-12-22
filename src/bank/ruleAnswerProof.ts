import type { LedgerLine, ProofLink } from './bankLine';
import { LineKind } from './LineKind';
import { ProofKind } from './ProofKind';
import { RuleProof } from './RuleProof';

/** The proof of a line whose bank line is its only proof. */
export function bankLineProof(line: LedgerLine): ProofLink {
  return { kind: ProofKind.BankLine, ref: line.key, files: [], bankLine: true };
}

/** The line with a proof answer: personal makes it the owner's own, bank-line makes the bank line its proof; a line with a document keeps it. */
export function withProofAnswer(line: LedgerLine, proof: RuleProof | undefined): LedgerLine {
  if (proof === undefined || line.proof !== null) {
    return line;
  }
  return proof === RuleProof.Personal ? { ...line, kind: LineKind.OwnerPersonal, category: null } : { ...line, proof: bankLineProof(line) };
}
