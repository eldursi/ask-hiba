// The ISO date reader for metadata dates. It reads a date-time, and when that fails a plain date. So a compact
// date (`20260601`), a week date (`2026-W22-3`), an hour-only time (`T10`), a basic time (`101530`) or an offset
// with seconds gives a date. The code reads UTF-8 bytes up to a NUL; `at(i)` gives 0 past the end in the same way.
// The tests list the accepted inputs and their numbers (`tests/common.test.ts`).

class Invalid extends Error {}
const fail = (): never => { throw new Invalid(); };

const DIGIT_0 = 0x30;
const isDigit = (b: number): boolean => b - DIGIT_0 >= 0 && b - DIGIT_0 <= 9;
const DASH = 0x2d;
const COLON = 0x3a;
const W = 0x57;

/** The UTF-8 bytes of the text, read as C reads a NUL-terminated buffer. */
class Bytes {
  private readonly data: Uint8Array;
  constructor(text: string) { this.data = new TextEncoder().encode(text); }
  get length(): number { return this.data.length; }
  at(i: number): number { return i >= 0 && i < this.data.length ? this.data[i]! : 0; }
}

/** `parse_digits`: `count` ASCII digits from `pos`, or a failure. */
function parseDigits(b: Bytes, pos: number, count: number): [value: number, next: number] {
  let value = 0;
  for (let i = 0; i < count; i++) {
    const c = b.at(pos + i);
    if (!isDigit(c)) fail();
    value = value * 10 + (c - DIGIT_0);
  }
  return [value, pos + count];
}

const isLeap = (y: number): boolean => y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
const daysInMonth = (y: number, m: number): number => (m === 2 && isLeap(y) ? 29 : [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]!);
const DAY_MS = 86_400_000;
const utcDay = (y: number, m: number, d: number): number => { const t = new Date(0); t.setUTCFullYear(y, m - 1, d); return t.getTime(); };

/** `iso_to_ymd`: the calendar date of ISO week `week`, day `day` (1 = Monday) of `year`. */
function isoToYmd(year: number, week: number, day: number): [number, number, number] {
  if (year < 1 || year > 9999) fail();
  const jan1 = utcDay(year, 1, 1);
  const jan1Weekday = (new Date(jan1).getUTCDay() + 6) % 7; // 0 = Monday
  if (week <= 0 || week >= 53) {
    if (week !== 53 || !(jan1Weekday === 3 || (jan1Weekday === 2 && isLeap(year)))) fail();
  }
  if (day <= 0 || day >= 8) fail();
  const week1Monday = jan1 + ((jan1Weekday > 3 ? 7 : 0) - jan1Weekday) * DAY_MS;
  const at = new Date(week1Monday + ((week - 1) * 7 + (day - 1)) * DAY_MS);
  return [at.getUTCFullYear(), at.getUTCMonth() + 1, at.getUTCDate()];
}

/** `_find_isoformat_datetime_separator`. -1: the C code reports no place (the date parse then fails). */
function separatorAt(b: Bytes): number {
  const n = b.length;
  if (n === 7) return 7;
  if (b.at(4) === DASH) {
    if (b.at(5) !== W) return 10;
    if (n < 8) return -1;
    if (n > 8 && b.at(8) === DASH) {
      if (n === 9) return -1;
      return n > 10 && isDigit(b.at(10)) ? 8 : 10;
    }
    return 8;
  }
  if (b.at(4) === W) {
    let i = 7;
    while (i < n && isDigit(b.at(i))) i += 1;
    if (i < 9) return i;
    return i % 2 === 0 ? 7 : 8;
  }
  return 8;
}

/** `parse_isoformat_date`. `len` is used only to see whether a week date has a day. */
function parseDate(b: Bytes, len: number): [number, number, number] {
  let [year, p] = parseDigits(b, 0, 4);
  const dash = b.at(p) === DASH;
  if (dash) p += 1;
  if (b.at(p) === W) {
    let week: number;
    [week, p] = parseDigits(b, p + 1, 2);
    let day = 1;
    if (len < 0 || p < len) {
      if (dash && b.at(p++) !== DASH) fail();
      [day, p] = parseDigits(b, p, 1);
    }
    return isoToYmd(year, week, day);
  }
  let month: number;
  [month, p] = parseDigits(b, p, 2);
  if (dash && b.at(p++) !== DASH) fail();
  const [day] = parseDigits(b, p, 2);
  return [year, month, day];
}

const FRACTION_CORRECTION = [100000, 10000, 1000, 100, 10];

/** `parse_hh_mm_ss_ff` from `start` to `end`: `[hour, minute, second, microsecond]` and whether bytes are left. */
function parseClock(b: Bytes, start: number, end: number): { parts: number[]; more: boolean } {
  const parts = [0, 0, 0, 0];
  let p = start;
  let colon = true;
  for (let i = 0; i < 3; i++) {
    [parts[i], p] = parseDigits(b, p, 2) as [number, number];
    const c = b.at(p++);
    if (i === 0) colon = c === COLON;
    if (c === 0x2e || c === 0x2c) { // '.' or ','
      if (i < 2 || p >= end) fail(); // a decimal mark on the hour or minute, or with no digit after it
      break;
    }
    if (p >= end) return { parts, more: c !== 0 };
    if (colon && c === COLON) {
      if (i === 2) fail();
      continue;
    }
    if (!colon) p -= 1;
    else fail();
  }
  const count = Math.min(end - p, 6);
  let us: number;
  [us, p] = parseDigits(b, p, count);
  if (count < 6) us *= FRACTION_CORRECTION[count - 1]!;
  parts[3] = us;
  while (isDigit(b.at(p))) p += 1; // digits past the 6th are dropped
  return { parts, more: b.at(p) !== 0 };
}

