// Twin of test_retry.py: `RetryPolicy` (ingestion/core/retry.ts), transient-error retries and the request
// rate limit. The transient errors are the shapes the real `fetch` raises (support/fake-http.ts).
import { describe, expect, it } from 'vitest';
import { HttpError, RetryPolicy, WaitRequired, isTransient, retryAfterSeconds } from '../core/retry.js';
import { SleepRecorder, fetchFailed, httpError, parserError, terminated, timeoutError } from './support/fake-http.js';

function failing(...errors: unknown[]): () => Promise<string> {
  const queue = [...errors];
  return async () => {
    if (queue.length > 0) throw queue.shift();
    return 'ok';
  };
}

describe('TestRetryPolicy', () => {
  it('retry after accepts seconds and http dates without shortening', () => {
    const now = new Date(Date.UTC(2026, 11, 2, 12, 0));
    expect(retryAfterSeconds('900', now)).toBe(900);
    expect(retryAfterSeconds('Wed, 02 Dec 2026 12:15:00 GMT', now)).toBe(900);
    expect(retryAfterSeconds('Wed, 02 Dec 2026 11:59:00 GMT', now)).toBe(0);
    expect(retryAfterSeconds('invalid', now)).toBeNull();
  });

  it('full jitter backoff from 1s capped at 20s', async () => {
    const sleep = new SleepRecorder();
    const policy = new RetryPolicy({ sleep: sleep.sleep, jitter: () => 1 });
    expect(await policy.call(failing(httpError('u', 500), httpError('u', 500), httpError('u', 500)))).toBe('ok');
    expect(sleep.waits).toEqual([1, 2, 4]);
    const jittered = new SleepRecorder();
    await new RetryPolicy({ sleep: jittered.sleep, jitter: () => 0.5 }).call(failing(httpError('u', 502)));
    expect(jittered.waits).toEqual([0.5]);
  });

  it('a Retry-After outside a worker is capped at 60 s', async () => {
    const sleep = new SleepRecorder();
    const policy = new RetryPolicy({ sleep: sleep.sleep, jitter: () => 1 });
    await policy.call(failing(httpError('u', 500), httpError('u', 500), httpError('u', 429, 300)));
    expect(sleep.waits.at(-1)).toBe(60);
  });

  it('timeouts connection resets and broken responses are transient', async () => {
    const sleep = new SleepRecorder();
    const errors = [timeoutError(), fetchFailed('ECONNRESET'), fetchFailed('UND_ERR_SOCKET'), terminated(),
      fetchFailed('UND_ERR_HEADERS_TIMEOUT')];
    expect(await new RetryPolicy({ sleep: sleep.sleep, jitter: () => 1 }).call(failing(...errors.slice(0, 3)))).toBe('ok');
    expect(await new RetryPolicy({ sleep: sleep.sleep, jitter: () => 1 }).call(failing(...errors.slice(3)))).toBe('ok');
    expect(sleep.waits).toHaveLength(5);
  });

  it('permanent http errors are not retried', async () => {
    const sleep = new SleepRecorder();
    await expect(new RetryPolicy({ sleep: sleep.sleep }).call(failing(httpError('u', 404)))).rejects.toBeInstanceOf(HttpError);
    expect(sleep.waits).toEqual([]);
  });

  it('four attempts at most', async () => {
    const policy = new RetryPolicy({ sleep: new SleepRecorder().sleep, jitter: () => 0 });
    await expect(policy.call(failing(...Array.from({ length: 4 }, () => httpError('u', 503))))).rejects.toBeInstanceOf(HttpError);
  });

  // Retry-After takes RFC 850 and other RFC 2822 forms; a date with no zone (asctime, -0000) is refused.
  it('Retry-After takes RFC 850 and RFC 2822 forms, with the exact seconds', () => {
    const now = new Date('2026-12-04T12:00:00Z');
    const cases: [string, number | null][] = [
      ["120", 120],
      [" 120 ", 120],
      ["Fri, 04 Dec 2026 12:15:00 GMT", 900],
      ["Friday, 04-Dec-26 12:15:00 GMT", 900],
      ["Fri Dec  4 12:15:00 2026", null],
      ["Fri, 04 Dec 2026 13:15:00 +0100", 900],
      ["04 Dec 2026 12:15 GMT", 900],
      ["Fri, 04 Dec 2026 12:15:00 -0000", null],
      ["Fri, 04 Dec 2026 07:15:00 EST", 900],
      ["Fri, 4 Dec 26 12:15:00 UT", 900],
      ["Fri, 04 Dec 2026 12:15:00", null],
      ["Fri, 04 Dec 2026 11:00:00 GMT", 0],
      ["December 4 2026 12:15:00 GMT", 900],
      ["Fri, 04 Dec 2026 12.15.00 GMT", 900],
      ["Fri, 04 Dec 2026 12:15:00 XYZ", null],
      ["Fri, 04 Dec 2026 12:15:00 +9999", null],
      ["Fri, 31 Feb 2026 12:15:00 GMT", null],
      ["Fri, 04 Dec 2026 24:00:00 GMT", null],
      ["invalid", null],
      ["", null],
      ["1.5", null],
      ["-5", null],
      ["Fri,04 Dec 2026 12:15:00 GMT", 900],
      ["Thursday, 04-Dec-69 12:15:00 GMT", 0],
      ["Fri, 04 Dec 2026 12:15:00+0000", 900],
      ["Fri, 04 Dec 2026 12:15:00 gmt", 900],
    ];
    for (const [input, seconds] of cases) expect([input, retryAfterSeconds(input, now)]).toEqual([input, seconds]);
  });

  // A broken or incomplete HTTP reply is transient, a broken response.
  it('a reply that is not valid HTTP (an undici parser error) is transient, as a broken response', async () => {
    expect(isTransient(parserError())).toBe(true);
    expect(isTransient(parserError('HPE_INVALID_CONSTANT'))).toBe(true);
    expect(isTransient(fetchFailed('HPE_INVALID_HEADER_TOKEN'))).toBe(true);
    const sleep = new SleepRecorder();
    expect(await new RetryPolicy({ sleep: sleep.sleep, jitter: () => 1 }).call(failing(parserError(), terminated()))).toBe('ok');
    expect(sleep.waits).toHaveLength(2);
  });

  // Added: the 1 transient rule, case by case.
  it('only the listed fetch failures are transient', () => {
    expect(isTransient(fetchFailed(undefined))).toBe(false); // for example a refused redirect
    expect(isTransient(fetchFailed('ENOTFOUND'))).toBe(false);
    expect(isTransient(new TypeError('not a fetch failure'))).toBe(false);
    expect(isTransient(new SyntaxError('Unexpected end of JSON input'))).toBe(false);
    expect(isTransient(httpError('u', 429))).toBe(true);
    expect(isTransient(httpError('u', 499))).toBe(false);
  });

  // Added: every socket timeout is transient, the connect and body timeouts too.
  it('connect body and socket timeouts are transient', () => {
    for (const code of ['UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'ETIMEDOUT']) {
      expect(isTransient(fetchFailed(code))).toBe(true);
    }
  });

  // Added: the 180 s budget of 1 run. 3 waits of 60 s use it all; the next call fails at once.
  it('the waits of 1 run never add up to more than 180 s', async () => {
    const sleep = new SleepRecorder();
    const policy = new RetryPolicy({ sleep: sleep.sleep, jitter: () => 0 });
    expect(await policy.call(failing(httpError('u', 503, 60), httpError('u', 503, 60), httpError('u', 503, 60)))).toBe('ok');
    expect(sleep.waits).toEqual([60, 60, 60]);
    await expect(policy.call(failing(httpError('u', 503, 1)))).rejects.toBeInstanceOf(HttpError);
    expect(sleep.waits).toEqual([60, 60, 60]);
  });

  // Added: the call budget of a worker. A Retry-After that fits is slept in full and not counted
  // in the 180 s budget; one longer than the call can sleep becomes WaitRequired.
  it('a worker sleeps a retry after that fits and hands a longer one to step functions', async () => {
    const sleep = new SleepRecorder();
    const policy = new RetryPolicy({ sleep: sleep.sleep, jitter: () => 0, sleepBudget: () => 100 });
    expect(await policy.call(failing(httpError('u', 429, 90)))).toBe('ok');
    expect(sleep.waits).toEqual([90]);
    const waited = policy.call(failing(httpError('u', 429, 101)));
    await expect(waited).rejects.toBeInstanceOf(WaitRequired);
    await expect(policy.call(failing(httpError('u', 429, 101)))).rejects.toMatchObject({ name: 'WaitRequired', seconds: 101 });
  });
});

describe('TestRequestRateLimit', () => {
  it('requests start at most 80 a minute and 429s are counted', async () => {
    let now = 0;
    const slept: number[] = [];
    const sleep = async (s: number): Promise<void> => {
      slept.push(s);
      now += s;
    };
    const policy = new RetryPolicy({ sleep, jitter: () => 0, callsPerMinute: 80, clock: () => now });
    await policy.call(async () => 'a');
    await policy.call(async () => 'b');
    await expect(policy.call(failing(...Array.from({ length: 4 }, () => httpError('u', 429))))).rejects.toBeInstanceOf(HttpError);
    expect(policy.calls).toBe(6); // 2, then 1 request tried 4 times
    expect(policy.http429).toBe(4);
    expect(slept[0]).toBeCloseTo(0.75);
    expect(now).toBeCloseTo(5 * 0.75); // the backoff waits (0 with no jitter) do not add
  });
});
