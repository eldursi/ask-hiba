// The one fetch-based JSON GET for every source client (ADR-0014). A client validates its base URL once
// with `validatedHttpsBase`, then calls `getJson`. After the retries, a client turns expected read
// failures (`isReadError`) into an unreadable project or space (a listing) or an unread document.
import { HttpError, type RetryPolicy } from '../core/retry.js';

/** A request that has not answered in 30 s is a timeout, which the retry policy retries. */
const TIMEOUT_MS = 30_000;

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

/** A transport failure from `fetch` that is not a more specific error type. */
export class TransportError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'TransportError';
  }
}

/**
 * True for expected HTTP, transport, timeout, decode or response-shape failures that a client turns into
 * `ListingUnavailable` or an unread document (`null`). `WaitRequired` and unexpected errors (such as
 * programming bugs) return `false` and propagate.
 */
export const isReadError = (e: unknown): boolean => {
  if (
    e instanceof HttpError ||
    e instanceof MalformedResponse ||
    e instanceof TransportError ||
    e instanceof SyntaxError
  ) {
    return true;
  }
  if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) return true;
  if (e instanceof TypeError && (e.message === 'fetch failed' || e.message === 'terminated')) return true;
  return false;
};

/** Refuse anything but a plain https URL with a host and no credentials, query or fragment. */
export const validatedHttpsBase = (baseUrl: string, setting: string): URL => {
  const bad = (): never => {
    // The user and password of a mistaken URL must not reach a log: show the URL without them.
    throw new InvalidSettingError(
      `${setting} must be a plain https URL, got ${JSON.stringify(baseUrl.replace(/\/\/[^/@]*@/, '//'))}`,
    );
  };
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return bad();
  }
  if (url.protocol !== 'https:' || !url.host || url.username || url.password || url.search || url.hash) bad();
  return url;
};

const UTF8 = new TextDecoder('utf-8', { fatal: true });

interface JsonReply {
  readonly body: unknown;
  readonly headers: Headers;
}

/** The body and headers of 1 GET, retried on transient errors. `Headers` lookups ignore case. */
export const getJson = async (
  url: string,
  headers: Readonly<Record<string, string>>,
  retry: RetryPolicy,
): Promise<JsonReply> => {
  const once = async (): Promise<JsonReply> => {
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { ...headers, Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      if (e instanceof Error && Object.getPrototypeOf(e) === Error.prototype) {
        throw new TransportError(e.message, { cause: e });
      }
      throw e;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new HttpError(res.status, url, res.headers);
    }
    const bytes = await res.arrayBuffer();
    let text: string;
    try {
      text = UTF8.decode(bytes);
    } catch {
      throw new MalformedResponse(`response from ${url} is not valid UTF-8`);
    }
    let body: unknown;
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      throw new MalformedResponse(`response from ${url} is not valid JSON`);
    }
    return { body, headers: res.headers };
  };
  const reply = await retry.call(once);
  // The remaining-request headers go to ASK_HIBA_INGEST_SCOPE_DONE, for later rate tuning.
  retry.rateRemaining = reply.headers.get('RateLimit-Remaining') || reply.headers.get('X-RateLimit-Remaining') || null;
  return reply;
};

// --- Helpers for the shape checks of the clients -------------------------------------------------

/** The value as an object, or `MalformedResponse`. */
export const asObject = (value: unknown, what: string): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new MalformedResponse(`${what} is not an object`);
  return value as Record<string, unknown>;
};

/** The value as an array, or `MalformedResponse`. */
export const asArray = (value: unknown, what: string): unknown[] => {
  if (!Array.isArray(value)) throw new MalformedResponse(`${what} is not a list`);
  return value;
};

/** A key that must be present (not undefined), as text. */
export const requiredText = (obj: Record<string, unknown>, key: string, what: string): string => {
  if (obj[key] === undefined || obj[key] === null) throw new MalformedResponse(`${what} has no ${key}`);
  return String(obj[key]);
};

const UNRESERVED = /[!'()*]/g;
const percent = (c: string): string => `%${c.charCodeAt(0).toString(16).toUpperCase()}`;

/** Percent-encoding like `urllib.parse.quote`; `safe` characters stay. */
export const quote = (text: string, safe = ''): string => {
  let out = encodeURIComponent(text).replace(UNRESERVED, percent);
  for (const c of safe) out = out.split(encodeURIComponent(c)).join(c);
  return out;
};

/** A query string: values in key order, a space as `+`. */
export const urlencode = (params: Readonly<Record<string, string | number>>): string => {
  return Object.entries(params)
    .map(([k, v]) => `${quote(k).replace(/%20/g, '+')}=${quote(String(v)).replace(/%20/g, '+')}`)
    .join('&');
};
