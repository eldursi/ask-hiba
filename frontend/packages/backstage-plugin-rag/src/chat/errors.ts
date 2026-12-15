/**
 * The client-side vocabulary for "the request stopped before the server answered": the deadline,
 * the two abort reasons that tell a deadline apart from a user cancellation, and the copy each
 * one earns.
 */
import type { RagError } from './types.js';

/**
 * Client-side deadline for a `/query` call, in milliseconds. The only home of this number in
 * the plugin's chat code. No response can arrive after API Gateway's 29 s integration timeout plus TLS, so
 * 35 s lets the server's own typed error win the race without leaving the reader at a dead spinner.
 */
export const RAG_QUERY_TIMEOUT_MS = 35_000;

/** The `kind` values `RagClient` produces itself, when there is no backend error body to relay. */
export const RAG_ERROR_KIND = {
  /** The request never completed: DNS, TLS, offline, CORS, a dead proxy. */
  network: 'network_error',
  /** The client's own deadline elapsed before the server answered. */
  timeout: 'timeout',
  /** The caller stopped it: a Stop press, an unmount, or a newer question superseding this one. */
  cancelled: 'cancelled',
  /**
   * A 401 or 403 with no backend error body. Such a response comes from a proxy in front of the
   * API, in practice Backstage. The API's own 403s carry a body, so this kind cannot shadow them.
   */
  notAllowed: 'not_allowed',
} as const;

/** An error kind the client makes itself, not the backend. */
export type RagClientErrorKind = (typeof RAG_ERROR_KIND)[keyof typeof RAG_ERROR_KIND];

/**
 * Abort reasons a caller passes to `AbortController.abort()`.
 *
 * An `AbortSignal` carries its `reason`, and `fetch` rejects with exactly that value, so the
 * reason is the only channel through which the client can learn which abort happened.
 * `useRagQuery` (`hooks.ts`) says why it composes the two sources by hand.
 */
export const RAG_TIMEOUT_ABORT_REASON = 'rag:timeout';
/** The abort reason for a Stop, a newer question or an unmount: reported as `cancelled`. */
export const RAG_CANCEL_ABORT_REASON = 'rag:cancelled';

/**
 * The sentence to show a user for a given error.
 *
 * Client-produced aborts get purpose-written copy, because their raw `error` string is a runtime
 * artefact ("signal is aborted without reason") that explains nothing.
 *
 * Everything else is passed through untouched. That is safe only because `/query` sanitises its
 * own error strings: `messageForError` in `src/modules/serving/handler.ts` returns caller-facing
 * copy and keeps internal detail (internal reason, raw AWS SDK message) in the audit record. The
 * invariant lives at the serving boundary and is pinned by `handler.test.ts` ("does not leak
 * internal detail to the caller").
 */
export function ragErrorMessage(error: RagError): string {
  switch (error.kind) {
    case RAG_ERROR_KIND.timeout:
      return (
        `No response after ${Math.round(RAG_QUERY_TIMEOUT_MS / 1000)} seconds, so the request was ` +
        'stopped. The service may be busy — please try again.'
      );
    case RAG_ERROR_KIND.cancelled:
      return 'Request cancelled.';
    // Purpose-written: a 401 or 403 with no backend sentence (in practice from Backstage),
    // and the API's own shared-secret refusal, whose body says only "forbidden".
    case RAG_ERROR_KIND.notAllowed:
    case 'request/forbidden':
      return 'Ask the docs refused this request. If you use Backstage, sign in again.';
    default:
      return error.error;
  }
}
