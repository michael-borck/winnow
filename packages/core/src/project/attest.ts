import type { DatabaseSync } from 'node:sqlite';
import type { VerificationRecord } from '../types.js';
import {
  getAttestation,
  getStoredVerification,
  recordAttestation,
  recordAuditEvent,
  type AttestationRow,
} from './db.js';

export class AttestationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AttestationError';
  }
}

/**
 * Whether a reviewer may vouch for a source.
 *
 * Attestation is for sources the indexes cannot check: web pages, reports and
 * other records without a DOI, which verification leaves `unverified`. It
 * never overrides a definite problem the providers found, such as a DOI that
 * does not resolve or metadata that conflicts with the DOI's record.
 */
export function attestable(verification: VerificationRecord): {
  ok: boolean;
  reason?: string;
} {
  if (verification.completeness.status === 'incomplete') {
    return {
      ok: false,
      reason: `its DOI check did not finish (${verification.completeness.service}: ${verification.completeness.reason}); rerun the search to check it again`,
    };
  }
  if (verification.identity === 'unverified') return { ok: true };
  if (verification.identity === 'user_attested') return { ok: true };
  if (verification.identity === 'verified' || verification.identity === 'likely_valid') {
    return { ok: false, reason: 'already verified against its DOI record' };
  }
  if (verification.identity === 'not_found') {
    return { ok: false, reason: 'its DOI does not resolve; check the DOI rather than attesting' };
  }
  return {
    ok: false,
    reason: `verification found a problem (${verification.identity}); attestation cannot override it`,
  };
}

export interface AttestInput {
  sourceId: string;
  reviewer: string;
  /** What the reviewer checked, e.g. "Read the report on the publisher's site". */
  note: string;
  /** Text the reviewer read, pasted so quotes from it can be checked. */
  text?: string;
  runId?: string;
}

export function attestSource(db: DatabaseSync, input: AttestInput): AttestationRow {
  const note = input.note.trim();
  const reviewer = input.reviewer.trim();
  if (!reviewer) throw new AttestationError('Attestation needs a reviewer name');
  if (!note) {
    throw new AttestationError('Attestation needs a note saying what you checked');
  }

  const verification = getStoredVerification(db, input.sourceId);
  if (!verification) throw new AttestationError(`Source not found: ${input.sourceId}`);
  const allowed = attestable(verification);
  if (!allowed.ok) {
    throw new AttestationError(`Cannot attest ${input.sourceId}: ${allowed.reason}`);
  }

  const text = input.text?.trim() || undefined;
  recordAttestation(db, {
    sourceId: input.sourceId,
    action: 'attest',
    reviewer,
    note,
    text,
    runId: input.runId,
  });
  recordAuditEvent(db, {
    runId: input.runId ?? null,
    actor: 'user',
    action: 'attest',
    payload: {
      sourceId: input.sourceId,
      reviewer,
      note,
      textLength: text?.length ?? 0,
      storedIdentity: verification.identity,
    },
  });
  return getAttestation(db, input.sourceId)!;
}

export function withdrawAttestation(
  db: DatabaseSync,
  input: { sourceId: string; reviewer: string; note?: string; runId?: string },
): void {
  const reviewer = input.reviewer.trim();
  if (!reviewer) throw new AttestationError('Withdrawing needs a reviewer name');
  if (!getAttestation(db, input.sourceId)) {
    throw new AttestationError(`${input.sourceId} is not attested`);
  }
  const note = input.note?.trim() || 'withdrawn';
  recordAttestation(db, {
    sourceId: input.sourceId,
    action: 'withdraw',
    reviewer,
    note,
    runId: input.runId,
  });
  recordAuditEvent(db, {
    runId: input.runId ?? null,
    actor: 'user',
    action: 'attest_withdraw',
    payload: { sourceId: input.sourceId, reviewer, note },
  });
}
