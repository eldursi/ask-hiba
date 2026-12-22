// API Gateway REST -> handler implementation. It owns transport only: the shared secret, the origin,
// the content type, the JSON decode and CORS. It hands the decoded body and the header facts to the
// transport-agnostic modules (query-handler.ts, feedback-handler.ts), which validate every field.
//
// Access: in mode `none` the API is public and unauthenticated, with no IP
// allowlist. In mode `secret-header` the edge accepts a request only when `x-rag-shared-secret`
// equals the deployed secret. The Lambda event types are a minimal local interface, so no
// dependency is needed for a few fields.
import { createHash, timingSafeEqual } from 'node:crypto';
import { auditRejected, handleQuery } from '../../modules/serving/query-handler.js';
import { handleFeedback } from '../../modules/serving/feedback-handler.js';
import type { AnswerPath } from '../../modules/answer-path/answer-path.js';
import type { AuditLog } from '../../modules/interfaces/audit-log.js';
import type { Feedback } from '../../modules/interfaces/feedback.js';
import { err, ok, type Result } from '../../core/result/result.js';
import { AUDIT_DELIVERY_FAILED } from '../../../contracts/runtime-constants.js';
import { SESSION_HEADER, SHARED_SECRET_HEADER, USER_HEADER } from '../../../contracts/http-headers.js';

// Minimal shape of the API Gateway REST proxy event (only the fields we read).
export interface ApiGatewayProxyEvent {
  readonly body: string | null;
  readonly isBase64Encoded?: boolean;
  readonly headers?: Record<string, string | undefined> | null;
  // '/query' or '/feedback': entry.ts dispatches on it, so one Lambda serves both endpoints.
  readonly resource?: string;
  // requestId is the API Gateway correlation id, returned as the response traceId so an answer can
  // be tied to the logs.
  readonly requestContext?: {
    readonly identity?: { readonly sourceIp?: string };
    readonly requestId?: string;
  };
}

interface ApiGatewayProxyResult {
  readonly statusCode: number;
  readonly headers: Record<string, string>;
  readonly body: string;
}

export interface LambdaInvocationContext {
  getRemainingTimeInMillis(): number;
}

// Kinds this edge emits before a request reaches the AnswerPath. They are not AppError kinds, but they
// reach `body.kind` the same way, so `contracts/query-response.contract.json` pins this list too.
export const REQUEST_ERROR_KINDS = [
  'request/disallowed-origin',
  'request/unsupported-media-type',
  'request/malformed',
  'request/forbidden',
] as const;
type RequestErrorKind = (typeof REQUEST_ERROR_KINDS)[number];

// secret-header mode: the source of the expected `SHARED_SECRET_HEADER` value (read once per cold
// start by the wiring file).
type SharedSecret = () => Promise<string>;

// Constant-time comparison. Hashing first gives both sides the same length, so neither the
// comparison nor a length check leaks how much of the secret a guess got right.
const hasSharedSecret = async (event: ApiGatewayProxyEvent, sharedSecret: SharedSecret): Promise<boolean> => {
  const given = header(event, SHARED_SECRET_HEADER);
  if (!given) return false;
  const digest = (v: string) => createHash('sha256').update(v, 'utf8').digest();
  return timingSafeEqual(digest(given), digest(await sharedSecret()));
};

// The hard Lambda timeout is 25 s. Keep 4 s for serialisation and the required audit write after
// cancellation, rather than letting the runtime stop the process mid-request.
const QUERY_DEADLINE_AUDIT_RESERVE_MS = 4_000;

interface BrowserRequestPolicy {
  // Origins allowed to call this API from a browser. An empty list disables direct browser access
  // and keeps originless server-to-server calls, including the Backstage backend plugin. It only
  // stops untrusted browser pages from starting paid work; it is not access control.
  readonly trustedOrigins: readonly string[];
}

const JSON_HEADERS = { 'content-type': 'application/json' };

// A rejected request is audited best effort, so its failed write never changes the response; an
// answered one refuses the request. This wrapper logs 1 line per failed or thrown write on both paths,
// so the audit-failure alarm sees the one that withholds answers too.
const reportingDeliveryFailure = (auditLog: AuditLog): AuditLog => {
  return {
    recordQuery: async (event) => {
      try {
        const written = await auditLog.recordQuery(event);
        if (!written.ok) console.error(JSON.stringify({ event: AUDIT_DELIVERY_FAILED, detail: written.error.message }));
        return written;
      } catch (reason) {
        console.error(JSON.stringify({ event: AUDIT_DELIVERY_FAILED, detail: String(reason) }));
        throw reason;
      }
    },
  };
};

interface EdgeRejection {
  readonly status: number;
  readonly error: string; // to the caller
  readonly note: string; // to the /query audit record
  readonly kind: RequestErrorKind;
}

