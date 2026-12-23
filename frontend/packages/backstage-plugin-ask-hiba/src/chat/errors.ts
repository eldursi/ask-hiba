/**
 * The client-side vocabulary for "the request stopped before the server answered": the deadline,
 * the two abort reasons that tell a deadline apart from a user cancellation, and the kinds the
 * client produces itself. The wording for them is in `answer-view-model.ts`.
 */
/**
 * Client-side deadline for a `/query` call, in milliseconds. The only home of this number in
 * the plugin's chat code. No response can arrive after API Gateway's 29 s integration timeout plus TLS, so
 * 35 s lets the server's own typed error win the race without leaving the reader at a dead spinner.
 * The backend plugin has the same 35 s deadline (`DEFAULT_TIMEOUT_MS`). This one starts first and
 * wins, so the plugin's `TIMED_OUT` answer serves only a host that sets `askHiba.timeoutMs` lower.
 */
export const ASK_HIBA_QUERY_TIMEOUT_MS = 35_000;

/** The `kind` values `AskHibaClient` produces itself, when there is no backend error body to relay. */
export const ASK_HIBA_ERROR_KIND = {
  /** The request never completed: DNS, TLS, offline, CORS, a dead proxy. */
  network: 'network_error',
  /** The client's own deadline elapsed before the server answered. */
  timeout: 'timeout',
  /** The caller stopped it: a Stop press, an unmount, or a newer question superseding this one. */
  cancelled: 'cancelled',
  /**
   * A 401 or 403 with no backend error body. Such a response comes from the Backstage backend in front of the
   * API. The API's own 403s carry a body, so this kind cannot shadow them.
   */
  notAllowed: 'not_allowed',
  /**
   * A 429, 502, 503 or 504 with no backend error body: API Gateway's own throttle or gateway
   * failure. `retryAfterSeconds` holds the wait when the response named one.
   */
  busy: 'busy',
} as const;

/** An error kind the client makes itself, not the backend. */
export type AskHibaClientErrorKind = (typeof ASK_HIBA_ERROR_KIND)[keyof typeof ASK_HIBA_ERROR_KIND];

/**
 * Abort reasons a caller passes to `AbortController.abort()`.
 *
 * An `AbortSignal` carries its `reason`, and `fetch` rejects with exactly that value, so the
 * reason is the only channel through which the client can learn which abort happened.
 * `useAskHibaQuery` (`hooks.ts`) says why it composes the two sources by hand.
 */
export const ASK_HIBA_TIMEOUT_ABORT_REASON = 'ask-hiba:timeout';
/** The abort reason for a Stop, a newer question or an unmount: reported as `cancelled`. */
export const ASK_HIBA_CANCEL_ABORT_REASON = 'ask-hiba:cancelled';
