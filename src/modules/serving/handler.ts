// Serving handler: transport-agnostic /query logic. The Lambda implementation owns HTTP parsing; this
// module projects each request's one outcome into the response and the audit record, and applies
// the audit failure policy.
import { randomUUID } from 'node:crypto';
import { err, match, ok, type Result } from '../../core/result/result.js';
import { assertNever } from '../../core/assert.js';
import type { Answer, Question } from '../../core/entities/entities.js';
import { errorMessage, type AppError, type AuditLogError } from '../../core/errors/errors.js';
import type { QueryOutcome, Router } from '../router/router.js';
import type { AuditLog, QueryAuditEvent } from '../interfaces/audit-log.js';
import type { IndexStatus } from '../interfaces/freshness-check.js';
import { withRequestDeadline } from './request-deadline.js';
import { openSession, signSession, sessionHash, type SessionBinding } from './session-binding.js';

// Upper bound on a question (chars) on the unauthenticated endpoint: an unbounded body would flow
// into a paid model call. Generous for real questions, well under the API Gateway 10 MB limit.
const MAX_QUERY_CHARS = 4000;

// What the transport knows about a /query request besides its body.
interface QueryFacts {
  readonly sourceIp?: string; // for the audit record
  // Correlation id echoed back in the response and written into the audit log so a user-visible
  // answer can be tied to server logs. Supplied by the implementation (API Gateway request id); the
  // handler mints one if absent so every response still carries a traceId.
  readonly traceId?: string;
  // Set by the Lambda edge. It leaves time for the required audit write before the hard
  // Lambda timeout.
  readonly deadlineMs: number;
  // The conversation to continue: the `x-rag-session-id` header, trimmed. With a SessionBinding
  // (mode `secret-header`) it must be a token signed for this caller; otherwise the generation
  // engine decides whether it can continue it.
  readonly sessionId?: string;
  // Set only in mode `secret-header`: the session is then bound to the caller.
  readonly binding?: SessionBinding;
}

// A validated /query request: the question text plus the transport facts.
interface QueryRequest extends QueryFacts {
  readonly text: string;
}

// Diagnostics on every /query response, answer or error.
interface ResponseDiagnostics {
  readonly latencyMs: number; // server-measured routing time
  readonly traceId: string; // correlation id for support / log lookup
}

interface AnswerBody extends ResponseDiagnostics {
  readonly answer: string;
  readonly citations: Answer['citations'];
  readonly refused: boolean;
  // Share of this turn's retrieved passages the answer actually cited, 0–100. It counts this turn's
  // retrieval only: a citation of a passage from an earlier turn adds nothing, so a follow-up that cites
  // only earlier passages reads 0. 0 on a refusal (nothing cited) or when no context was retrieved.
  readonly contextUsagePercent: number;
  // How old and how complete the index behind this answer or Refusal is.
  readonly index: IndexStatus;
  // The session this turn ended in. The caller sends it back as `x-rag-session-id` to ask a
  // follow-up. In mode `secret-header` it is a token signed for the caller, not the raw id. Absent
  // when the engine keeps no sessions.
  readonly sessionId?: string;
}
export interface ErrorBody extends ResponseDiagnostics {
  readonly error: string;
  readonly kind: AppError['kind'];
  // Present after the index read, including unknown age on a failed read; absent when
  // the run timed out, threw, or the request was refused at the edge.
  readonly index?: IndexStatus;
}

// An answer always passes the freshness check, so `outcome.index` is set. If it were not, the index
// age is unknown, and unknown reads as stale.
const UNKNOWN_INDEX: IndexStatus = { updatedAt: null, stale: true, partial: false };

// A request refused before the answer path, because its body is not a valid question.
interface RejectedBody {
  readonly error: string;
  readonly kind: 'request/malformed';
}

export interface QueryResponse {
  readonly status: number; // generic HTTP-style code - not an AWS type
  readonly body: AnswerBody | ErrorBody | RejectedBody;
}

// Every error kind has one caller-safe status and message. Internal detail stays in the audit record.
const ERROR_PRESENTATION = {
  'cost/over-cap': { status: 429, message: 'HIBA has reached its daily question limit. It resets tomorrow.' },
  'cost/spend-stop': { status: 429, message: 'HIBA has reached its spending limit and is not answering right now.' },
  'answering/timeout': { status: 504, message: 'The answer took too long and was stopped. Try again.' },
  'retrieval/invalid-input': { status: 502, message: 'That question could not be processed. Try rephrasing it.' },
  'generation/invalid-input': { status: 502, message: 'That question could not be processed. Try rephrasing it.' },
  'generation/permanent': { status: 502, message: 'Something went wrong on our side and the question was not answered. Please try again shortly.' },
  'generation/backend-unavailable': { status: 502, message: 'Something went wrong on our side and the question was not answered. Please try again shortly.' },
  'retrieval/permanent': { status: 502, message: 'Something went wrong on our side and the question was not answered. Please try again shortly.' },
  'retrieval/backend-unavailable': { status: 502, message: 'Something went wrong on our side and the question was not answered. Please try again shortly.' },
  'cost/backend-unavailable': { status: 502, message: 'Something went wrong on our side and the question was not answered. Please try again shortly.' },
  'grounding/backend-unavailable': { status: 502, message: 'Something went wrong on our side and the question was not answered. Please try again shortly.' },
  'audit/backend-unavailable': { status: 502, message: 'Something went wrong on our side and the question was not answered. Please try again shortly.' },
  'serving/unexpected': { status: 502, message: 'Something went wrong on our side and the question was not answered. Please try again shortly.' },
} satisfies Record<AppError['kind'], { status: number; message: string }>;

