import { createHash } from 'node:crypto';
import express from 'express';
import type { HttpAuthService, LoggerService, RootConfigService, UserInfoService } from '@backstage/backend-plugin-api';

// The outgoing headers. Every change to what the plugin sends the API happens in this file.
/** Sent with the value of `rag.sharedSecret` when it is set: the API's `secret-header` mode checks it. */
const SHARED_SECRET_HEADER = 'x-rag-shared-secret';
/**
 * The session id the last answer returned, copied from the browser request on `/query` only and
 * never logged. In API mode `secret-header` the API binds the session to `x-rag-user`, so another
 * user's id starts a new session; in mode `none` whoever holds the id can continue it.
 */
const SESSION_HEADER = 'x-rag-session-id';
/** A SHA-256 of the signed-in Backstage user entity ref: correlation only, never trust. */
const USER_HEADER = 'x-rag-user';

/** The config reads the router needs; `RootConfigService` satisfies it. */
export type RagRouterConfig = Pick<RootConfigService, 'getString' | 'getOptionalString' | 'getOptionalNumber'>;

/** Services and settings for {@link createRouter}. */
interface RagRouterOptions {
  httpAuth: HttpAuthService;
  userInfo: UserInfoService;
  logger: LoggerService;
  config: RagRouterConfig;
}

type Route = '/query' | '/feedback';

/**
 * The default of `rag.timeoutMs`: the only home of this number in the backend plugin. The chat
 * client has the same 35 s deadline and starts first, so the client's deadline wins. `TIMED_OUT`
 * serves only a host that sets `rag.timeoutMs` lower.
 */
const DEFAULT_TIMEOUT_MS = 35_000;
/** The largest `rag.timeoutMs` a timer holds (2^31 - 1 ms, about 24.8 days). */
const MAX_TIMEOUT_MS = 2_147_483_647;

interface Outcome {
  status: number;
  body: string;
  traceId?: string;
  /** Set when the API Gateway answered for a throttled Lambda (see `isGatewayThrottle`). */
  gatewayThrottle?: boolean;
}

// The plugin's own failures reuse contract error kinds (contracts/query-response.contract.json).
const UNREACHABLE: Outcome = {
  status: 502,
  body: JSON.stringify({
    error: 'Backstage could not reach HIBA. Try again in a few minutes.',
    kind: 'serving/unexpected',
  }),
};
const TIMED_OUT: Outcome = {
  status: 504,
  body: JSON.stringify({ error: 'HIBA did not answer in time. Try again.', kind: 'answering/timeout' }),
};

// Limits on /query (owner decision). The API's Lambda holds 20 answers at once; without
// these, 1 user with many tabs could take every slot.
const MAX_IN_FLIGHT_PER_USER = 1;
const MAX_IN_FLIGHT_TOTAL = 18; // leaves 2 of the 20 Lambda slots for other callers
const BUCKET_BURST = 5;
const BUCKET_REFILL_PER_MS = 10 / 60_000; // 10 questions per minute
const RETRY_AFTER_SECONDS = '5';
// A question that ended without its answer (tab closed, or this plugin's deadline) may still run in
// the Lambda: API Gateway does not stop it. The query Lambda times out after 25 s, so its place in
// the total comes back after 30 s.
const LAMBDA_MAY_RUN_MS = 30_000;

// "Busy, try again in a few seconds": the client titles it "HIBA is busy".
const BUSY_KIND = 'request/rate-limited';
const busy = (status: number, error: string): Outcome => {
  return { status, body: JSON.stringify({ error, kind: BUSY_KIND }) };
};
const BUSY_TEXT = 'HIBA is busy. Try again in a few seconds.';
const USER_BUSY = busy(429, 'You already have a question in progress. Wait for its answer, then ask again.');
const USER_RATE = busy(429, 'You asked many questions in a short time. Wait a few seconds, then ask again.');
const ALL_BUSY = busy(429, BUSY_TEXT);

