import { createHash } from 'node:crypto';
import express from 'express';
import type { HttpAuthService, LoggerService, RootConfigService, UserInfoService } from '@backstage/backend-plugin-api';
import { BUSY_TEXT, busy, createQueryLimiter, type QueryLease } from './limiter.js';

// The outgoing headers. Every change to what the plugin sends the API happens in this file.
/** The previous answer's session id, copied from the browser on `/query` only and never logged. */
const SESSION_HEADER = 'x-ask-hiba-session-id';

/** The config reads the router needs; `RootConfigService` satisfies it. */
export type AskHibaRouterConfig = Pick<RootConfigService, 'getString' | 'getOptionalNumber'>;

/** Services and settings for {@link createRouter}. */
interface AskHibaRouterOptions {
  httpAuth: HttpAuthService;
  userInfo: UserInfoService;
  logger: LoggerService;
  config: AskHibaRouterConfig;
}

type Route = '/query' | '/feedback';

/**
 * The default of `askHiba.timeoutMs`: the only home of this number in the backend plugin. The chat
 * client has the same 35 s deadline and starts first, so the client's deadline wins. `timed-out`
 * serves only a host that sets `askHiba.timeoutMs` lower.
 */
const DEFAULT_TIMEOUT_MS = 35_000;
/** The largest `askHiba.timeoutMs` a timer holds (2^31 - 1 ms, about 24.8 days). */
const MAX_TIMEOUT_MS = 2_147_483_647;

// Uses `type` (not `kind`) as the discriminant so `kind` properties in this file stay exclusive to
// contract error kinds (contracts/query-response.contract.json).
type CallOutcome =
  | {
      readonly type: 'response';
      readonly status: number;
      readonly body: string;
      readonly traceId?: string;
      /** Set when the API Gateway answered for a throttled Lambda (see `callApi`). */
      readonly gatewayThrottle?: boolean;
    }
  | { readonly type: 'timed-out' }
  | { readonly type: 'unreachable' }
  | { readonly type: 'aborted' }
  | { readonly type: 'still-busy' };

interface HttpReply {
  readonly status: number;
  readonly body: string;
  readonly retryAfter?: string;
  readonly traceId?: string;
}

// The plugin's own failures reuse contract error kinds (contracts/query-response.contract.json).
const UNREACHABLE_REPLY: HttpReply = {
  status: 502,
  body: JSON.stringify({
    error: "Backstage couldn't reach the answer service. Try again in a few minutes.",
    kind: 'serving/unexpected',
  }),
};
const TIMED_OUT_REPLY: HttpReply = {
  status: 504,
  body: JSON.stringify({ error: 'The answer took too long. Try again.', kind: 'answering/timeout' }),
};

const RETRY_AFTER_SECONDS = '5';
// A question that ended without its answer (tab closed, or this plugin's deadline) may still run in
// the Lambda: API Gateway does not stop it. The query Lambda times out after 25 s, so its place in
// the total comes back after 30 s.
const LAMBDA_MAY_RUN_MS = 30_000;

// When the Lambda's reserved concurrency is full, API Gateway answers for it with HTTP 500 and its
// own body `{"message": "Internal server error"}` (AWS Knowledge Center, api-gateway-internal-server-error).
// The Lambda never ran, so the cost guard counted nothing and 1 retry is safe. The Lambda's own errors
// carry a contract `kind`, and a crashed Lambda gives 502, so neither matches.
const GATEWAY_THROTTLE_BODY = 'Internal server error';
const THROTTLE_RETRY_MIN_MS = 1_000;
const THROTTLE_RETRY_JITTER_MS = 1_000;
const STILL_BUSY_REPLY: HttpReply = { ...busy(503, BUSY_TEXT), retryAfter: RETRY_AFTER_SECONDS };

const toHttpReply = (outcome: Exclude<CallOutcome, { readonly type: 'aborted' }>): HttpReply => {
  switch (outcome.type) {
    case 'response':
      return { status: outcome.status, body: outcome.body, traceId: outcome.traceId };
    case 'timed-out':
      return TIMED_OUT_REPLY;
    case 'unreachable':
      return UNREACHABLE_REPLY;
    case 'still-busy':
      return STILL_BUSY_REPLY;
  }
};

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
 * Builds the `/query` and `/feedback` routes. Each route accepts only a Backstage user credential
 * and forwards the JSON body to the ask-hiba API at `askHiba.apiBaseUrl`.
 */
