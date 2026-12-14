// The HTTP-date reader for `Retry-After`. It accepts the IMF-fixdate, the RFC 850 date
// (`Friday, 04-Dec-26 12:15:00 GMT`) and other RFC 2822 forms, and gives a wait. A date with no zone (the asctime form,
// or `-0000`) gives a naive value, which it refuses. The tests list the accepted and refused inputs (`tests/retry.test.ts`).
import { pySplit, pyStrip } from './formats.js';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const ZONES: Readonly<Record<string, number>> = {
  UT: 0, UTC: 0, GMT: 0, Z: 0, AST: -400, ADT: -300, EST: -500, EDT: -400, CST: -600, CDT: -500, MST: -700, MDT: -600, PST: -800, PDT: -700,
};

const DECIMAL = /\p{Nd}/u;
/** The value of 1 Unicode decimal digit: its distance from the `0` of its run of 10. */
function digitValue(ch: string): number {
  const cp = ch.codePointAt(0)!;
  let back = 0;
  while (DECIMAL.test(String.fromCodePoint(cp - back - 1))) back += 1;
  return back % 10;
}

/** A base 10 integer: whitespace, a sign, Unicode decimal digits and single `_` between digits. */
function pyInt(text: string): number | null {
  const m = /^([+-]?)(\p{Nd}(?:_?\p{Nd})*)$/u.exec(pyStrip(text));
  if (!m) return null;
  let value = 0;
  for (const ch of m[2]!.replaceAll('_', '')) value = value * 10 + digitValue(ch);
  return m[1] === '-' ? -value : value;
}

/** `_parsedate_tz`: `[year, month, day, hour, minute, second]` and the offset in seconds (`null`: no zone), or null. */
function parseDateTz(data: string): { fields: number[]; offset: number | null } | null {
  let parts = pySplit(data);
  if (parts.length === 0) return null;
  if (parts[0]!.endsWith(',') || DAYS.includes(parts[0]!.toLowerCase())) parts.shift();
  else {
    const i = parts[0]!.lastIndexOf(',');
    if (i >= 0) parts[0] = parts[0]!.slice(i + 1);
  }
  if (parts.length === 3) { // RFC 850 date
    const stuff = parts[0]!.split('-');
    if (stuff.length === 3) parts = [...stuff, ...parts.slice(1)];
  }
  if (parts.length === 4) {
    const s = parts[3]!;
    let i = s.indexOf('+');
    if (i === -1) i = s.indexOf('-');
    if (i > 0) parts.splice(3, 1, s.slice(0, i), s.slice(i));
    else parts.push(''); // no zone
  }
  if (parts.length < 5) return null;
  let [dd, mm, yy, tm, tz] = parts.slice(0, 5) as [string, string, string, string, string];
  if (!(dd && mm && yy)) return null;
  mm = mm.toLowerCase();
  if (!MONTHS.includes(mm)) {
    [dd, mm] = [mm, dd.toLowerCase()];
    if (!MONTHS.includes(mm)) return null;
  }
  let month = MONTHS.indexOf(mm) + 1;
  if (month > 12) month -= 12;
  if (dd.endsWith(',')) dd = dd.slice(0, -1);
  if (yy.indexOf(':') > 0) [yy, tm] = [tm, yy];
  if (yy.endsWith(',')) {
    yy = yy.slice(0, -1);
    if (!yy) return null;
  }
  // A non-decimal digit (a superscript) fails the integer read below on both paths.
  if (!DECIMAL.test(yy[0] ?? '')) [yy, tz] = [tz, yy];
  if (tm.endsWith(',')) tm = tm.slice(0, -1);
  let clock = tm.split(':');
  if (clock.length === 1 && clock[0]!.includes('.')) clock = clock[0]!.split('.');
  if (clock.length === 2) clock.push('0');
  if (clock.length !== 3) return null;
  const numbers = [yy, dd, ...clock].map(pyInt);
  if (numbers.some((n) => n === null)) return null;
  let [year, day, hour, minute, second] = numbers as [number, number, number, number, number];
  if (year < 100) year += year > 68 ? 1900 : 2000;
  let offset: number | null = null;
  const zone = tz.toUpperCase();
  if (zone in ZONES) offset = ZONES[zone]!;
  else {
    offset = pyInt(zone);
    if (offset === 0 && zone.startsWith('-')) offset = null; // -0000: the zone is unknown
  }
  if (offset) {
    const size = Math.abs(offset);
    offset = Math.sign(offset) * (Math.floor(size / 100) * 3600 + (size % 100) * 60);
  }
  return { fields: [year, month, day, hour, minute, second], offset };
}

const isLeap = (y: number): boolean => y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);

/**
 * The instant of an RFC 2822 date in epoch milliseconds, as `parsedate_to_datetime` gives it, or null where it raises
 * or gives a value with no zone.
 */
export function httpDateMillis(text: string): number | null {
  const parsed = parseDateTz(text);
  if (parsed === null || parsed.offset === null) return null;
  const [year, month, day, hour, minute, second] = parsed.fields as [number, number, number, number, number, number];
  const monthDays = [31, isLeap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!;
  if (year < 1 || year > 9999 || day < 1 || day > monthDays) return null; // datetime() raises
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return null;
  if (Math.abs(parsed.offset) >= 86_400) return null; // timezone() raises at 24 hours or more
  const at = new Date(0);
  at.setUTCFullYear(year, month - 1, day);
  at.setUTCHours(hour, minute, second, 0);
  return at.getTime() - parsed.offset * 1000;
}
