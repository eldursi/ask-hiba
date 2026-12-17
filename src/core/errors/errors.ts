// Every cross-boundary failure is a tagged union member (AGENTS.md rule 4), so callers switch on
// `kind` exhaustively instead of catching exceptions. One union per interface keeps the failure
// vocabulary local to the interface it belongs to.

// Each failure is named after the step that failed: `retrieval/*` for the passage search and the
// Rerank of its results, `generation/*` for the model call, `answering/*` for the whole answer path.
export type RetrievalError =
  // Transient: the same request may succeed on a retry (an SDK timeout counts as transient).
  | { kind: 'retrieval/backend-unavailable'; message: string }
  // Permanent: a malformed request (our bug), or config/IAM (a denied, missing or Legacy model,
  // a wrong index ARN).
  | { kind: 'retrieval/invalid-input'; message: string }
  | { kind: 'retrieval/permanent'; message: string };

// The model call (Converse), with the same split as the retrieval kinds.
export type GenerationError =
  | { kind: 'generation/backend-unavailable'; message: string }
  | { kind: 'generation/invalid-input'; message: string }
  | { kind: 'generation/permanent'; message: string };

// The deadline on the whole answer path, set by the AnswerPath, whichever step was running.
export type AnsweringError = { kind: 'answering/timeout'; message: string };


export type CostGuardError =
  | { kind: 'cost/over-cap'; reason: string } // org-wide daily query-count cap hit
  | { kind: 'cost/spend-stop'; reason: string } // the Spend stop item is engaged
  | { kind: 'cost/backend-unavailable'; message: string };

// A guardrail block is not an error: the grounding interface returns it as `grounded: false`.
export type GroundingError = { kind: 'grounding/backend-unavailable'; message: string };

// Grounding asks "is the answer faithful to the evidence"; the non-answer check asks "does the answer
// answer the question, or is it a grounded non-answer". An error here lets the request continue unchecked, so it never
// forces a refusal.
export type NonAnswerCheckError = { kind: 'non-answer-check/backend-unavailable'; message: string };

// /feedback is its own endpoint, so its error is not part of the /query AppError union.
export type FeedbackError = { kind: 'feedback/backend-unavailable'; message: string };

// Not in AppError: a session fault lets the answer continue without it inside the Conversation module (a new session, or the
// answer without a saved turn). It reaches the audit record only as a step or
// `sessionSaveFailed`.
export type ConversationStoreError = { kind: 'conversation/backend-unavailable'; message: string };

export type AuditLogError = { kind: 'audit/backend-unavailable'; message: string };

// An unexpected exception anywhere below `handleQuery` (an implementation bug, an SDK response shaped
// differently than its types claim). A separate kind so the on-call reader of the audit record
// does not go looking at AWS for our bug.
type ServingError = { kind: 'serving/unexpected'; message: string };

// Best-effort strings from an unknown thrown value, without assuming Error.
export const errorMessage = (e: unknown): string => (e as { message?: string } | null)?.message ?? String(e);
export const errorName = (e: unknown): string => (e as { name?: string } | null)?.name ?? '';

// The union the AnswerPath surfaces to the serving layer. NonAnswerCheckError is not in it: the
// Answer policy consumes it and lets the request continue unchecked.
export type AppError =
  | RetrievalError
  | GenerationError
  | AnsweringError
  | CostGuardError
  | GroundingError
  | AuditLogError
  | ServingError;

// The runtime form of `AppError['kind']`, pinned against `contracts/query-response.contract.json`.
// The 2 compile-time checks below fail if this list and the union disagree in either direction.
export const APP_ERROR_KINDS = [
  'retrieval/backend-unavailable',
  'retrieval/invalid-input',
  'retrieval/permanent',
  'generation/backend-unavailable',
  'generation/invalid-input',
  'generation/permanent',
  'answering/timeout',
  'cost/over-cap',
  'cost/spend-stop',
  'cost/backend-unavailable',
  'grounding/backend-unavailable',
  'audit/backend-unavailable',
  'serving/unexpected',
] as const;

type ListedKind = (typeof APP_ERROR_KINDS)[number];
const _everyKindIsListed: [Exclude<AppError['kind'], ListedKind>] extends [never] ? true : never = true;
const _nothingExtraIsListed: [Exclude<ListedKind, AppError['kind']>] extends [never] ? true : never = true;
void _everyKindIsListed;
void _nothingExtraIsListed;