// When the Lambda's reserved concurrency is full, API Gateway answers for it with HTTP 500 and its
// own body `{"message": "Internal server error"}` (AWS Knowledge Center, api-gateway-internal-server-error).
// The Lambda never ran, so the cost guard counted nothing and 1 retry is safe. The Lambda's own errors
// carry a contract `kind`, and a crashed Lambda gives 502, so neither matches.
const GATEWAY_THROTTLE_BODY = 'Internal server error';
const THROTTLE_RETRY_MIN_MS = 1_000;
const THROTTLE_RETRY_JITTER_MS = 1_000;
const STILL_BUSY = busy(503, BUSY_TEXT);

/** True for a JSON object (not null, not an array): the only shape whose fields the router reads. */
const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
};

const waitOrAbort = (ms: number, signal: AbortSignal): Promise<void> => {
  return new Promise((resolve) => {
    // An `abort` event does not fire again for a signal that is already aborted.
    if (signal.aborted) return resolve();
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
};

/**
 * In-memory limits for 1 backend process. With several Backstage replicas, each replica keeps its
 * own counts, so the real limits are the numbers above times the replica count. The maps hold only
 * the users with a question in flight or a bucket that is not full, so they stay small.
 */
const createQueryLimiter = () => {
  const inFlight = new Map<string, number>();
  const buckets = new Map<string, { tokens: number; at: number }>();
  let total = 0;

  const tokensNow = (user: string, now: number): number => {
    const b = buckets.get(user);
    return b ? Math.min(BUCKET_BURST, b.tokens + (now - b.at) * BUCKET_REFILL_PER_MS) : BUCKET_BURST;
  };

  return {
    /** Takes a slot and a token, or returns the 429 outcome. Call `releaseUser` and `releaseTotal` once each after an admit. */
    admit(user: string): Outcome | undefined {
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

/**
 * Builds the `/query` and `/feedback` routes. Each route accepts only a Backstage user credential
 * and forwards the JSON body to the RAG API at `rag.apiBaseUrl`.
 */
export const createRouter = (options: RagRouterOptions): express.Router => {
  const { httpAuth, userInfo, logger, config } = options;
  const apiBaseUrl = config.getString('rag.apiBaseUrl').replace(/\/+$/, '');
  const timeoutMs = config.getOptionalNumber('rag.timeoutMs') ?? DEFAULT_TIMEOUT_MS;
  // AbortSignal.timeout throws on a fraction, a negative value, Infinity or more than 2^32 - 1, and
  // above 2^31 - 1 it waits 1 ms: each would turn every call into a bare 500 or a false timeout.
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new Error(
      `rag.timeoutMs ${timeoutMs} is not supported (allowed: a whole number from 1 to ${MAX_TIMEOUT_MS} milliseconds)`,
    );
  }
  // For the API's secret-header mode. A Backstage secret: never logged.
  const sharedSecret = config.getOptionalString('rag.sharedSecret');
  const limiter = createQueryLimiter();

  const forward = async (route: Route, req: express.Request, res: express.Response): Promise<void> => {
    // A closed tab aborts the upstream fetch. API Gateway does not stop a Lambda that is already
    // running, so that Lambda still holds a slot and still spends Bedrock cost.
    // `res` closes after every response; only a close before the end is the client's.
    const clientGone = new AbortController();
    let user = '';
    let userHeld = false; // this request's place in its user's in-flight count
    res.on('close', () => {
      if (res.writableFinished) return;
      clientGone.abort();
      // Free the user at once: the chat client aborts the old question when the user asks a new one.
      if (userHeld) {
        limiter.releaseUser(user);
        userHeld = false;
      }
    });

    const credentials = await httpAuth.credentials(req, { allow: ['user'] });
    const { userEntityRef } = await userInfo.getUserInfo(credentials);

    // A fresh header set: the caller's Origin, Cookie and Authorization are never forwarded.
    // The hash keeps names out of API logs.
    user = createHash('sha256').update(userEntityRef).digest('hex');
    const headers: Record<string, string> = { 'content-type': 'application/json', [USER_HEADER]: user };
    if (route === '/query') {
      const sessionId = req.header(SESSION_HEADER);
      if (sessionId) headers[SESSION_HEADER] = sessionId;
    }
    if (sharedSecret) headers[SHARED_SECRET_HEADER] = sharedSecret;

    // Closed during the sign-in check: nothing was sent, so take no slot.
    if (clientGone.signal.aborted) return;
    if (route === '/query') {
      const refused = limiter.admit(user);
      if (refused) {
        logger.info('rag request limited', { user, route, status: refused.status });
        res.status(refused.status).set('Retry-After', RETRY_AFTER_SECONDS).type('application/json').send(refused.body);
        return;
      }
      userHeld = true;
    }

    let outcome: Outcome | undefined;
    try {
      outcome = await callApi(route, headers, req.body, clientGone.signal);
      if (outcome.gatewayThrottle) {
        await waitOrAbort(THROTTLE_RETRY_MIN_MS + Math.random() * THROTTLE_RETRY_JITTER_MS, clientGone.signal);
        if (!clientGone.signal.aborted) outcome = await callApi(route, headers, req.body, clientGone.signal);
        if (outcome.gatewayThrottle) outcome = STILL_BUSY;
      }
    } finally {
      if (route === '/query') {
        if (userHeld) {
          limiter.releaseUser(user);
          userHeld = false;
        }
        // Closed or timed out: the Lambda may still run, so keep its place in the total.
        if (clientGone.signal.aborted || outcome === TIMED_OUT)
          setTimeout(() => limiter.releaseTotal(), LAMBDA_MAY_RUN_MS).unref();
        else limiter.releaseTotal();
      }
    }
    // Never the question text and never the entity ref in clear.
    logger.info('rag request forwarded', {
      user,
      route,
      // A closed client got no answer, so there is no status to log.
      ...(clientGone.signal.aborted ? { clientClosed: true } : { status: outcome.status }),
      ...(outcome.traceId ? { traceId: outcome.traceId } : {}),
    });
    if (clientGone.signal.aborted) return;
    if (outcome === STILL_BUSY) res.set('Retry-After', RETRY_AFTER_SECONDS);
    res.status(outcome.status).type('application/json').send(outcome.body);
  };

  /** Calls the RAG API. Its status and JSON body pass through unchanged; failures map to contract kinds. */
  const callApi = async (
    route: Route,
    headers: Record<string, string>,
    body: unknown,
    clientGone: AbortSignal,
  ): Promise<Outcome> => {
    // One deadline covers the whole exchange, including reading the body.
    const deadline = AbortSignal.timeout(timeoutMs);
    const signal = AbortSignal.any([deadline, clientGone]);
    try {
      const response = await fetch(`${apiBaseUrl}${route}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body ?? {}),
        signal,
      });
      const text = await response.text();
      // A non-JSON body (for example an HTML gateway page) is not the contract: JSON.parse throws.
      const parsed: unknown = JSON.parse(text);
      const fields = isRecord(parsed) ? parsed : {};
      // Only API Gateway's exact body: an object whose single field is that message.
      const gatewayThrottle =
        response.status === 500 &&
        Object.keys(fields).length === 1 &&
        fields.message === GATEWAY_THROTTLE_BODY;
      return {
        status: response.status,
        body: text,
        traceId: typeof fields.traceId === 'string' ? fields.traceId : undefined,
        ...(gatewayThrottle ? { gatewayThrottle } : {}),
      };
    } catch (err) {
      // A client abort is not an upstream failure. Only names and codes are logged: never the
      // question, the secret or an error message, which can carry a URL.
      if (clientGone.aborted) return UNREACHABLE;
      const failure = deadline.aborted ? 'timeout' : err instanceof SyntaxError ? 'invalid-body' : 'unreachable';
      const cause = isRecord(err) && isRecord(err.cause) ? err.cause : {};
      const code = cause.code;
      logger.warn('rag upstream call failed', {
        user: headers[USER_HEADER],
        route,
        failure,
        error: err instanceof Error ? err.name : typeof err,
        ...(typeof code === 'string' ? { code } : {}),
      });
      return deadline.aborted ? TIMED_OUT : UNREACHABLE;
    }
  };

  const router = express.Router();
  router.use(express.json());
  for (const route of ['/query', '/feedback'] as const) {
    // Express 4 does not catch a rejected promise, so errors (such as Backstage's
    // AuthenticationError and NotAllowedError) go to the host's error middleware through `next`.
    router.post(route, (req, res, next) => {
      forward(route, req, res).catch(next);
    });
  }
  return router;
};
