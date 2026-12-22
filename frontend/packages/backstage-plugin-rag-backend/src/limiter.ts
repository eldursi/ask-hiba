// The limits on `/query`, in memory for 1 backend process. `router.ts` admits a question here before it calls the API.

/** The refusal the router sends: an HTTP status and a JSON body. */
export interface Refusal {
  status: number;
  body: string;
}

// Limits on /query (owner decision). The API's Lambda holds 20 answers at once; without
// these, 1 user with many tabs could take every slot.
const MAX_IN_FLIGHT_PER_USER = 1;
const MAX_IN_FLIGHT_TOTAL = 18; // leaves 2 of the 20 Lambda slots for other callers
const BUCKET_BURST = 5;
const BUCKET_REFILL_PER_MS = 10 / 60_000; // 10 questions per minute

// "Busy, try again in a few seconds": the client titles it "HIBA is busy".
const BUSY_KIND = 'request/rate-limited';
export const busy = (status: number, error: string): Refusal => {
  return { status, body: JSON.stringify({ error, kind: BUSY_KIND }) };
};
export const BUSY_TEXT = 'HIBA is busy. Try again in a few seconds.';
const USER_BUSY = busy(429, 'You already have a question in progress. Wait for its answer, then ask again.');
const USER_RATE = busy(429, 'You asked many questions in a short time. Wait a few seconds, then ask again.');
const ALL_BUSY = busy(429, BUSY_TEXT);

/**
 * In-memory limits for 1 backend process. With several Backstage replicas, each replica keeps its
 * own counts, so the real limits are the numbers above times the replica count. The maps hold only
 * the users with a question in flight or a bucket that is not full, so they stay small.
 */
export const createQueryLimiter = () => {
  const inFlight = new Map<string, number>();
  const buckets = new Map<string, { tokens: number; at: number }>();
  let total = 0;

  const tokensNow = (user: string, now: number): number => {
    const b = buckets.get(user);
    return b ? Math.min(BUCKET_BURST, b.tokens + (now - b.at) * BUCKET_REFILL_PER_MS) : BUCKET_BURST;
  };

  return {
    /** Takes a slot and a token, or returns the 429 outcome. Call `releaseUser` and `releaseTotal` once each after an admit. */
    admit(user: string): Refusal | undefined {
      if (total >= MAX_IN_FLIGHT_TOTAL) return ALL_BUSY;
      if ((inFlight.get(user) ?? 0) >= MAX_IN_FLIGHT_PER_USER) return USER_BUSY;
      const now = Date.now();
      for (const u of buckets.keys()) {
        if (tokensNow(u, now) >= BUCKET_BURST) buckets.delete(u); // a full bucket is the same as none
      }
      const tokens = tokensNow(user, now);
      if (tokens < 1) return USER_RATE;
      buckets.set(user, { tokens: tokens - 1, at: now });
      inFlight.set(user, (inFlight.get(user) ?? 0) + 1);
      total += 1;
      return undefined;
    },
    releaseUser(user: string): void {
      const n = (inFlight.get(user) ?? 1) - 1;
      if (n > 0) inFlight.set(user, n);
      else inFlight.delete(user);
    },
    releaseTotal(): void {
      total -= 1;
    },
  };
};
