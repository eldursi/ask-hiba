// `AskHibaClient`: calls `/query` and `/feedback` and turns every outcome into a value (`AskHibaResult`).
// It never rejects, and it validates the wire shape here so the Chat UI renders without guards.
// Pinned against the backend by `contracts/query-response.contract.json`.
import { ASK_HIBA_ERROR_KIND, ASK_HIBA_TIMEOUT_ABORT_REASON, type AskHibaClientErrorKind } from './errors.js';
import { ASK_HIBA_BACKEND_ERROR_KINDS } from './types.js';
import type {
  AskHibaAnswer,
  AskHibaErrorKind,
  AskHibaCitation,
  AskHibaIndexStatus,
  AskHibaError,
  AskHibaFeedbackInput,
  AskHibaFeedbackResult,
  AskHibaResult,
} from './types.js';

/**
 * Where the API lives, resolved per request: Backstage's `discoveryApi.getBaseUrl('ask-hiba')` is a
 * promise because the frontend and backend need not share an origin.
 */
type AskHibaApiBaseUrl = () => string | Promise<string>;

/** How `AskHibaClient` finds the API and calls it. */
interface AskHibaClientOptions {
  /** Resolves the base URL of the `/query` + `/feedback` API, e.g. `http://backstage/api/ask-hiba`. */
  apiBaseUrl: AskHibaApiBaseUrl;
  /** The `fetch` to call: Backstage's `fetchApi.fetch`, which carries the user's sign-in. */
  fetchImpl: typeof fetch;
}

/** Options for any request: `/query` or `/feedback`. */
interface AskHibaRequestOptions {
  /**
   * Aborts the in-flight request. Passed straight to `fetch`, so the connection is actually torn
   * down rather than merely ignored - the difference between "the user stopped waiting" and "the
   * browser is still holding a socket open for a tab that no longer exists".
   *
   * Abort with one of the `ASK_HIBA_*_ABORT_REASON` values (see `errors.ts`) to have the resulting
   * error come back as `kind: 'timeout'` or `kind: 'cancelled'`; a bare `abort()` is reported as
   * a cancellation.
   */
  signal?: AbortSignal;
}

/** Options for a `/query` request. */
interface AskHibaQueryOptions extends AskHibaRequestOptions {
  /**
   * The conversation to continue: the `sessionId` of the previous answer, sent as
   * `x-ask-hiba-session-id`. Omit it for the first question of a conversation.
   */
  sessionId?: string;
}

/**
 * Framework-agnostic client for the ask-hiba backend's `/query` and `/feedback` endpoints.
 * Never throws on HTTP-level failures (4xx/5xx) or malformed bodies - those are reported
 * through the returned discriminated result. Only truly unexpected internal errors would
 * escape as a rejected promise, and both public methods guard against that themselves.
 */
export class AskHibaClient {
  private readonly apiBaseUrl: AskHibaApiBaseUrl;
  private readonly fetchImpl: typeof fetch;

  constructor(options: AskHibaClientOptions) {
    this.apiBaseUrl = options.apiBaseUrl;
    this.fetchImpl = options.fetchImpl;
  }

  private async resolveBaseUrl(signal?: AbortSignal): Promise<string> {
    return normalizeBaseUrl(await raceAbort(Promise.resolve(this.apiBaseUrl()), signal));
  }

  /** POST `/query` with `{ text }`. Resolves to `{ok:true, answer}` or `{ok:false, status, error}` - never rejects. */
  async query(text: string, opts?: AskHibaQueryOptions): Promise<AskHibaResult> {
    const signal = opts?.signal;

    // Short-circuit an already-aborted signal. `fetch` would do this itself, but a host-supplied
    // `fetchImpl` (Backstage's wrapper, a proxy, a polyfill) need not, and an abort that still
    // sends the request bills a query nobody is waiting for.
    if (signal?.aborted) {
      return { ok: false, status: 0, error: toRequestError(signal.reason, signal) };
    }

    let baseUrl: string;
    try {
      baseUrl = await this.resolveBaseUrl(signal);
    } catch (err) {
      // A host that cannot tell us where the API is cannot be asked a question. Reported as a
      // normal error result, because this method's contract is that it never rejects.
      return { ok: false, status: 0, error: toRequestError(err, signal, 'Could not resolve the ask-hiba API URL') };
    }

    // Re-checked, because resolving the base URL is an async round-trip in Backstage
    // (`discoveryApi.getBaseUrl()`). An abort inside that window must not send the request: a
    // `fetchImpl` that ignores an already-aborted signal would wait on it forever.
    if (signal?.aborted) {
      return { ok: false, status: 0, error: toRequestError(signal.reason, signal) };
    }

    let response: Response;
    try {
      response = await this.fetchImpl(`${baseUrl}/query`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(opts?.sessionId ? { 'x-ask-hiba-session-id': opts.sessionId } : {}),
        },
        body: JSON.stringify({ text }),
        ...(signal ? { signal } : {}),
      });
    } catch (err) {
      return { ok: false, status: 0, error: toRequestError(err, signal) };
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch (err) {
      // An abort can land here too: the headers arrived, the body read did not finish, so the abort
      // check comes first: an abort wins over the body error.
      if (isBackendRefusal(response.status) && !signal?.aborted) {
        return { ok: false, status: response.status, error: toNotAllowedError(response.status) };
      }
      return {
        ok: false,
        status: response.status,
        error: toRequestError(err, signal, 'Response body was not valid JSON'),
      };
    }

    const answer = response.ok ? toAskHibaAnswer(body) : null;
    if (answer) {
      return { ok: true, answer };
    }

    return {
      ok: false,
      status: response.status,
      error: toAskHibaError(body, response.status, response.headers.get('retry-after')),
    };
  }

  /** POST `/feedback`. Resolves to `{ok:true}` on a 2xx response, `{ok:false}` otherwise - never rejects. */
  async submitFeedback(input: AskHibaFeedbackInput, opts?: AskHibaRequestOptions): Promise<AskHibaFeedbackResult> {
    const signal = opts?.signal;
    if (signal?.aborted) return { ok: false };
    try {
      const baseUrl = await this.resolveBaseUrl(signal);
      if (signal?.aborted) return { ok: false };
      const response = await this.fetchImpl(`${baseUrl}/feedback`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input),
        ...(signal ? { signal } : {}),
      });
      return { ok: response.ok };
    } catch {
      // Feedback has no error display beyond ok/not-ok, so an abort needs no kind of its own
      // here - a cancelled report is simply a report that did not land.
      return { ok: false };
    }
  }
}

