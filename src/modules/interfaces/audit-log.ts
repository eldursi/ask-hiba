// AuditLog: the per-request audit record every request needs. The sink (CloudWatch) stays
// outside core and modules.
import type { RetrievedSource, Step } from '../../core/entities/entities.js';
import type { AppError, AuditLogError } from '../../core/errors/errors.js';
import type { Result } from '../../core/result/result.js';

// 'rejected' = the request failed edge validation (bad JSON/body/missing key and request id) before
// it reached the AnswerPath. Every request is logged.
export type QueryAuditOutcome = 'answered' | 'refused' | 'error' | 'rejected';

export interface QueryAuditEvent {
  readonly timestamp: string;
  readonly sourceIp?: string;
  readonly queryText: string;
  readonly outcome: QueryAuditOutcome;
  readonly status: number;
  readonly errorKind?: AppError['kind'];
  // Free-text reason for a 'rejected' request (the edge validation kind isn't an AppError kind).
  readonly note?: string;
  // The internal failure detail withheld from the caller: the raw AWS SDK message. The response body carries only caller-safe copy, so this
  // is the only place the actual cause survives.
  readonly errorDetail?: string;
  // Correlation id returned to the caller, so a reported answer can be found in the audit trail. Absent on edge-rejected requests logged before the id is minted.
  readonly traceId?: string;
  readonly steps?: readonly Step[];
  // Which documents the answer cited, so an Owner can tell wrong retrieval from a misread
  // source. URIs only: a snippet would copy document text into a second store with its own retention.
  readonly citedUris?: readonly string[];
  // cited passages / retrieved passages, 0-100. Mirrors the value the caller receives, so a
  // support conversation and the audit trail describe the same answer. 0 on a refusal.
  readonly contextUsagePercent?: number;
  // Server-measured routing time, the same value the response reports. The latency metric reads it.
  readonly latencyMs?: number;
  // What retrieval returned, so a retrieval failure can be told apart from a generation failure:
  // keys, scores where the generation path has them, cited flags. Absent when generation never ran.
  readonly retrievedSources?: readonly RetrievedSource[];
  // The lowercase hex SHA-256 of the session id this turn ended in, so an Owner can read a
  // conversation turn by turn. Never the raw id or the caller's header: whoever holds a raw id
  // could continue the conversation.
  readonly sessionHash?: string;
  // True when the caller sent a session it could not continue (malformed, expired, unknown, or not
  // its own) and this turn started a new session. Absent when no session came back.
  readonly sessionRestarted?: boolean;
  // True when, in mode `secret-header`, the caller sent a session token that was not signed
  // for it (another user's token, a tampered token, a raw id, or one signed under a replaced shared
  // secret). The turn started a new session. Absent otherwise.
  readonly sessionOwnerMismatch?: boolean;
  // True when the hybrid request fell back to vector-only because the full-text field was not
  // ready. Absent when generation never ran.
  readonly hybridFallback?: boolean;
  // True when the Converse path answered but could not save the turn, so the next follow-up
  // in this session lacks it. Absent otherwise.
  readonly sessionSaveFailed?: boolean;
  // Raw status-read failure; the response reports unknown index age.
  readonly indexReadError?: string;
}

export interface AuditLog {
  recordQuery(event: QueryAuditEvent): Promise<Result<void, AuditLogError>>;
}
