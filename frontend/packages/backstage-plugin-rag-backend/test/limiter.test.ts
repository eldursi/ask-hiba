// The `/query` limits, tested directly: 1 question in flight per user, 18 in total, a burst of 5
// questions per user refilling at 10 per minute, and the total slot that outlives an abort.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUSY_TEXT, createQueryLimiter } from '../src/limiter.js';

const message = (refusal: { body: string } | undefined): string | undefined =>
  refusal ? JSON.parse(refusal.body).error : undefined;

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
    expect(limiter.admit('alice')).toBeUndefined();

    const second = limiter.admit('alice');
    expect(second?.status).toBe(429);
    expect(message(second)).toMatch(/already have a question in progress/);
    // Another user is not affected.
    expect(limiter.admit('bob')).toBeUndefined();

    limiter.releaseUser('alice');
    limiter.releaseTotal();
    expect(limiter.admit('alice')).toBeUndefined();
  });

  it('refuses the 19th question in flight across all users with the busy text', () => {
    const limiter = createQueryLimiter();
    for (let i = 0; i < 18; i += 1) expect(limiter.admit(`user-${i}`)).toBeUndefined();

    const refused = limiter.admit('user-18');
    expect(refused?.status).toBe(429);
    expect(message(refused)).toBe(BUSY_TEXT);

    limiter.releaseUser('user-0');
    limiter.releaseTotal();
    expect(limiter.admit('user-18')).toBeUndefined();
  });

  it('allows a burst of 5 questions, then refuses until a token refills (1 per 6 s)', () => {
    const limiter = createQueryLimiter();
    const ask = () => {
      const refused = limiter.admit('alice');
      if (!refused) {
        limiter.releaseUser('alice');
        limiter.releaseTotal();
      }
      return refused;
    };
    for (let i = 0; i < 5; i += 1) expect(ask()).toBeUndefined();

    const refused = ask();
    expect(refused?.status).toBe(429);
    expect(message(refused)).toMatch(/many questions in a short time/);

    vi.advanceTimersByTime(5_000);
    expect(ask()).toBeDefined();
    vi.advanceTimersByTime(1_000);
    expect(ask()).toBeUndefined();
  });

  it('keeps the place in the total when only the user is released, as after an abort', () => {
    const limiter = createQueryLimiter();
    for (let i = 0; i < 18; i += 1) {
      expect(limiter.admit(`user-${i}`)).toBeUndefined();
      // The router frees the user at once on abort; the total comes back later.
      limiter.releaseUser(`user-${i}`);
    }
    expect(message(limiter.admit('late-user'))).toBe(BUSY_TEXT);

    limiter.releaseTotal();
    expect(limiter.admit('late-user')).toBeUndefined();
  });
});
