// HTTP doubles: replies, the error shapes the real `fetch` (undici) raises, and a retry policy that never
// really waits. The error shapes were read from Node.js 24:
// a reset socket is `TypeError('fetch failed')` with `cause.code` `UND_ERR_SOCKET`, a body cut mid-read is
// `TypeError('terminated')` with the same code, and `AbortSignal.timeout` aborts with a `TimeoutError`
// DOMException.
import { vi } from 'vitest';
import { HttpError, RetryPolicy } from '../../core/retry.js';

/** A JSON reply as `fetch` returns it. */
export const jsonResponse = (body: unknown, headers: Record<string, string> = {}, status = 200): Response => {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
};

/** An error reply; `retryAfter` sets the `Retry-After` header. */
export const errorResponse = (status: number, retryAfter?: number | string): Response => {
  return new Response('error', {
    status,
    headers: retryAfter === undefined ? {} : { 'retry-after': String(retryAfter) },
  });
};

/** The `HttpError` the source client raises for an error reply. */
export const httpError = (url: string, status: number, retryAfter?: number): HttpError => {
  return new HttpError(status, url, new Headers(retryAfter === undefined ? {} : { 'retry-after': String(retryAfter) }));
};

/** undici: the connection failed before a reply (`ECONNRESET`, `UND_ERR_SOCKET`, ...). */
export const fetchFailed = (code: string | undefined): TypeError => {
  const cause = Object.assign(new Error('other side closed'), code === undefined ? {} : { code });
  return new TypeError('fetch failed', { cause });
};

/**
 * undici: a reply that is not valid HTTP/1.1 (a bad status line or header). Read from Node.js 24.22: the cause is an
 * `HTTPParserError` whose `code` is undefined; other undici versions set an `HPE_*` code.
 */
export const parserError = (code?: string): TypeError => {
  const cause = Object.assign(new Error('Response does not match the HTTP/1.1 protocol (Invalid header token)'), {
    name: 'HTTPParserError',
    code,
  });
  return new TypeError('fetch failed', { cause });
};

/** undici: the body was cut while it was read (`res.text()`). */
export const terminated = (): TypeError => {
  return new TypeError('terminated', {
    cause: Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' }),
  });
};

/** `AbortSignal.timeout` fired. */
export const timeoutError = (): DOMException => {
  return new DOMException('The operation was aborted due to timeout', 'TimeoutError');
};

/**
 * A retry policy for a test. It sets `Math.random` to 0 (restore with `vi.restoreAllMocks`), so a backoff wait is 0 s and
 * a test does not sleep; a `Retry-After` is still slept, so a test that sends one uses `fakeWaits`.
 */
export const noWaitRetry = (): RetryPolicy => {
  vi.spyOn(Math, 'random').mockReturnValue(0);
  return new RetryPolicy({ sleepBudget: () => 100 });
};

/** A retry policy that hands every `Retry-After` to Step Functions (`WaitRequired`) and never sleeps one. */
export const noSleepRetry = (): RetryPolicy => {
  vi.spyOn(Math, 'random').mockReturnValue(0);
  return new RetryPolicy({ sleepBudget: () => 0 });
};

/** Fake timers. `waits` collects the seconds of every wait the code under test starts; `settled` runs those waits. */
export const fakeWaits = (): { waits: number[] } => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'performance'] });
  const waits: number[] = [];
  const timer = globalThis.setTimeout;
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
    waits.push((ms ?? 0) / 1000);
    return timer(fn, ms);
  }) as typeof setTimeout);
  return { waits };
};

/** Run the fake timers until `promise` settles, then return it. */
export const settled = async <T>(promise: Promise<T>): Promise<T> => {
  let done = false;
  promise.then(
    () => {
      done = true;
    },
    () => {
      done = true;
    },
  );
  while (!done) await vi.advanceTimersToNextTimerAsync();
  return promise;
};

/** A `fetch` that answers from `route`; it records every URL and its init. */
export type Route = (url: URL, init: RequestInit) => Response | Promise<Response>;

export interface FakeFetch {
  readonly fetch: typeof fetch;
  readonly urls: string[];
  readonly inits: RequestInit[];
}

export const fakeFetch = (route: Route): FakeFetch => {
  const urls: string[] = [];
  const inits: RequestInit[] = [];
  const fetchFn = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    urls.push(url);
    inits.push(init);
    return route(new URL(url), init);
  }) as typeof fetch;
  return { fetch: fetchFn, urls, inits };
};