// Keep the internal reason or error message in the audit record. Do not include it in the response.
function auditDetailForError(error: AppError): string {
  if ('reason' in error) return error.reason;
  if ('message' in error) return error.message;
  return assertNever(error);
}

// One /query request as the serving module sees it: the fields for the response and audit record.
// `routed` reached the answer path; `rejected` was refused at the edge before it.
type ServedQuery = RoutedQuery | RejectedQuery;

interface RoutedQuery {
  readonly kind: 'routed';
  readonly request: QueryRequest;
  readonly traceId: string;
  readonly latencyMs: number;
  readonly outcome: QueryOutcome;
  // How this turn's session reaches the caller and the audit record. Absent when the
  // turn ended in no session.
  readonly conversation?: ConversationTurn;
  // The caller's session token was not signed for it, so the turn started a new session.
  readonly sessionOwnerMismatch: boolean;
}

interface ConversationTurn {
  readonly token: string; // what the response returns: the raw id, or a token signed for the caller
  readonly hash: string; // what the audit record keeps (`sessionHash`)
  readonly restarted: boolean;
}

// A request refused before the answer path: by the edge (bad secret, origin, content type or JSON)
// or by `handleQuery` (missing or over-long text). It has no traceId.
interface RejectedQuery {
  readonly kind: 'rejected';
  readonly status: number;
  readonly note: string; // why it was refused; the request kind is not an AppError kind
  readonly queryText: string;
  readonly sourceIp?: string;
}

// The audit failure policy, stated once: a request that reached the answer path
// refuses the request (no audit record, no answer); an edge rejection is logged best effort, so audit
// backend trouble cannot turn a flood of 400s into 5xx responses.
const AUDIT_FAILURE_POLICY = { routed: 'fail-closed', rejected: 'best-effort' } as const;

// Share of retrieved passages the answer cited, 0-100. Read by the response and audit record, so a support
// conversation and the audit trail cannot describe the same answer differently.
function contextUsagePercent({ result, retrievedSources }: QueryOutcome): number {
  if (!result.ok || result.value.refused || !retrievedSources?.length) return 0;
  return Math.round((retrievedSources.filter((source) => source.cited).length / retrievedSources.length) * 100);
}

function diagnosticsOf(served: RoutedQuery): ResponseDiagnostics {
  return { latencyMs: served.latencyMs, traceId: served.traceId };
}

function errorResponse(diagnostics: ResponseDiagnostics, error: AppError, index?: IndexStatus): QueryResponse {
  return {
    status: ERROR_PRESENTATION[error.kind].status,
    body: { ...diagnostics, error: ERROR_PRESENTATION[error.kind].message, kind: error.kind, ...(index ? { index } : {}) },
  };
}

// Projection 1: the HTTP response. A graceful refusal is a 200 with refused=true.
function toResponse(served: RoutedQuery): QueryResponse {
  const { outcome } = served;
  const diagnostics = diagnosticsOf(served);
  return match(outcome.result, {
    ok: (answer): QueryResponse => ({
      status: 200,
      body: {
        ...diagnostics,
        answer: answer.text,
        citations: answer.citations,
        refused: answer.refused,
        contextUsagePercent: contextUsagePercent(outcome),
        index: outcome.index ?? UNKNOWN_INDEX,
        ...(served.conversation ? { sessionId: served.conversation.token } : {}),
      },
    }),
    err: (error) => errorResponse(diagnostics, error, outcome.index),
  });
}

