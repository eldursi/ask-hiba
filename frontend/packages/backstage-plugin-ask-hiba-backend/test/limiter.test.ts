// Shared capacity and delayed, idempotent release for 1 backend process.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUSY_TEXT, createQueryLimiter, type AdmitResult, type QueryLease } from '../src/limiter.js';

const lease = (result: AdmitResult): QueryLease => {
  if (!result.allowed) throw new Error(`expected a lease, got a refusal: ${result.outcome.body}`);
  return result;
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('createQueryLimiter', () => {
  it('refuses the 19th question and admits another after a slot is released', () => {
    const limiter = createQueryLimiter();
    const leases = Array.from({ length: 18 }, () => lease(limiter.admit()));
    const refused = limiter.admit();
    expect(refused).toEqual({
      allowed: false,
      outcome: { status: 429, body: JSON.stringify({ error: BUSY_TEXT, kind: 'request/rate-limited' }) },
    });
    leases[0]!.finishTotal();
    lease(limiter.admit());
    expect(limiter.admit().allowed).toBe(false);
  });

  it('admits repeated completed questions without a rate limit', () => {
    const limiter = createQueryLimiter();
    for (let i = 0; i < 30; i += 1) lease(limiter.admit()).finishTotal();
  });

  it('holds a closed or timed-out slot until the Lambda can no longer run', () => {
    const limiter = createQueryLimiter();
    const leases = Array.from({ length: 18 }, () => lease(limiter.admit()));
    leases[0]!.finishTotal(30_000);
    vi.advanceTimersByTime(29_999);
    expect(limiter.admit().allowed).toBe(false);
    vi.advanceTimersByTime(1);
    lease(limiter.admit());
    expect(limiter.admit().allowed).toBe(false);
  });

  it('releasing an old lease twice does not release a new slot', () => {
    const limiter = createQueryLimiter();
    const first = lease(limiter.admit());
    first.finishTotal();
    Array.from({ length: 18 }, () => lease(limiter.admit()));
    first.finishTotal();
    expect(limiter.admit().allowed).toBe(false);
  });
});
