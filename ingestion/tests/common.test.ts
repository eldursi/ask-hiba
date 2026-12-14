// Twin of test_common.py. The shared helpers: the I1 SHA gate (`contentSha`), the metadata file byte
// form (`serializeMetadata`, `stableJson`) and the UTC time form (`utcIso`).
import jsonata from 'jsonata';
import { describe, expect, it } from 'vitest';
import { ISO_SECONDS } from '../../infra/constructs/sync-steps.js';
import { contentSha, stableJson, utcIso } from '../core/formats.js';
import { parseEpoch, serializeMetadata, typedAttributes } from '../core/metadata.js';

const GOLDEN =
  '{"metadataAttributes":{"deprecated":{"value":{"booleanValue":false,"type":"BOOLEAN"}},'
  + '"modified_at":{"value":{"numberValue":123,"type":"NUMBER"}},'
  + '"title":{"value":{"stringValue":"Doc","type":"STRING"}}}}';

describe('TestContentSha', () => {
  it('differs for different input', () => {
    expect(contentSha('hello')).not.toBe(contentSha('hello!'));
  });

  it('matches known sha256 hex', () => {
    // sha256("hello"): a fixed vector anyone can check.
    expect(contentSha('hello')).toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
  });
});

// The metadata SHA gates re-embedding, so identical metadata must serialize to identical bytes:
// keys sorted at every level, no spaces, insertion order ignored.
describe('TestMetadataBytes', () => {
  it('matches the golden bytes in any insertion order', () => {
    expect(serializeMetadata({ title: 'Doc', deprecated: false, modified_at: 123 })).toBe(GOLDEN);
    expect(serializeMetadata({ modified_at: 123, title: 'Doc', deprecated: false })).toBe(GOLDEN);
  });

  it('typed attributes maps each value type and drops none', () => {
    const typed = typedAttributes({ s: 'x', flag: true, n: 123, list: ['a', 'b'], missing: null, absent: undefined });
    expect(typed).toEqual({
      s: { value: { type: 'STRING', stringValue: 'x' } },
      flag: { value: { type: 'BOOLEAN', booleanValue: true } },
      n: { value: { type: 'NUMBER', numberValue: 123 } },
      list: { value: { type: 'STRING_LIST', stringListValue: ['a', 'b'] } },
    });
  });

  it('parse epoch iso bare date and garbage', () => {
    expect(parseEpoch('2024-06-01T00:00:00Z')).toBe(1717200000);
    expect(parseEpoch('2024-06-01')).toBe(1717200000); // a bare date is midnight UTC
    expect(parseEpoch('not-a-date')).toBeNull();
  });

  it('parse epoch reads offsets and fractions and refuses impossible dates', () => {
    expect(parseEpoch('2024-06-01T02:00:00+02:00')).toBe(1717200000);
    expect(parseEpoch('2024-06-01T00:00:00')).toBe(1717200000); // no offset is UTC
    expect(parseEpoch(' 2024-06-01T00:00:00.999Z ')).toBe(1717200000);
    expect(parseEpoch('2024-02-30')).toBeNull();
    expect(parseEpoch('June 1 2024')).toBeNull();
  });

  // parseEpoch reads compact, week, hour-only and basic forms. Each input lists its exact expected number.
  it('parse epoch accepts compact, week, hour-only and basic forms, with the exact number', () => {
    const cases: [string, number | null][] = [
      ["20260601", 1780272000],
      ["2026-06-01", 1780272000],
      ["2026-W22", 1779667200],
      ["2026W22", 1779667200],
      ["2026-W22-3", 1779840000],
      ["2026W223", 1779840000],
      ["2026-06-01T10", 1780308000],
      ["2026-06-01T1015", 1780308900],
      ["2026-06-01T10:15", 1780308900],
      ["20260601T101530", 1780308930],
      ["2026-06-01T10:15:30,5", 1780308930],
      ["2026-06-01T10:15:30.1234567", 1780308930],
      ["2026-06-01 10:15:30+02", 1780301730],
      ["2026-06-01T10:15:30+0230", 1780299930],
      ["2026-06-01T10:15:30-02:30:15", 1780317945],
      ["2026-06-01T24:00", 1780358400],
      ["2026-06-01T24:00:01", null],
      ["2026-06-01x10:15", 1780308900],
      ["2026-06-01T10:15:30Z", 1780308930],
      ["2026-06-01T10:15:30ZZ", null],
      ["2026-06-0", null],
      ["2026-6-01", null],
      ["20260230", null],
      ["2026-W53", 1798416000],
      ["2020-W53", 1609113600],
      ["2026-06-01T10:60", null],
      ["2026-06-01T10:15:60", null],
      ["2026-06-01T10:15:30+24:00", null],
      ["2026-06-01T10:15:30+23:59", 1780222590],
      ["  2026-06-01\u0085", 1780272000],
      ["2026-06-01T10:15:30.", null],
      ["2026-06-01T10:15:30+", null],
      ["1969-12-31T23:59:59.5", 0],
      ["0001-01-01", -62135596800],
      ["9999-12-31T23:59:59-23:59", 253402387139],
      ["2026-06-01T10:15:30.000001+00:00:00.5", 1780308929],
      ["\u0662\u0660\u0662\u0666-06-01", null],
      ["2026-06-01T10:15:30 ", 1780308930],
      ["2026-06-01T1:15", null],
      ["2026-06-01T10:15:3", null],
      ["2026-06-01T10Z", 1780308000],
      ["2026-06-01T10:15+01", 1780305300],
      ["2026-06-01T101530.5", 1780308930],
      ["2026-06-01T10:1530", null],
      ["2026-W01-0", null],
      ["2026-W01-8", null],
      ["2026-W00", null],
      ["0001022626", -62130758400], // datetime refuses it; date.fromisoformat reads the first 8 digits
      ["00011225308300253", -62104634997],
      ["2026-00-00T24:00", null],
      ["2026-06-01\u00e910:15", 1780308900], // any 1 character separates date and time, a 2-byte one too
      ["2026-06-01\ud83d\ude0010:15", 1780308900],
      ["20260601T1015305", null],
      // Far from 1970 the microseconds pass 2^53; the division is exact and rounds once to a float.
      ["1600-01-01T00:00:00.000001", -11676095999],
      ["1600-01-01T00:00:00.999999", -11676095999],
      ["0001-01-01T00:00:00.000001", -62135596800],
      ["0001-01-01T00:00:00.999999", -62135596799],
      ["9999-12-31T23:59:59.999999", 253402300800],
      ["1500-06-01T12:00:00.5", -14818679999],
    ];
    for (const [input, epoch] of cases) expect([input, parseEpoch(input)]).toEqual([input, epoch]);
  });
});

