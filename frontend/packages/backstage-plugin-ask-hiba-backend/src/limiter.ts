// The limits on `/query`, in memory for 1 backend process. `router.ts` admits a question here before it calls the API.

/** The refusal the router sends: an HTTP status and a JSON body. */
export interface Refusal {
  readonly status: number;
  readonly body: string;
}

/** An admitted `/query` slot whose release callback is idempotent. */
export interface QueryLease {
  readonly allowed: true;
  readonly finishTotal: (keepSlotMs?: number) => void;
}

/** Result of `admit`: either a refusal or an idempotent lease. */
export type AdmitResult = { readonly allowed: false; readonly outcome: Refusal } | QueryLease;

// The shared limit leaves 2 of the 20 Lambda slots for other callers.
const MAX_IN_FLIGHT_TOTAL = 18;

// "Busy, try again in a few seconds": the client titles it "HIBA is busy".
const BUSY_KIND = 'request/rate-limited';
export const busy = (status: number, error: string): Refusal => {
  return { status, body: JSON.stringify({ error, kind: BUSY_KIND }) };
};
export const BUSY_TEXT = 'HIBA is busy. Try again in a few seconds.';
const ALL_BUSY = busy(429, BUSY_TEXT);

/** Shared capacity for 1 backend process; each Backstage replica keeps its own count. */
export const createQueryLimiter = () => {
  let total = 0;

  return {
    /** Takes a shared slot or returns the 429 outcome. Release is idempotent. */
    admit(): AdmitResult {
      if (total >= MAX_IN_FLIGHT_TOTAL) return { allowed: false, outcome: ALL_BUSY };
      total += 1;

      let totalFinished = false;
      return {
        allowed: true,
        finishTotal: (keepSlotMs = 0) => {
          if (totalFinished) return;
          totalFinished = true;
          if (keepSlotMs > 0) {
            setTimeout(() => {
              total -= 1;
            }, keepSlotMs).unref();
          } else {
            total -= 1;
          }
        },
      };
    },
  };
};