/**
 * Settles with `promise`, or rejects with the signal's reason the moment the signal aborts. The
 * abort listener is removed once `promise` settles, and a rejection of `promise` after an abort
 * is swallowed here, so it is not reported as unhandled.
 */
const raceAbort = <T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> => {
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      promise.catch(() => {});
      reject(signal.reason);
      return;
    }
    const onAbort = (): void => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
};

const normalizeBaseUrl = (apiBaseUrl: string): string => {
  return apiBaseUrl.replace(/\/+$/, '');
};

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null;
};

/**
 * Turn a `/query` body into a complete `AskHibaAnswer`, or null if it is not an answer at all.
 *
 * The guarantee lives here, not as `?? []` at each render site: a caller that receives
 * `{ok: true}` can render every field without a guard (a missing `citations` would crash the
 * render, and the Chat UI mounts no error boundary). Fields the Chat UI does not use are dropped, so a
 * backend change cannot leak an unvalidated value into the UI.
 */
const toAskHibaAnswer = (body: unknown): AskHibaAnswer | null => {
  if (!isRecord(body) || typeof body.answer !== 'string') return null;
  return {
    answer: body.answer,
    citations: toAskHibaCitations(body.citations),
    index: toAskHibaIndex(body.index),
    refused: typeof body.refused === 'boolean' ? body.refused : false,
    traceId: typeof body.traceId === 'string' ? body.traceId : '',
    ...(typeof body.sessionId === 'string' && body.sessionId !== '' ? { sessionId: body.sessionId } : {}),
  };
};

/**
 * `index` is all-or-nothing: an object missing any of its three fields, or with a wrong type, is
 * dropped, so the UI never shows an age or a warning built from a half-read value. No `index`
 * reads as "no index line", not as an error.
 */
const toAskHibaIndex = (value: unknown): AskHibaIndexStatus | undefined => {
  if (!isRecord(value)) return undefined;
  const { updatedAt, stale, partial } = value;
  if (
    (typeof updatedAt !== 'string' && updatedAt !== null) ||
    typeof stale !== 'boolean' ||
    typeof partial !== 'boolean'
  ) {
    return undefined;
  }
  return { updatedAt, stale, partial };
};

/** Citations are evidence: a malformed entry is dropped rather than rendered as a broken card. */
const toAskHibaCitations = (value: unknown): AskHibaCitation[] => {
  if (!Array.isArray(value)) return [];
  const citations: AskHibaCitation[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const citation: AskHibaCitation = {};
    if (typeof entry.title === 'string') citation.title = entry.title;
    if (typeof entry.sourceUri === 'string') citation.sourceUri = entry.sourceUri;
    if (typeof entry.modifiedAt === 'number' && Number.isFinite(entry.modifiedAt)) {
      citation.modifiedAt = entry.modifiedAt;
    }
    citations.push(citation);
  }
  return citations;
};

// A kind this build does not recognise narrows to 'unknown_error', which `errorClassification` treats
// as an error. The backend may ship a new kind before the client is redeployed; that must become an
// error, not throw.
const isBackendErrorKind = (value: unknown): value is (typeof ASK_HIBA_BACKEND_ERROR_KINDS)[number] => {
  return ASK_HIBA_BACKEND_ERROR_KINDS.some((kind) => kind === value);
};

