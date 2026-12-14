// The one fetch-based JSON GET for every source client (ADR-0014, R7). A client validates its base URL once
// with `validatedHttpsBase`, then calls `getJson`. After the retries, a client turns any failure except
// `WaitRequired` into an unreadable project or space (a listing) or an unread document.
import { HttpError, type RetryPolicy, WaitRequired } from '../core/retry.js';

/** A request that has not answered in 30 s is a timeout, which the retry policy retries. */
export const TIMEOUT_MS = 30_000;

/** A setting that is not a plain https URL. */
export class InvalidSettingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidSettingError';
  }
}

/** A source answer with a shape the client does not accept (a missing field, a wrong type). */
export class MalformedResponse extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MalformedResponse';
  }
}

/** True for every failure a client treats as a read failure; `WaitRequired` is not 1, it goes to the worker. */
export const isReadError = (e: unknown): boolean => !(e instanceof WaitRequired);

/** Refuse anything but a plain https URL with a host and no credentials, query or fragment. */
export function validatedHttpsBase(baseUrl: string, setting: string): URL {
  const bad = (): never => {
    // The user and password of a mistaken URL must not reach a log (RQ-10): show the URL without them.
    throw new InvalidSettingError(`${setting} must be a plain https URL, got ${JSON.stringify(baseUrl.replace(/\/\/[^/@]*@/, '//'))}`);
  };
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return bad();
  }
  if (url.protocol !== 'https:' || !url.host || url.username || url.password || url.search || url.hash) bad();
  return url;
}

const UTF8 = new TextDecoder('utf-8', { fatal: true });

export interface JsonReply {
  readonly body: unknown;
  readonly headers: Headers;
}

/** The body and headers of 1 GET, retried on transient errors. `Headers` lookups ignore case. */
export async function getJson(
  url: string,
  headers: Readonly<Record<string, string>>,
  retry: RetryPolicy,
  fetchFn: typeof fetch = fetch,
): Promise<JsonReply> {
  const once = async (): Promise<JsonReply> => {
    const res = await fetchFn(url, {
      headers: { ...headers, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new HttpError(res.status, url, res.headers);
    }
    return { body: JSON.parse(UTF8.decode(await res.arrayBuffer())) as unknown, headers: res.headers };
  };
  const reply = await retry.call(once);
  // Spec 3.4: the remaining-request headers go to RAG_INGEST_SCOPE_DONE, for later rate tuning.
  retry.rateRemaining = reply.headers.get('RateLimit-Remaining') || reply.headers.get('X-RateLimit-Remaining') || null;
  return reply;
}

// --- Helpers for the shape checks of the clients -------------------------------------------------

/** The value as an object, or `MalformedResponse`. */
export function asObject(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new MalformedResponse(`${what} is not an object`);
  return value as Record<string, unknown>;
}

/** The value as an array, or `MalformedResponse`. */
export function asArray(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) throw new MalformedResponse(`${what} is not a list`);
  return value;
}

/** A key that must be present (not undefined), as text. */
export function requiredText(obj: Record<string, unknown>, key: string, what: string): string {
  if (obj[key] === undefined || obj[key] === null) throw new MalformedResponse(`${what} has no ${key}`);
  return String(obj[key]);
}

const UNRESERVED = /[!'()*]/g;
const percent = (c: string): string => `%${c.charCodeAt(0).toString(16).toUpperCase()}`;

/** Percent-encoding like `urllib.parse.quote`; `safe` characters stay. */
export function quote(text: string, safe = ''): string {
  let out = encodeURIComponent(text).replace(UNRESERVED, percent);
  for (const c of safe) out = out.split(encodeURIComponent(c)).join(c);
  return out;
}

/** A query string: values in key order, a space as `+`. */
export function urlencode(params: Readonly<Record<string, string | number>>): string {
  return Object.entries(params)
    .map(([k, v]) => `${quote(k).replace(/%20/g, '+')}=${quote(String(v)).replace(/%20/g, '+')}`)
    .join('&');
}
