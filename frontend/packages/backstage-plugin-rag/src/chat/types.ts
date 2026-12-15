/**
 * The `/query` and `/feedback` wire types the frontend reads. Every frontend package imports them
 * from here. The client keeps only the fields a surface draws or sends back.
 */

/** A single citation attached to an answer. */
export interface RagCitation {
  title?: string;
  sourceUri?: string;
  /** When the source last changed, in epoch seconds. Absent when the source has no date. */
  modifiedAt?: number;
}

/**
 * How old and how complete the index behind an answer is. Pinned by
 * `contracts/query-response.contract.json` `indexFields`.
 * - `updatedAt`: the oldest source sync (ISO 8601), or null when a source has never synced.
 * - `stale`: true when `updatedAt` is null or older than the backend's threshold (default 48 hours).
 * - `partial`: true when a source recorded content it could not update.
 */
export const RAG_INDEX_FIELDS = ['updatedAt', 'stale', 'partial'] as const;
/** The `index` field of a response: the fields are described above `RAG_INDEX_FIELDS`. */
export interface RagIndexStatus {
  updatedAt: string | null;
  stale: boolean;
  partial: boolean;
}

/** A successful `/query` response. */
export interface RagAnswer {
  answer: string;
  citations: RagCitation[];
  /** `toAnswerView` turns it into the index line and warnings. */
  /** Present after the index read, including unknown age on a failed read. */
  index?: RagIndexStatus;
  refused: boolean;
  traceId: string;
  /**
   * The conversation session this answer ended in. Send it back as `RagQueryOptions.sessionId`
   * to ask a follow-up. Absent when the backend returned no session.
   */
  sessionId?: string;
}

/**
 * The error kinds `/query` can report, mirroring the backend's `AppError['kind']`. A closed set,
 * so a cap, a pause and a broken backend each get their own heading. Pinned against the backend
 * by `contracts/query-response.contract.json`.
 */
export const RAG_BACKEND_ERROR_KINDS = [
  'retrieval/backend-unavailable',
  'retrieval/timeout',
  'retrieval/invalid-query',
  'retrieval/permanent',
  'cost/over-cap',
  'cost/spend-stop',
  'cost/backend-unavailable',
  'grounding/backend-unavailable',
  'audit/backend-unavailable',
  'serving/unexpected',
  'request/disallowed-origin',
  'request/unsupported-media-type',
  'request/malformed',
  'request/forbidden',
  'request/rate-limited',
] as const;

/**
 * Every kind the client may hold: the backend's, the ones the client produces itself when there
 * is no response to read, and `'unknown_error'` for a kind this build does not recognise.
 */
export type RagErrorKind =
  | (typeof RAG_BACKEND_ERROR_KINDS)[number]
  | 'network_error'
  | 'timeout'
  | 'cancelled'
  | 'not_allowed'
  | 'unknown_error';

/**
 * What kind of problem this is, from the reader's point of view. Exhaustive on purpose: a new
 * kind is a compile error here, so someone decides what a colleague reads for it.
 */
export type RagErrorTone = 'budget' | 'paused' | 'broken' | 'stopped' | 'rejected' | 'blocked';