// Projection 2: the audit record. The one builder for both request kinds.
function toAuditRecord(served: ServedQuery): QueryAuditEvent {
  const timestamp = new Date().toISOString();
  if (served.kind === 'rejected') {
    const { status, note, queryText, sourceIp } = served;
    return { timestamp, sourceIp, queryText, outcome: 'rejected', status, note };
  }
  const { request, traceId, latencyMs, outcome, conversation } = served;
  const { result } = outcome;
  const answer = result.ok ? result.value : undefined;
  return {
    timestamp,
    sourceIp: request.sourceIp,
    queryText: request.text,
    outcome: answer ? (answer.refused ? 'refused' : 'answered') : 'error',
    status: result.ok ? 200 : ERROR_PRESENTATION[result.error.kind].status,
    errorKind: result.ok ? undefined : result.error.kind,
    // The internal string the response does not carry. Kept here so an Owner keeps the AWS
    // failure message that `ERROR_PRESENTATION` deliberately withholds.
    errorDetail: result.ok ? undefined : auditDetailForError(result.error),
    traceId, // correlate the user-facing response with the audit record
    steps: answer?.steps, // the Draft's steps, then a refusal's reason or a judge outage that let the request continue unchecked
    // What the answer rested on. URIs only - a snippet would copy document text into the audit
    // store. A citation without a sourceUri is dropped rather than recorded as a blank. Absent on
    // an error: "cited nothing" and "never got that far" are different statements.
    citedUris: answer?.citations.map((c) => c.sourceUri).filter((u): u is string => typeof u === 'string'),
    contextUsagePercent: answer ? contextUsagePercent(outcome) : undefined,
    latencyMs,
    retrievedSources: outcome.retrievedSources,
    // A hash of the engine's session id, never the raw id or token.
    sessionHash: conversation?.hash,
    sessionRestarted: conversation?.restarted,
    sessionOwnerMismatch: served.sessionOwnerMismatch ? true : undefined,
    hybridFallback: outcome.retrieval?.vectorOnly,
    sessionSaveFailed: outcome.sessionSaveFailed,
    indexReadError: outcome.indexReadError,
  };
}

// Writes the audit record under the failure policy of the request's kind. A thrown write is a
// failed write: when the request is refused it still withholds the answer rather than escaping as a bare 502.
async function writeAudit(auditLog: AuditLog, served: ServedQuery): Promise<Result<void, AuditLogError>> {
  let written: Result<void, AuditLogError>;
  try {
    written = await auditLog.recordQuery(toAuditRecord(served));
  } catch (reason) {
    written = err({ kind: 'audit/backend-unavailable', message: errorMessage(reason) });
  }
  return AUDIT_FAILURE_POLICY[served.kind] === 'best-effort' ? ok(undefined) : written;
}

// Logs a request the edge rejected. Best effort: it never fails.
export async function auditRejected(auditLog: AuditLog, rejected: Omit<RejectedQuery, 'kind'>): Promise<void> {
  await writeAudit(auditLog, { kind: 'rejected', ...rejected });
}

// The question text, or why the body holds none. `queryText` is what the rejected audit record keeps.
function questionText(body: unknown): Result<string, { error: string; note: string; queryText: string }> {
  const text = typeof body === 'object' && body !== null && 'text' in body ? body.text : undefined;
  if (typeof text !== 'string' || text.trim() === '') {
    return err({ error: 'missing required field: text', note: 'missing text', queryText: '' });
  }
  if (text.length > MAX_QUERY_CHARS) {
    return err({ error: `text exceeds ${MAX_QUERY_CHARS} characters`, note: 'text too long', queryText: text.slice(0, MAX_QUERY_CHARS) });
  }
  return ok(text);
}

// Drives one query through the answer path, writes its audit record and returns its response.
// `body` is the decoded request body; a body without a valid `text` is a 400 `request/malformed`,
// audited best effort. It never throws: the answer path returns an outcome for every request, including a timeout.
export async function handleQuery(
  router: Router,
  auditLog: AuditLog,
  body: unknown,
  facts: QueryFacts,
): Promise<QueryResponse> {
  const text = questionText(body);
  if (!text.ok) {
    const { error, note, queryText } = text.error;
    await auditRejected(auditLog, { status: 400, note, queryText, sourceIp: facts.sourceIp });
    return { status: 400, body: { error, kind: 'request/malformed' } };
  }
  const req: QueryRequest = { ...facts, text: text.value };
  const { binding } = req;
  // A token not signed for this caller is not continued: the turn starts a new session (the answer continues without it).
  const sessionId = req.sessionId && binding ? openSession(req.sessionId, binding) : req.sessionId;
  const sessionOwnerMismatch = req.sessionId !== undefined && req.sessionId !== '' && sessionId === undefined;
  const question: Question = { text: req.text, sourceIp: req.sourceIp, ...(sessionId ? { sessionId } : {}) };
  const traceId = req.traceId ?? randomUUID();
  const start = Date.now();
  let outcome: QueryOutcome;
  // Only the answer-producing work runs under the deadline; the audit write below runs outside it.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('answer deadline exceeded')), req.deadlineMs);
  try {
    outcome = await withRequestDeadline(controller.signal, () => router.run(question, controller.signal));
  } finally {
    clearTimeout(timer);
  }
  const { session } = outcome;
  const conversation: ConversationTurn | undefined = session
    ? {
        token: binding ? signSession(session.id, binding) : session.id,
        hash: sessionHash(session.id),
        restarted: session.restarted || sessionOwnerMismatch,
      }
    : undefined;
  const served: RoutedQuery = {
    kind: 'routed',
    request: req,
    traceId,
    latencyMs: Date.now() - start,
    outcome,
    ...(conversation ? { conversation } : {}),
    sessionOwnerMismatch,
  };
  const logged = await writeAudit(auditLog, served);
  if (!logged.ok) return errorResponse(diagnosticsOf(served), logged.error, outcome.index);
  return toResponse(served);
}