describe('TestStableJson', () => {
  it('sorts keys at every level and keeps array order', () => {
    expect(stableJson({ b: [3, { d: 1, c: 2 }], a: 'x' })).toBe('{"a":"x","b":[3,{"c":2,"d":1}]}');
  });

  it('sorts integer-like keys as strings', () => {
    expect(stableJson({ 10: 'a', 9: 'b', x: 'c' })).toBe('{"10":"a","9":"b","x":"c"}');
  });

  it('writes non-ASCII text as UTF-8, not as escapes', () => {
    expect(stableJson({ t: 'Ünïcode – T' })).toBe('{"t":"Ünïcode – T"}');
  });
});

// The lock conditions and the last complete sync compare these strings, so string order must be time order.
describe('TestUtcIso', () => {
  it('any zone becomes whole seconds utc with a z', () => {
    expect(utcIso(new Date('2026-09-23T14:00:00+02:00'))).toBe('2026-09-23T12:00:00Z');
  });

  it('a whole second sorts before a later fraction', () => {
    const whole = utcIso(new Date(Date.UTC(2026, 10, 19, 8, 0, 4, 0)));
    const later = utcIso(new Date(Date.UTC(2026, 10, 19, 8, 0, 4, 123)));
    const nextSecond = utcIso(new Date(Date.UTC(2026, 10, 19, 8, 0, 5, 0)));
    expect(whole <= later).toBe(true);
    expect(later < nextSecond).toBe(true);
    expect(later).toBe('2026-11-19T08:00:04Z');
  });

  it('equals the Step Functions ISO_SECONDS picture and truncates', () => {
    // R2: Step Functions writes drainUntil and snapshotCapturedAt with ISO_SECONDS; the code compares
    // those strings with its own.
    const millis = Date.UTC(2026, 11, 3, 10, 0, 0, 999);
    const stepFunctions = jsonata(`$fromMillis(${millis}, ${ISO_SECONDS})`).evaluate({}) as string;
    expect(stepFunctions).toBe('2026-12-03T10:00:00Z');
    expect(utcIso(new Date(millis))).toBe(stepFunctions);
  });
});
