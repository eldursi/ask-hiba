// Transient-error retries and the request rate limit for every source HTTP call (D-61).
//
// Transient: HTTP 429 or 5xx, a timeout (`AbortSignal.timeout` raises a `TimeoutError`), or a broken
// connection (`fetch` raises `TypeError` with a `cause.code` such as `ECONNRESET` or `UND_ERR_SOCKET`).
// A call is tried at most 4 times. Between attempts it waits `Retry-After` (seconds or an HTTP date)
// when the server sends one, otherwise full-jitter exponential backoff from 1 s, capped at 20 s per wait.
// Outside a worker call, a `Retry-After` wait is capped at 60 s, 1 policy serves 1 run, and its waits never
// add up to more than 180 s: a call whose next wait would pass that budget fails at once. A call that still
// fails throws its last error; the caller decides what that means (a listing marks the project or space
// unreadable, a document is unread).
//
// Rate limit: given `callsPerMinute`, the policy starts requests (each attempt) at most that often. It
// decides when to send, never whether to stop. It also counts requests and HTTP 429 answers for the
// `RAG_INGEST_SCOPE_DONE` line.
//
// In a worker call (`sleepBudget` set), a `Retry-After` is not capped and does not count against the 180 s
// budget: the call sleeps it when it fits the time left, otherwise it throws `WaitRequired`, saves its
// progress and Step Functions waits.


const ATTEMPTS = 4;
const BASE_WAIT_SECONDS = 1;
const MAX_WAIT_SECONDS = 20;
const MAX_RETRY_AFTER_SECONDS = 60;
const RUN_BUDGET_SECONDS = 180;

/** The `cause.code` values of a `fetch` failure that a retry can cure: a reset or broken connection, and every
 * timeout. */
const TRANSIENT_CAUSE_CODES: ReadonlySet<string> = new Set([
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

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// The IMF-fixdate of RFC 9110, the form `Retry-After` uses: `Fri, 04 Dec 2026 12:15:00 GMT`.
const IMF_FIXDATE = /^[A-Z][a-z]{2}, (\d{2}) ([A-Z][a-z]{2}) (\d{4}) (\d{2}):(\d{2}):(\d{2}) GMT$/;

/** `Retry-After` as seconds: a whole number of seconds, or an IMF-fixdate relative to `now`. Null when it is neither. */
export function retryAfterSeconds(value: string, now: Date): number | null {
  const text = value.trim();
  if (/^[0-9]+$/.test(text)) return Number(text);
  const m = IMF_FIXDATE.exec(text);
  const month = m ? MONTHS.indexOf(m[2]!) : -1;
  if (!m || month < 0) return null;
  const [day, year, hour, minute, second] = [m[1], m[3], m[4], m[5], m[6]].map(Number) as [number, number, number, number, number];
  const at = new Date(Date.UTC(year, month, day, hour, minute, second));
  if (at.getUTCMonth() !== month || at.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) return null;
  return Math.max(0, (at.getTime() - now.getTime()) / 1000);
}

const causeOf = (e: unknown): { code?: unknown; name?: unknown } => (e as { cause?: { code?: unknown; name?: unknown } }).cause ?? {};

/**
 * A reply that is not valid HTTP: undici's `HTTPParserError`, whose
 * `code` is undefined in Node.js 24 and an `HPE_*` code in other undici versions.
 */
const isBrokenResponse = (cause: { code?: unknown; name?: unknown }): boolean =>
  cause.name === 'HTTPParserError' || String(cause.code).startsWith('HPE_');

/** The 1 transient rule: 429, 5xx, a timeout, a reset or broken connection, or a broken response. */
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
  private waitFor(attempt: number, e: unknown): number {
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
