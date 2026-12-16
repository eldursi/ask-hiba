// The byte and time formats the sync writes and compares: `stableJson` (the same data always gives the
// same text, so the SHA write gate sees only real changes), `contentSha` and `utcIso`.
import { createHash } from 'node:crypto';

/**
 * Compact JSON with the keys of every object sorted (UTF-16 code unit order). Array order is kept.
 * An `undefined` object value is left out, as `JSON.stringify` does. For plain JSON data only.
 */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? 'null' : stableJson(v))).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const fields = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson(obj[k])}`);
    return `{${fields.join(',')}}`;
  }
  const text = JSON.stringify(value);
  if (text === undefined) throw new TypeError(`stableJson cannot write a ${typeof value}`);
  return text;
}

/** sha256 hex of the UTF-8 bytes: the I1 write gate for bodies and metadata files. */
export function contentSha(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * UTC ISO-8601 in whole seconds with a `Z`, the fraction truncated. String order equals time order,
 * which the lock conditions and the last complete sync comparison need. It equals the Step Functions
 * format `ISO_SECONDS` (infra/constructs/sync-steps.ts), because both strings are compared.
 */
export function utcIso(moment: Date): string {
  return `${moment.toISOString().slice(0, 19)}Z`;
}

/**
 * The ETag S3 gives a single-PUT object in an SSE-S3 bucket: the MD5 of the bytes, in double quotes.
 * The adopt rule compares a `HEAD` ETag with it. A multipart upload would break this.
 */
export function singlePutEtag(bytes: Uint8Array): string {
  return `"${createHash('md5').update(bytes).digest('hex')}"`;
}

// Text rules. Whitespace is exactly: U+0009 to U+000D, U+001C to U+0020, U+0085, U+00A0, U+1680, U+2000 to U+200A,
// U+2028, U+2029, U+202F, U+205F and U+3000. JS `trim()` differs: it also trims U+FEFF, and keeps U+001C to U+001F and U+0085.
const PY_SPACE = '\\t\\n\\v\\f\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const PY_LEADING = new RegExp(`^[${PY_SPACE}]+`);
const PY_SPACE_CHAR = new RegExp(`[${PY_SPACE}]`);
const PY_RUNS = new RegExp(`[${PY_SPACE}]+`);
/** Trims whitespace (the set above) from both ends. */
export const pyStrip = (text: string): string => pyStripEnd(text.replace(PY_LEADING, ''));
/** Trims whitespace from the start. */
export const pyStripStart = (text: string): string => text.replace(PY_LEADING, '');
/**
 * Trims whitespace from the end. A loop from the end, not a `[...]+$` regex: that regex tries every start
 * in a long whitespace run inside the text, so its time grows with the square of the run.
 */
export function pyStripEnd(text: string): string {
  let end = text.length;
  while (end > 0 && PY_SPACE_CHAR.test(text[end - 1]!)) end -= 1;
  return text.slice(0, end);
}
/** Splits on whitespace runs, no empty items. */
export const pySplit = (text: string): string[] => pyStrip(text).split(PY_RUNS).filter((part) => part !== '');
/** Splits at \n, \r\n, \r, \v, \f, U+001C to U+001E, U+0085, U+2028 and U+2029; no final empty line. */
export function pySplitLines(text: string): string[] {
  const lines = text.split(/\r\n|[\n\v\f\r\x1c-\x1e\x85\u2028\u2029]/);
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

/** `utcIso` output: whole seconds, UTC, `Z`. String order is time order. */
export const UTC_SECONDS_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
