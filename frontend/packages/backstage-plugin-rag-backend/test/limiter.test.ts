// The `/query` limits, tested directly: 1 question in flight per user, 18 in total, a burst of 5
// questions per user refilling at 10 per minute, and the total slot that outlives an abort.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUSY_TEXT, createQueryLimiter, type AdmitResult, type QueryLease, type Refusal } from '../src/limiter.js';

const lease = (result: AdmitResult): QueryLease => {
  if (!result.allowed) throw new Error(`expected a lease, got a refusal: ${result.outcome.body}`);
  return result;
};
const refusal = (result: AdmitResult): Refusal => {
  if (result.allowed) throw new Error('expected a refusal, got a lease');
  return result.outcome;
};
const message = (r: Refusal): string => JSON.parse(r.body).error;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('createQueryLimiter', () => {
  it('admits 1 question in flight per user and frees the place on release', () => {
    const limiter = createQueryLimiter();
    const alice = lease(limiter.admit('alice'));

    const second = refusal(limiter.admit('alice'));
    expect(second.status).toBe(429);
    expect(message(second)).toMatch(/already have a question in progress/);
    // Another user is not affected.
    lease(limiter.admit('bob'));

    alice.releaseUserOnce();
    alice.finishTotal();
    lease(limiter.admit('alice'));
  });

  it('refuses the 19th question in flight across all users with the busy text', () => {
    const limiter = createQueryLimiter();
    const leases = Array.from({ length: 18 }, (_, i) => lease(limiter.admit(`user-${i}`)));

    const refused = refusal(limiter.admit('user-18'));
    expect(refused.status).toBe(429);
    expect(message(refused)).toBe(BUSY_TEXT);

    for (const first of leases.slice(0, 1)) {
      first.releaseUserOnce();
      first.finishTotal();
    }
    lease(limiter.admit('user-18'));
  });

  it('allows a burst of 5 questions, then refuses until a token refills (1 per 6 s)', () => {
    const limiter = createQueryLimiter();
    const ask = (): AdmitResult => {
      const result = limiter.admit('alice');
      if (result.allowed) {
        result.releaseUserOnce();
        result.finishTotal();
      }
      return result;
    };
    for (let i = 0; i < 5; i += 1) expect(ask().allowed).toBe(true);

    const refused = refusal(ask());
    expect(refused.status).toBe(429);
    expect(message(refused)).toMatch(/many questions in a short time/);

    vi.advanceTimersByTime(5_000);
    expect(ask().allowed).toBe(false);
    vi.advanceTimersByTime(1_000);
    expect(ask().allowed).toBe(true);
  });

  it('keeps the place in the total when only the user is released, as after an abort', () => {
    const limiter = createQueryLimiter();
    const leases = Array.from({ length: 18 }, (_, i) => lease(limiter.admit(`user-${i}`)));
    // The router frees the user at once on abort; the total comes back later.
    for (const l of leases) l.releaseUserOnce();
    expect(message(refusal(limiter.admit('late-user')))).toBe(BUSY_TEXT);

    for (const l of leases.slice(0, 1)) l.finishTotal();
    lease(limiter.admit('late-user'));
  });

  it('treats a second call of either release handle as harmless', () => {
    const limiter = createQueryLimiter();
    const first = lease(limiter.admit('alice'));
    first.releaseUserOnce();
    first.finishTotal();
    const second = lease(limiter.admit('alice'));

    first.releaseUserOnce();
    first.finishTotal();
    // The stale handle changed nothing: alice still holds her second place.
    expect(refusal(limiter.admit('alice')).status).toBe(429);
    second.releaseUserOnce();
    second.finishTotal();
  });
});
