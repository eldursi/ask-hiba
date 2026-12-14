// Transient-error retries and the request rate limit for every source HTTP call (D-61).
//
// Transient: HTTP 429 or 5xx, a timeout (`AbortSignal.timeout` raises a `TimeoutError`), or a broken
// connection (`fetch` raises `TypeError` with a `cause.code` such as `ECONNRESET` or `UND_ERR_SOCKET`).
// A call is tried at most 4 times. Between attempts it waits `Retry-After` (seconds or an HTTP date,
// capped at 60 s) when the server sends one, otherwise full-jitter exponential backoff from 1 s, capped
// at 20 s per wait. 1 policy serves 1 run, and its waits never add up to more than 180 s: a call whose
// next wait would pass that budget fails at once. A call that still fails throws its last error; the
// caller decides what that means (a listing marks the project or space unreadable, a document is unread).
//
// Rate limit: given `callsPerMinute`, the policy starts requests (each attempt) at most that often. It
// decides when to send, never whether to stop. It also counts requests and HTTP 429 answers for the
// `RAG_INGEST_SCOPE_DONE` line.
//
// In a worker call (`sleepBudget` set), a `Retry-After` longer than the call can still sleep throws
// `WaitRequired`: the call saves its progress and Step Functions waits (spec 3.4).

import { pyStrip } from './formats.js';
import { httpDateMillis } from './http-date.js';

export const ATTEMPTS = 4;
export const BASE_WAIT_SECONDS = 1;
export const MAX_WAIT_SECONDS = 20;
export const MAX_RETRY_AFTER_SECONDS = 60;
export const RUN_BUDGET_SECONDS = 180;

/** The `cause.code` values of a `fetch` failure that a retry can cure: a reset or broken connection, and every
 * timeout (R7). */
export const TRANSIENT_CAUSE_CODES: ReadonlySet<string> = new Set([
  'ECONNRESET', 'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_CONNECT_TIMEOUT', 'ETIMEDOUT',
]);

/** A source answer with a status outside 2xx. `headers` gives `Retry-After`. */
export class HttpError extends Error {
  constructor(readonly status: number, readonly url: string, readonly headers: Headers = new Headers()) {
    super(`HTTP ${status} from ${url}`);
    this.name = 'HttpError';
  }
}

/** The source asked for a wait longer than this call can sleep. The worker saves progress and returns `retry`. */
export class WaitRequired extends Error {
  constructor(readonly seconds: number) {
    super(`source asked to wait ${seconds} s`);
    this.name = 'WaitRequired';
  }
}

/**
 * `Retry-After` as seconds: a whole number of seconds, or a date with a zone relative to `now`
 * (`http-date.ts`: IMF-fixdate, RFC 850 and other RFC 2822 forms). Null when it does not parse.
 */
export function retryAfterSeconds(value: string, now: Date): number | null {
  const text = pyStrip(value);
  if (/^[0-9]+$/.test(text)) return Number(text);
  const when = httpDateMillis(text);
  return when === null ? null : Math.max(0, (when - now.getTime()) / 1000);
}

const causeOf = (e: unknown): { code?: unknown; name?: unknown } => (e as { cause?: { code?: unknown; name?: unknown } }).cause ?? {};

/**
 * A reply that is not valid HTTP (D4): undici's `HTTPParserError`, whose
 * `code` is undefined in Node.js 24 and an `HPE_*` code in other undici versions.
 */
const isBrokenResponse = (cause: { code?: unknown; name?: unknown }): boolean =>
  cause.name === 'HTTPParserError' || String(cause.code).startsWith('HPE_');

/** The 1 transient rule (R7): 429, 5xx, a timeout, a reset or broken connection, or a broken response. */
export function isTransient(e: unknown): boolean {
  if (e instanceof HttpError) return e.status === 429 || e.status >= 500;
  if (e instanceof Error && e.name === 'TimeoutError') return true; // AbortSignal.timeout
  if (!(e instanceof TypeError)) return false;
  const cause = causeOf(e);
  return TRANSIENT_CAUSE_CODES.has(String(cause.code)) || isBrokenResponse(cause);
}

function retryAfterOf(e: unknown): number | null {
  const value = e instanceof HttpError ? e.headers.get('retry-after') : null;
  return value ? retryAfterSeconds(value, new Date()) : null;
}

export interface RetryOptions {
  readonly sleep?: (seconds: number) => Promise<void>;
  readonly jitter?: () => number;
  /** Undefined: no rate limit. */
  readonly callsPerMinute?: number;
  /** Monotonic seconds. */
  readonly clock?: () => number;
  /** Seconds this call may still sleep (worker call); undefined outside a worker. */
  readonly sleepBudget?: () => number;
}

const realSleep = (seconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

/** 1 run's retry policy: it holds the run's 180 s wait budget, so a client keeps 1. */
export class RetryPolicy {
  readonly intervalSeconds: number;
  calls = 0;
  http429 = 0;
  /** The last `RateLimit-Remaining` header (sources/http.ts). */
  rateRemaining: string | null = null;
  private spent = 0;
  private nextStart: number | null = null;
  private readonly sleep: (seconds: number) => Promise<void>;
  private readonly jitter: () => number;
  private readonly clock: () => number;
  private readonly sleepBudget: (() => number) | undefined;

  constructor(options: RetryOptions = {}) {
    this.sleep = options.sleep ?? realSleep;
    this.jitter = options.jitter ?? Math.random;
    this.clock = options.clock ?? (() => performance.now() / 1000);
    this.sleepBudget = options.sleepBudget;
    this.intervalSeconds = options.callsPerMinute ? 60 / options.callsPerMinute : 0;
  }

  private async rateLimit(): Promise<void> {
    if (!this.intervalSeconds) return;
    let now = this.clock();
    if (this.nextStart !== null && now < this.nextStart) {
      await this.sleep(this.nextStart - now);
      now = this.nextStart;
    }
    this.nextStart = now + this.intervalSeconds;
  }

  /** The wait after failed attempt `attempt` (1-based). */
  waitFor(attempt: number, e: unknown): number {
    const retryAfter = retryAfterOf(e);
    if (retryAfter !== null) return Math.min(retryAfter, MAX_RETRY_AFTER_SECONDS);
    return this.jitter() * Math.min(MAX_WAIT_SECONDS, BASE_WAIT_SECONDS * 2 ** (attempt - 1));
  }

  /** Run `request`, retrying a transient error; throw the last error when retries end. */
  async call<T>(request: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      await this.rateLimit();
      this.calls += 1;
      try {
        return await request();
      } catch (e) {
        if (e instanceof HttpError && e.status === 429) this.http429 += 1;
        if (attempt === ATTEMPTS || !isTransient(e)) throw e;
        const asked = this.sleepBudget ? retryAfterOf(e) : null;
        if (asked !== null) {
          // Worker call: sleep a Retry-After that fits this call, else hand the wait to Step Functions.
          if (asked > this.sleepBudget!()) throw new WaitRequired(Math.ceil(asked));
          await this.sleep(asked);
          continue;
        }
        const wait = this.waitFor(attempt, e);
        if (this.spent + wait > RUN_BUDGET_SECONDS) throw e;
        this.spent += wait;
        await this.sleep(wait);
      }
    }
  }
}