/** The tone of an error kind: what sort of problem the reader sees. */
export function errorTone(kind: RagErrorKind): RagErrorTone {
  switch (kind) {
    // A budget, not a fault. The user needs to know it resets, not that something failed.
    case 'cost/over-cap':
      return 'budget';
    // Temporary and deliberate. The Spend stop is an Owner stop: it does not reset by itself,
    // so it is a pause, not a daily allowance.
    case 'cost/spend-stop':
    // Busy: a rate limit or a full service, from the Backstage backend, the API Gateway stage
    // throttle, or a 429/502/503/504 without a contract body. It passes in seconds.
    case 'request/rate-limited':
      return 'paused';
    // The request itself could not be answered as asked - rephrasing or a different question is
    // the next move, which is not the same advice as "try again later".
    case 'retrieval/invalid-query':
    // Rejected at the edge: a malformed body or an unsupported content type is this client's own
    // bug, and a disallowed origin is a deployment that has not been told about this page.
    case 'request/malformed':
    case 'request/unsupported-media-type':
    case 'request/disallowed-origin':
      return 'rejected';
    // The caller stopped it, or the client's own deadline did. Not a failure to report.
    case 'timeout':
    case 'cancelled':
      return 'stopped';
    // A proxy in front of the API refused the request. The next move is to sign in again or ask
    // the proxy's admins: not "try again later" and not "rephrase".
    case 'not_allowed':
    // The API's own 403 in secret-header mode: the caller did not come through the proxy that
    // holds the secret, or the proxy holds a stale one. Same next move as above.
    case 'request/forbidden':
      return 'blocked';
    // Everything else is ours to fix, and the user can only be told that it is being seen.
    case 'retrieval/backend-unavailable':
    case 'retrieval/timeout':
    case 'retrieval/permanent':
    case 'cost/backend-unavailable':
    case 'grounding/backend-unavailable':
    case 'audit/backend-unavailable':
    case 'serving/unexpected':
    case 'network_error':
    case 'unknown_error':
      return 'broken';
  }
}

/** The heading of a busy service; `client.ts` builds its fallback sentence from it. */
export const BUSY_TITLE = 'Ask the docs is busy';

/**
 * The heading a colleague reads above the message: it says which kind of problem this is before
 * they read the backend's own sentence.
 */
export function errorTitle(kind: RagErrorKind): string {
  // Same tone as a pause, but the reader must not think answering was switched off.
  if (kind === 'request/rate-limited') return BUSY_TITLE;
  // The Spend stop stays on until an Owner resets it (it is not the daily cap).
  if (kind === 'cost/spend-stop') return 'Paused: spending limit';
  switch (errorTone(kind)) {
    case 'budget':
      return 'Daily limit reached';
    case 'paused':
      return 'Answering is paused';
    case 'rejected':
      return "Couldn't answer that";
    case 'stopped':
      return 'Request stopped';
    case 'blocked':
      return 'Access refused';
    case 'broken':
      return 'Something went wrong';
  }
}

/** An error shape returned by `/query` (non-2xx, or missing `answer`). */
export interface RagError {
  error: string;
  kind: RagErrorKind;
  traceId?: string;
  /** Present after the index read, including unknown age on a failed read. */
  index?: RagIndexStatus;
}

/** Discriminated result of a `RagClient.query()` call. Never thrown — always returned. */
export type RagResult =
  | { ok: true; answer: RagAnswer }
  | { ok: false; status: number; error: RagError };

/** Thumbs-up or thumbs-down. */
export type FeedbackVerdict = 'up' | 'down';

/**
 * The wire keys of the optional thumbs-down category. Pinned against the backend by
 * `contracts/query-response.contract.json` `feedbackCategories` - see `test/contract.test.ts`.
 */
export const FEEDBACK_CATEGORIES = ['not-factually-correct', 'outdated', 'missing-source', 'other'] as const;
/** One of the thumbs-down categories in `FEEDBACK_CATEGORIES`. */
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

/**
 * The exact answer text of a refusal that a guardrail block produced. The response has no
 * "blocked" field, so `toAnswerView` picks its title by an exact match. Pinned against the backend by
 * `contracts/query-response.contract.json` `guardrailBlockText` - see `test/contract.test.ts`.
 */
export const GUARDRAIL_BLOCK_TEXT = "I can't help with this request.";

/** What the category picker shows for a wire key. */
export function feedbackCategoryLabel(category: FeedbackCategory): string {
  switch (category) {
    case 'not-factually-correct':
      return 'Not factually correct';
    case 'outdated':
      return 'Outdated';
    case 'missing-source':
      return 'Missing source';
    case 'other':
      return 'Other';
  }
}

/** The body of a `/feedback` request. */
export interface RagFeedbackInput {
  traceId: string;
  verdict: FeedbackVerdict;
  /** Optional, only with verdict 'down'; the API answers 400 for a category on 'up'. */
  category?: FeedbackCategory;
  comment?: string;
}

/** The result of a `/feedback` request: `ok` is false when the API refused it or did not answer. */
export interface RagFeedbackResult {
  ok: boolean;
}