/** `parse_isoformat_time` from `start`: the clock and the offset in microseconds (`null`: none). */
function parseTime(b: Bytes, start: number): { clock: number[]; offsetUs: number | null } {
  const end = b.length;
  let zone = start;
  do {
    const c = b.at(zone);
    if (c === 0x5a || c === 0x2b || c === DASH) break; // 'Z', '+', '-'
  } while (++zone < end);
  const clock = parseClock(b, start, zone);
  if (zone === end) {
    if (clock.more) fail();
    return { clock: clock.parts, offsetUs: null };
  }
  if (b.at(zone) === 0x5a) {
    if (b.at(zone + 1) !== 0) fail();
    return { clock: clock.parts, offsetUs: 0 };
  }
  const sign = b.at(zone) === DASH ? -1 : 1;
  const tz = parseClock(b, zone + 1, end);
  if (tz.more) fail();
  const [h, m, s, us] = tz.parts as [number, number, number, number];
  return { clock: clock.parts, offsetUs: sign * ((h * 3600 + m * 60 + s) * 1_000_000 + us) };
}

/** Accepts a valid date-time and fails on an invalid one. */
function checked(y: number, mo: number, d: number, h = 0, mi = 0, s = 0): void {
  if (y < 1 || y > 9999 || mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) fail();
  if (h > 23 || mi > 59 || s > 59) fail();
}

/** `datetime_fromisoformat`: epoch microseconds of the instant, a naive value read as UTC. */
function datetimeMicros(text: string): bigint {
  const b = new Bytes(text);
  const at = separatorAt(b);
  let [y, mo, d] = parseDate(b, at);
  let clock = [0, 0, 0, 0];
  let offsetUs: number | null = null;
  if (b.length > at) {
    const lead = b.at(at);
    const width = (lead & 0x80) === 0 ? 1 : (lead & 0xf0) === 0xe0 ? 3 : (lead & 0xf0) === 0xf0 ? 4 : 2;
    ({ clock, offsetUs } = parseTime(b, at + width));
  }
  if (offsetUs !== null && Math.abs(offsetUs) >= DAY_MS * 1000) fail(); // a timezone is under 24 hours
  let [h, mi, s, us] = clock as [number, number, number, number];
  if (h === 24 && mo >= 1 && mo <= 12 && d <= daysInMonth(y, mo)) {
    if (mi !== 0 || s !== 0 || us !== 0) fail();
    h = 0;
    d += 1;
    if (d > daysInMonth(y, mo)) {
      d = 1;
      mo += 1;
      if (mo > 12) { mo = 1; y += 1; }
    }
  }
  checked(y, mo, d, h, mi, s);
  return BigInt(utcDay(y, mo, d) / 1000 + h * 3600 + mi * 60 + s) * 1_000_000n + BigInt(us - (offsetUs ?? 0));
}

/** `date_fromisoformat`: epoch microseconds of midnight UTC of the date. */
function dateMicros(text: string): bigint {
  const b = new Bytes(text);
  if (![7, 8, 10].includes(b.length)) fail();
  const [y, mo, d] = parseDate(b, b.length);
  checked(y, mo, d);
  return BigInt(utcDay(y, mo, d)) * 1000n;
}

/**
 * The whole seconds of a microsecond count: the exact quotient `micros / 10**6` rounded once to the nearest float, then
 * truncated toward 0. The rounding reaches the next whole second away from 0 only when the distance to it is under
 * half the float spacing just below it. A tie needs a spacing of 2^-6 s or more (2^47 s from 1970), far outside the
 * years 1 to 9999, so none can occur.
 */
function pythonSeconds(micros: bigint): number {
  const whole = micros / 1_000_000n; // truncates toward 0
  const rest = micros % 1_000_000n;
  if (rest === 0n) return Number(whole);
  const next = (whole < 0n ? -whole : whole) + 1n; // the next whole second away from 0, by magnitude
  // The binary exponent of the floats just below `next`: floor(log2(next - 1)), and -1 below 1.
  const binade = next === 1n ? -1 : (next - 1n).toString(2).length - 1;
  const gap = 1_000_000n - (rest < 0n ? -rest : rest); // the distance to `next`, in microseconds
  // gap / 10^6 < 2^(binade - 53)  <=>  gap * 2^(53 - binade) < 10^6
  const roundsUp = gap * 2n ** BigInt(53 - binade) < 1_000_000n;
  const magnitude = roundsUp ? next : next - 1n;
  return Number(micros < 0n ? -magnitude : magnitude);
}

/**
 * The epoch seconds of a date-time text after its strip and `Z` replacement: a naive value reads as UTC; when the
 * date-time does not parse, midnight UTC of the plain date; `null` when both fail. The arithmetic is
 * exact in BigInt microseconds, so the years 1 to 9999 give the exact truncated number, also where the microseconds pass 2^53.
 */
export function isoEpochSeconds(text: string): number | null {
  for (const read of [datetimeMicros, dateMicros]) {
    let micros: bigint;
    try {
      micros = read(text);
    } catch (error) {
      if (error instanceof Invalid) continue;
      throw error;
    }
    const seconds = pythonSeconds(micros);
    return seconds === 0 ? 0 : seconds; // never -0
  }
  return null;
}
