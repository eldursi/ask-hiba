/**
 * The `/query` and `/feedback` wire types the frontend reads. The plugin's own files import them
 * from here. The client keeps only the fields the Chat UI draws or sends back.
 */

import type { RagClientErrorKind } from './errors.js';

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
export type RagIndexStatus = {
  [Field in (typeof RAG_INDEX_FIELDS)[number]]: Field extends 'updatedAt' ? string | null : boolean;
};

/** A successful `/query` response. */
export interface RagAnswer {
  answer: string;
  citations: RagCitation[];
  /** Present after the index read, including unknown age on a failed read. `toAnswerView` turns it into the index line and warnings. */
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
 * The error kinds `/query` can report: the backend's `AppError` kinds plus the `request/*` kinds the edge and API Gateway emit. A closed set, so a cap, a pause and a broken backend each
 * get their own heading. It mirrors `errorKinds` in `contracts/query-response.contract.json`,
 * which `test/chat/contract.test.ts` checks.
 */
export const RAG_BACKEND_ERROR_KINDS = [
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
export type RagErrorKind = (typeof RAG_BACKEND_ERROR_KINDS)[number] | RagClientErrorKind | 'unknown_error';

/** An error shape returned by `/query` (non-2xx, or missing `answer`). */
export interface RagError {
  error: string;
  kind: RagErrorKind;
  traceId?: string;
  /** Present after the index read, including unknown age on a failed read. */
  index?: RagIndexStatus;
  /**
   * Set only on a client-synthesised busy error (429/502/503/504 with no contract body):
   * positive seconds from `Retry-After`, or null when the header is missing or not a positive integer.
   */
  retryAfterSeconds?: number | null;
}

/** Discriminated result of a `RagClient.query()` call. Never thrown, always returned. */
export type RagResult = { ok: true; answer: RagAnswer } | { ok: false; status: number; error: RagError };

/** Thumbs-up or thumbs-down. */
type FeedbackVerdict = 'up' | 'down';

/**
 * The wire keys of the optional thumbs-down category. Pinned against the backend by
 * `contracts/query-response.contract.json` `feedbackCategories` - see `test/chat/contract.test.ts`.
 */
export const FEEDBACK_CATEGORIES = ['not-factually-correct', 'outdated', 'missing-source', 'other'] as const;
/** One of the thumbs-down categories in `FEEDBACK_CATEGORIES`. */
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

/**
 * The exact answer text of a refusal that a guardrail block produced. The response has no
 * "blocked" field, so `toAnswerView` picks its title by an exact match. Pinned against the backend by
 * `contracts/query-response.contract.json` `guardrailBlockText` - see `test/chat/contract.test.ts`.
 */
export const GUARDRAIL_BLOCK_TEXT = "I can't help with this request.";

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