export const createRouter = (options: AskHibaRouterOptions): express.Router => {
  const { httpAuth, userInfo, logger, config } = options;
  const apiBaseUrl = config.getString('askHiba.apiBaseUrl').replace(/\/+$/, '');
  const timeoutMs = config.getOptionalNumber('askHiba.timeoutMs') ?? DEFAULT_TIMEOUT_MS;
  // AbortSignal.timeout throws on a fraction, a negative value, Infinity or more than 2^32 - 1, and
  // above 2^31 - 1 it waits 1 ms: each would turn every call into a bare 500 or a false timeout.
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new Error(
      `askHiba.timeoutMs ${timeoutMs} is not supported (allowed: a whole number from 1 to ${MAX_TIMEOUT_MS} milliseconds)`,
    );
  }
  const limiter = createQueryLimiter();

  const forward = async (route: Route, req: express.Request, res: express.Response): Promise<void> => {
    // A closed tab aborts the upstream fetch. API Gateway does not stop a Lambda that is already
    // running, so that Lambda still holds a slot and still spends Bedrock cost.
    // `res` closes after every response; only a close before the end is the client's.
    const clientGone = new AbortController();
    let lease: QueryLease | undefined;
    res.on('close', () => {
      if (res.writableFinished) return;
      clientGone.abort();
    });

    const credentials = await httpAuth.credentials(req, { allow: ['user'] });
    const { userEntityRef } = await userInfo.getUserInfo(credentials);

    // A fresh header set: the caller's Origin, Cookie and Authorization are never forwarded.
    // The hash appears only in this plugin's logs, so they hold no user names; it is not sent to the API.
    const user = createHash('sha256').update(userEntityRef).digest('hex');
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (route === '/query') {
      const sessionId = req.header(SESSION_HEADER);
      if (sessionId) headers[SESSION_HEADER] = sessionId;
    }

    // Closed during the sign-in check: nothing was sent, so take no slot.
    if (clientGone.signal.aborted) return;
    if (route === '/query') {
      const admitted = limiter.admit();
      if (!admitted.allowed) {
        logger.info('ask-hiba request limited', { user, route, status: admitted.outcome.status });
        res
          .status(admitted.outcome.status)
          .set('Retry-After', RETRY_AFTER_SECONDS)
          .type('application/json')
          .send(admitted.outcome.body);
        return;
      }
      lease = admitted;
    }

    let outcome: CallOutcome | undefined;
    try {
      outcome = await callWithRetry(route, headers, req.body, clientGone.signal);
    } finally {
      if (lease) {
        // Closed or timed out: the Lambda may still run, so keep its place in the total.
        const keepSlotMs = clientGone.signal.aborted || outcome?.type === 'timed-out' ? LAMBDA_MAY_RUN_MS : 0;
        lease.finishTotal(keepSlotMs);
      }
    }
    // Never the question text and never the entity ref in clear.
    if (outcome.type === 'aborted' || clientGone.signal.aborted) {
      // A closed client got no answer, so there is no status to log.
      logger.info('ask-hiba request forwarded', {
        user,
        route,
        clientClosed: true,
        ...(outcome.type === 'response' && outcome.traceId ? { traceId: outcome.traceId } : {}),
      });
      return;
    }
    const reply = toHttpReply(outcome);
    logger.info('ask-hiba request forwarded', {
      user,
      route,
      status: reply.status,
      ...(reply.traceId ? { traceId: reply.traceId } : {}),
    });
    if (reply.retryAfter) res.set('Retry-After', reply.retryAfter);
    res.status(reply.status).type('application/json').send(reply.body);
  };

  /** Retries a single API Gateway throttle 500 once after jitter; maps a second throttle to `still-busy`. */
  const callWithRetry = async (
    route: Route,
    headers: Record<string, string>,
    body: unknown,
    clientGone: AbortSignal,
  ): Promise<CallOutcome> => {
    const first = await callApi(route, headers, body, clientGone);
    if (first.type !== 'response' || !first.gatewayThrottle) return first;
    await waitOrAbort(THROTTLE_RETRY_MIN_MS + Math.random() * THROTTLE_RETRY_JITTER_MS, clientGone);
    if (clientGone.aborted) return { type: 'aborted' };
    const second = await callApi(route, headers, body, clientGone);
    if (second.type === 'response' && second.gatewayThrottle) return { type: 'still-busy' };
    return second;
  };

  /** Calls the ask-hiba API. Its status and JSON body pass through unchanged; failures map to contract kinds. */
  const callApi = async (
    route: Route,
    headers: Record<string, string>,
    body: unknown,
    clientGone: AbortSignal,
  ): Promise<CallOutcome> => {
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
        response.status === 500 && Object.keys(fields).length === 1 && fields.message === GATEWAY_THROTTLE_BODY;
      return {
        type: 'response',
        status: response.status,
        body: text,
        traceId: typeof fields.traceId === 'string' ? fields.traceId : undefined,
        ...(gatewayThrottle ? { gatewayThrottle } : {}),
      };
    } catch (err) {
      // A client abort is not an upstream failure. Only names and codes are logged: never the
      // question or an error message, which can carry a URL.
      if (clientGone.aborted) return { type: 'aborted' };
      const failure = deadline.aborted ? 'timeout' : err instanceof SyntaxError ? 'invalid-body' : 'unreachable';
      const cause = isRecord(err) && isRecord(err.cause) ? err.cause : {};
      const code = cause.code;
      logger.warn('ask-hiba upstream call failed', {
        route,
        failure,
        error: err instanceof Error ? err.name : typeof err,
        ...(typeof code === 'string' ? { code } : {}),
      });
      return deadline.aborted ? { type: 'timed-out' } : { type: 'unreachable' };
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
