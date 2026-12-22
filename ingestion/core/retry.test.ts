// `RetryPolicy` (ingestion/core/retry.ts), transient-error retries and the request
// rate limit. The transient errors are the shapes the real `fetch` raises (support/fake-http.ts).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpError, RetryPolicy, WaitRequired, isTransient, retryAfterSeconds } from './retry.js';
import {
  fakeWaits,
  fetchFailed,
  httpError,
  parserError,
  settled,
  terminated,
  timeoutError,
} from '../tests/support/fake-http.js';

const failing = (...errors: unknown[]): (() => Promise<string>) => {
  const queue = [...errors];
  return async () => {
    if (queue.length > 0) throw queue.shift();
    return 'ok';
  };
};

const policy = (callsPerMinute?: number, sleepBudget = 0): RetryPolicy =>
  new RetryPolicy({ callsPerMinute, sleepBudget: () => sleepBudget });
const jitter = (value: number): void => {
  vi.spyOn(Math, 'random').mockReturnValue(value);
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('retry policy', () => {
  it('retry after accepts seconds and http dates without shortening', () => {
    const now = new Date(Date.UTC(2026, 11, 2, 12, 0));
    expect(retryAfterSeconds('900', now)).toBe(900);
    expect(retryAfterSeconds('Wed, 02 Dec 2026 12:15:00 GMT', now)).toBe(900);
    expect(retryAfterSeconds('Wed, 02 Dec 2026 11:59:00 GMT', now)).toBe(0);
    expect(retryAfterSeconds('invalid', now)).toBeNull();
  });

  it('retry after digits that are not a safe integer are not a number of seconds', () => {
    const now = new Date(Date.UTC(2026, 11, 2, 12, 0));
    expect(retryAfterSeconds('9007199254740991', now)).toBe(Number.MAX_SAFE_INTEGER);
    expect(retryAfterSeconds('9007199254740992', now)).toBeNull();
    expect(retryAfterSeconds('9'.repeat(400), now)).toBeNull();
  });

  it('full jitter backoff from 1s capped at 20s', async () => {
    const { waits } = fakeWaits();
    jitter(1);
    expect(await settled(policy().call(failing(httpError('u', 500), httpError('u', 500), httpError('u', 500))))).toBe(
      'ok',
    );
    expect(waits).toEqual([1, 2, 4]);
    waits.length = 0;
    jitter(0.5);
    await settled(policy().call(failing(httpError('u', 502))));
    expect(waits).toEqual([0.5]);
  });

  it('timeouts connection resets and broken responses are transient', async () => {
    const { waits } = fakeWaits();
    jitter(1);
    const errors = [
      timeoutError(),
      fetchFailed('ECONNRESET'),
      fetchFailed('UND_ERR_SOCKET'),
      terminated(),
      fetchFailed('UND_ERR_HEADERS_TIMEOUT'),
    ];
    expect(await settled(policy().call(failing(...errors.slice(0, 3))))).toBe('ok');
    expect(await settled(policy().call(failing(...errors.slice(3))))).toBe('ok');
    expect(waits).toHaveLength(5);
  });

  it('permanent http errors are not retried', async () => {
    const { waits } = fakeWaits();
    await expect(policy().call(failing(httpError('u', 404)))).rejects.toBeInstanceOf(HttpError);
    expect(waits).toEqual([]);
  });

  it('four attempts at most', async () => {
    fakeWaits();
    jitter(0);
    await expect(
      settled(policy().call(failing(...Array.from({ length: 4 }, () => httpError('u', 503))))),
    ).rejects.toBeInstanceOf(HttpError);
  });

  // The 180 s budget of 1 run. Backoff waits of 20 s each add up over the many calls of 1 run.
  it('the backoff waits of 1 run never add up to more than 180 s', async () => {
    const { waits } = fakeWaits();
    jitter(1);
    const run = policy();
    // Each call fails 3 times and waits 1, 2 and 4 s; 25 calls wait 175 s.
    for (let i = 0; i < 25; i++)
      await settled(run.call(failing(httpError('u', 503), httpError('u', 503), httpError('u', 503))));
    expect(waits.reduce((a, b) => a + b, 0)).toBe(175);
    // The next call waits 1 s and 2 s (178 s), then its 4 s wait would pass 180 s: it fails at once.
    await expect(
      settled(run.call(failing(httpError('u', 503), httpError('u', 503), httpError('u', 503), httpError('u', 503)))),
    ).rejects.toBeInstanceOf(HttpError);
    expect(waits.reduce((a, b) => a + b, 0)).toBe(178);
  });

  it('Retry-After takes whole seconds or an IMF-fixdate, with the exact seconds', () => {
    const now = new Date('2026-12-04T12:00:00Z');
    const cases: [string, number | null][] = [
      ['120', 120],
      [' 120 ', 120],
      ['Fri, 04 Dec 2026 12:15:00 GMT', 900],
      ['Fri, 04 Dec 2026 11:00:00 GMT', 0],
      ['Fri, 31 Feb 2026 12:15:00 GMT', null],
      ['Fri, 04 Dec 2026 24:00:00 GMT', null],
      ['Friday, 04-Dec-26 12:15:00 GMT', null],
      ['Fri, 04 Dec 2026 12:15:00', null],
      ['1.5', null],
      ['-5', null],
      ['invalid', null],
      ['', null],
    ];
    for (const [input, seconds] of cases) expect([input, retryAfterSeconds(input, now)]).toEqual([input, seconds]);
  });

  // A broken or incomplete HTTP reply is transient, a broken response.
  it('a reply that is not valid HTTP (an undici parser error) is transient, as a broken response', async () => {
    expect(isTransient(parserError())).toBe(true);
    expect(isTransient(parserError('HPE_INVALID_CONSTANT'))).toBe(true);
    expect(isTransient(fetchFailed('HPE_INVALID_HEADER_TOKEN'))).toBe(true);
    const { waits } = fakeWaits();
    jitter(1);
    expect(await settled(policy().call(failing(parserError(), terminated())))).toBe('ok');
    expect(waits).toHaveLength(2);
  });

  // The 1 transient rule, case by case.
  it('only the listed fetch failures are transient', () => {
    expect(isTransient(fetchFailed(undefined))).toBe(false); // for example a refused redirect
    expect(isTransient(fetchFailed('ENOTFOUND'))).toBe(false);
    expect(isTransient(new TypeError('not a fetch failure'))).toBe(false);
    expect(isTransient(new SyntaxError('Unexpected end of JSON input'))).toBe(false);
    expect(isTransient(httpError('u', 429))).toBe(true);
    expect(isTransient(httpError('u', 499))).toBe(false);
  });

  // Every socket timeout is transient, the connect and body timeouts too.
  it('connect body and socket timeouts are transient', () => {
    for (const code of ['UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'ETIMEDOUT']) {
      expect(isTransient(fetchFailed(code))).toBe(true);
    }
  });

  // The call budget of a worker. A Retry-After that fits is slept in full and not counted
  // in the 180 s budget; one longer than the call can sleep becomes WaitRequired.
  it('a worker sleeps a retry after that fits and hands a longer one to step functions', async () => {
    const { waits } = fakeWaits();
    const worker = policy(undefined, 100);
    expect(await settled(worker.call(failing(httpError('u', 429, 90))))).toBe('ok');
    expect(waits).toEqual([90]);
    await expect(worker.call(failing(httpError('u', 429, 101)))).rejects.toBeInstanceOf(WaitRequired);
    await expect(worker.call(failing(httpError('u', 429, 101)))).rejects.toMatchObject({
      name: 'WaitRequired',
      seconds: 101,
    });
  });

  // RFC 9110: `Retry-After: 0`, or a date in the past, means retry now. The sleep budget is the remaining Lambda
  // time minus the 120 s margin, so it is negative inside the margin. The import workflow accepts only a
  // positive whole number of seconds from a `retry` result (contracts/sync-protocol.contract.json).
  it('a retry after of 0 or a past date retries at once, also inside the time margin', async () => {
    const { waits } = fakeWaits();
    const past = new HttpError(429, 'u', new Headers({ 'retry-after': 'Thu, 01 Jan 2026 00:00:00 GMT' }));
    for (const first of [httpError('u', 429, 0), past]) {
      expect(await settled(policy(undefined, -5).call(failing(first)))).toBe('ok');
    }
    expect(waits).toEqual([0, 0]);
  });

  it('a wait handed to step functions is always a whole number of seconds of at least 1', async () => {
    for (const budget of [-5, 0, 3]) {
      const error = await policy(undefined, budget)
        .call(failing(httpError('u', 429, 4)))
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(WaitRequired);
      expect((error as WaitRequired).seconds).toBe(4);
    }
  });

  it('a retry after that is not a safe integer is ignored and the backoff is used', async () => {
    const { waits } = fakeWaits();
    jitter(0.5);
    for (const value of ['9'.repeat(400), '9007199254740992']) {
      const error = new HttpError(429, 'u', new Headers({ 'retry-after': value }));
      expect(await settled(policy(undefined, 100).call(failing(error))), value).toBe('ok');
    }
    expect(waits).toEqual([0.5, 0.5]);
  });
});

describe('request rate limit', () => {
  it('requests start at most `callsPerMinute` a minute and 429s are counted', async () => {
    const { waits } = fakeWaits();
    jitter(0);
    const limited = policy(80);
    const start = performance.now();
    await limited.call(async () => 'a');
    await settled(limited.call(async () => 'b'));
    await expect(
      settled(limited.call(failing(...Array.from({ length: 4 }, () => httpError('u', 429))))),
    ).rejects.toBeInstanceOf(HttpError);
    expect(limited.calls).toBe(6); // 2, then 1 request tried 4 times
    expect(limited.http429).toBe(4);
    expect(waits[0]).toBeCloseTo(0.75);
    expect((performance.now() - start) / 1000).toBeCloseTo(5 * 0.75); // the backoff waits (0 with no jitter) do not add
  });
});