const toAskHibaErrorKind = (value: unknown): AskHibaErrorKind => {
  return isBackendErrorKind(value) ? value : 'unknown_error';
};

const toAskHibaError = (body: unknown, status: number, retryAfter: string | null): AskHibaError => {
  if (isRecord(body) && typeof body.error === 'string') {
    return {
      error: body.error,
      kind: toAskHibaErrorKind(body.kind),
      traceId: typeof body.traceId === 'string' ? body.traceId : undefined,
      index: toAskHibaIndex(body.index),
    };
  }
  // Reached only when the response carried no `{error}` to relay.
  if (isBackendRefusal(status)) return toNotAllowedError(status);
  if (isBusy(status)) {
    const retryAfterSeconds = parseRetryAfterSeconds(retryAfter);
    return {
      error: `busy (HTTP ${status})`,
      kind: ASK_HIBA_ERROR_KIND.busy,
      ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
    };
  }
  return { error: `Request failed with status ${status}`, kind: 'unknown_error' };
};

/**
 * True for the statuses of a busy or failing gateway. API Gateway answers a throttle, a gateway
 * error or a gateway timeout with its own `{"message": ...}` body, which has no `error` to relay.
 * A 500 is not here: the Backstage backend turns the gateway 500 of a throttled Lambda into a 503
 * with a contract body, and any other 500 is a fault, not a busy service.
 * A non-JSON body does not reach this function (it stays `network_error`).
 */
const isBusy = (status: number): boolean => {
  return status === 429 || status === 502 || status === 503 || status === 504;
};

/**
 * Positive whole seconds from `Retry-After`, or undefined when the header is missing, an HTTP date,
 * hidden by CORS, or not positive. `askHibaErrorMessage` turns it into the sentence a user reads.
 */
const parseRetryAfterSeconds = (retryAfter: string | null): number | undefined => {
  const trimmed = retryAfter?.trim() ?? '';
  if (!/^\d+$/.test(trimmed)) return undefined;
  const seconds = Number(trimmed);
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : undefined;
};

/**
 * True for the statuses the Backstage backend uses to refuse a request. In its default mode the API has no
 * authentication, so only the Backstage backend, in front of it, sends these.
 */
const isBackendRefusal = (status: number): boolean => {
  return status === 401 || status === 403;
};

/**
 * A 401 or 403 with no `{error}` to relay: the Backstage backend refused the request.
 *
 * Needed in two places because the Backstage backend may answer with its own JSON (which parses but carries no
 * `error`) or with a non-JSON body (which fails `response.json()`). Both are the same fact for the
 * reader. `error` holds the technical cause; the sentence a user reads comes from
 * `askHibaErrorMessage`, which owns the copy for every client-produced kind.
 */
const toNotAllowedError = (status: number): AskHibaError => {
  return {
    error: `refused before it reached the answer service (HTTP ${status})`,
    kind: ASK_HIBA_ERROR_KIND.notAllowed,
  };
};

const toNetworkError = (err: unknown, fallbackMessage = 'Network error'): AskHibaError => {
  const message = err instanceof Error ? err.message : fallbackMessage;
  return { error: message, kind: ASK_HIBA_ERROR_KIND.network };
};

/**
 * Map a failed request to an error, telling an abort apart from a genuine network failure: a dead
 * connection, a Stop press and the client's own deadline need 3 different sentences.
 */
const toRequestError = (err: unknown, signal?: AbortSignal, fallbackMessage?: string): AskHibaError => {
  const abortKind = abortKindOf(err, signal);
  if (abortKind === ASK_HIBA_ERROR_KIND.timeout) {
    return { error: 'The request timed out.', kind: abortKind };
  }
  if (abortKind === ASK_HIBA_ERROR_KIND.cancelled) {
    return { error: 'The request was cancelled.', kind: abortKind };
  }
  return toNetworkError(err, fallbackMessage);
};

/** `'timeout'` / `'cancelled'` if this failure was an abort, `null` if it was a real failure. */
const abortKindOf = (err: unknown, signal?: AbortSignal): AskHibaClientErrorKind | null => {
  const errName = nameOf(err);
  // The signal is the authority: a host `fetchImpl` may reject with its own wrapper error rather
  // than the spec'd AbortError, so an aborted signal counts even when the name says otherwise.
  if (!signal?.aborted && errName !== 'AbortError' && errName !== 'TimeoutError') {
    return null;
  }
  // A host `fetchImpl` such as Backstage's `fetchApi` can reject with its own TimeoutError.
  const isTimeout =
    errName === 'TimeoutError' ||
    signal?.reason === ASK_HIBA_TIMEOUT_ABORT_REASON ||
    err === ASK_HIBA_TIMEOUT_ABORT_REASON;
  return isTimeout ? ASK_HIBA_ERROR_KIND.timeout : ASK_HIBA_ERROR_KIND.cancelled;
};

const nameOf = (value: unknown): string => {
  return isRecord(value) && typeof value.name === 'string' ? value.name : '';
};