// The checks both routes run, in order: the shared secret first (so an anonymous caller cannot spend
// the org-wide cap), then the browser origin, then the content type, then the body parse.
// CORS only stops an untrusted page from reading a response, not from starting paid work, so a
// browser Origin is rejected before routing. A request without Origin is kept for the Backstage
// backend plugin and other non-browser callers.
const apiEntryChecks = async (
  event: ApiGatewayProxyEvent,
  browserPolicy: BrowserRequestPolicy,
  sharedSecret: SharedSecret | undefined,
): Promise<Result<object, EdgeRejection>> => {
  if (sharedSecret && !(await hasSharedSecret(event, sharedSecret))) {
    return err({ status: 403, error: 'forbidden', note: 'missing or wrong shared secret', kind: 'request/forbidden' });
  }
  const origin = header(event, 'origin');
  if (origin && !browserPolicy.trustedOrigins.includes(origin)) {
    return err({
      status: 403,
      error: 'browser origin is not allowed',
      note: 'disallowed origin',
      kind: 'request/disallowed-origin',
    });
  }
  if (!isJsonContentType(header(event, 'content-type'))) {
    return err({
      status: 415,
      error: 'content-type must be application/json',
      note: 'unsupported content type',
      kind: 'request/unsupported-media-type',
    });
  }
  const body = parseJsonObjectBody(event);
  if (!body.ok)
    return err({ status: 400, error: body.error.message, note: body.error.note, kind: 'request/malformed' });
  return body;
};

// Builds the /query Lambda handler over a composed AnswerPath and AuditLog, so tests run it with
// fakes and the production entry supplies real implementations.
export const makeQueryHandler = (
  answerPath: AnswerPath,
  auditLog: AuditLog,
  browserPolicy: BrowserRequestPolicy,
  sharedSecret?: SharedSecret, // set only in secret-header mode
): ((event: ApiGatewayProxyEvent, context: LambdaInvocationContext) => Promise<ApiGatewayProxyResult>) => {
  const reportedAuditLog = reportingDeliveryFailure(auditLog);
  return async (event, context) => {
    const sourceIp = event.requestContext?.identity?.sourceIp;
    const origin = header(event, 'origin');
    const body = await apiEntryChecks(event, browserPolicy, sharedSecret);
    if (!body.ok) {
      // A rejected request is still audited, best effort: a 400 stays a 400.
      const { status, error, note, kind } = body.error;
      await auditRejected(reportedAuditLog, { status, note, queryText: '', sourceIp });
      return json(status, { error, kind }, origin, browserPolicy);
    }

    // The session id is carried, not checked: its format is the Conversation's (`SESSION_ID`), and a value it
    // cannot continue starts a new session, never a 4xx. In secret-header mode the session is bound
    // to the caller (`session-binding.ts`).
    const sessionId = header(event, SESSION_HEADER)?.trim();
    const binding = sharedSecret
      ? { owner: header(event, USER_HEADER)?.trim() ?? '', secret: await sharedSecret() }
      : undefined;

    // handleQuery validates the text and audits a rejected one.
    const response = await handleQuery(answerPath, reportedAuditLog, body.value, {
      sourceIp,
      ...(sessionId ? { sessionId } : {}),
      ...(binding ? { binding } : {}),
      traceId: event.requestContext?.requestId, // handler mints one if API Gateway did not supply it
      deadlineMs: Math.max(1, context.getRemainingTimeInMillis() - QUERY_DEADLINE_AUDIT_RESERVE_MS),
    });
    return json(response.status, response.body, origin, browserPolicy);
  };
};

// /feedback edge. Feedback never touches retrieval, cost or the answer path, and a rejection is
// not audited. handleFeedback validates every field of the decoded body.
export const makeFeedbackHandler = (
  feedback: Feedback,
  browserPolicy: BrowserRequestPolicy,
  sharedSecret?: SharedSecret, // set only in secret-header mode
): ((event: ApiGatewayProxyEvent) => Promise<ApiGatewayProxyResult>) => {
  return async (event) => {
    const origin = header(event, 'origin');
    const body = await apiEntryChecks(event, browserPolicy, sharedSecret);
    if (!body.ok)
      return json(body.error.status, { error: body.error.error, kind: body.error.kind }, origin, browserPolicy);
    const response = await handleFeedback(feedback, body.value);
    return json(response.status, response.body, origin, browserPolicy);
  };
};

// Why a body could not be read: `message` goes to the caller, `note` to the /query audit record.
interface BodyError {
  readonly message: string;
  readonly note: string;
}

// Decodes (API Gateway may base64-encode it) and parses the body, shared by both edges so a
// malformed body is a 400, not a 500. It must be a non-null object before fields are read:
// JSON.parse of "null"/"1"/'"x"' yields a non-object, and `null.text` would throw.
const parseJsonObjectBody = (event: ApiGatewayProxyEvent): Result<object, BodyError> => {
  const raw =
    event.body == null ? '' : event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  let parsed: unknown;
  try {
    parsed = raw === '' ? {} : JSON.parse(raw);
  } catch {
    return err({ message: 'invalid JSON body', note: 'invalid JSON body' });
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return err({ message: 'body must be a JSON object', note: 'body not a JSON object' });
  }
  return ok(parsed);
};

const header = (event: ApiGatewayProxyEvent, name: string): string | undefined => {
  const headers = event.headers ?? {};
  // HTTP headers are case-insensitive; API Gateway preserves case, so scan case-insensitively.
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === name && typeof v === 'string') return v;
  }
  return undefined;
};

const isJsonContentType = (value: string | undefined): boolean => {
  return value?.split(';', 1)[0]?.trim().toLowerCase() === 'application/json';
};

const json = (
  statusCode: number,
  body: unknown,
  origin: string | undefined,
  browserPolicy: BrowserRequestPolicy,
): ApiGatewayProxyResult => {
  const corsHeaders: Record<string, string> =
    origin && browserPolicy.trustedOrigins.includes(origin)
      ? { 'access-control-allow-origin': origin, vary: 'Origin' }
      : {};
  return { statusCode, headers: { ...JSON_HEADERS, ...corsHeaders }, body: JSON.stringify(body) };
};
