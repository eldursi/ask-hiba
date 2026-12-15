// Twin of test_metadata_module.py. The metadata module owns the metadata file: its budget, its bytes,
// its `deprecated` mark and the trimming of a list attribute until the file fits (D-25, D-163).
import { describe, expect, it } from 'vitest';
import { stableJson } from '../core/formats.js';
import {
  KB_METADATA_CAP_BYTES, KB_METADATA_CAP_KEYS, METADATA_LIMITS, METADATA_MALFORMED, METADATA_MAX_BYTES,
  METADATA_MAX_KEYS, METADATA_OVER_CAP, checkBudget, fit, markDeprecated, serializeMetadata,
} from '../core/metadata.js';

type Attrs = Record<string, { value: Record<string, unknown> }>;
const attributesOf = (text: string): Attrs => (JSON.parse(text) as { metadataAttributes: Attrs }).metadataAttributes;
const keys = (text: string): number => Object.keys(attributesOf(text)).length;
const bytes = (text: string): number => Buffer.byteLength(text, 'utf8');

describe('Budget', () => {
  it('the budget keeps a margin under the kb cap', () => {
    expect([METADATA_MAX_BYTES, METADATA_MAX_KEYS]).toEqual([921, 30]);
    expect(METADATA_MAX_BYTES).toBeLessThan(KB_METADATA_CAP_BYTES);
    expect(METADATA_MAX_KEYS).toBeLessThan(KB_METADATA_CAP_KEYS);
  });

  it('a file inside both limits passes', () => {
    expect(checkBudget(serializeMetadata({ title: 'T' }))).toBeNull();
  });

  it('too many bytes is over the cap', () => {
    expect(checkBudget(serializeMetadata({ title: 't'.repeat(METADATA_MAX_BYTES) }))).toBe(METADATA_OVER_CAP);
  });

  it('too many keys is over the cap', () => {
    const attrs = Object.fromEntries(Array.from({ length: METADATA_MAX_KEYS + 1 }, (_, i) => [`k${i}`, true]));
    expect(checkBudget(serializeMetadata(attrs))).toBe(METADATA_OVER_CAP);
  });

  it('the key limit holds on its own', () => {
    // 30 typed keys are over 921 bytes, so the byte limit is raised to test the key limit alone.
    const limits = { ...METADATA_LIMITS, maxBytes: 100_000 };
    const attrs = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, true]));
    expect(checkBudget(serializeMetadata(attrs(30)), limits)).toBeNull();
    expect(checkBudget(serializeMetadata(attrs(31)), limits)).toBe(METADATA_OVER_CAP);
  });

  it('malformed json has its own reason', () => {
    expect(METADATA_MALFORMED).toBe('metadata-malformed');
    expect(checkBudget('{"metadataAttributes": ')).toBe(METADATA_MALFORMED);
  });

  it('a file of the wrong shape is malformed', () => {
    for (const text of [
      '{"metadataAttributes": null}', '{"metadataAttributes": "x"}', '{"metadataAttributes": [1, 2]}',
      '[]', '"x"', '{"metadataAttributes": {"title": "T"}}',
      '{"metadataAttributes": {"title": {"type": "STRING"}}}',
    ]) {
      expect(checkBudget(text), text).toBe(METADATA_MALFORMED);
    }
  });
});

// The budget measures the UTF-8 bytes of the exact string written. Bedrock skips a metadata file
// over 1 KB with no alarm, so 1 byte matters.
describe('Budget boundary', () => {
  /** A metadata file of exactly `size` bytes, its title padded with `filler`. */
  function fileOf(size: number, filler: string): string {
    let title = '';
    while (bytes(serializeMetadata({ title: title + filler })) <= size) title += filler;
    // Pad the rest with 1-byte characters.
    while (bytes(serializeMetadata({ title })) < size) title += 'a';
    const text = serializeMetadata({ title });
    expect(bytes(text)).toBe(size);
    return text;
  }

  for (const [name, filler] of [['ASCII', 'a'], ['2-byte', 'é'], ['3-byte', '–'], ['4-byte', '😀']] as const) {
    it(`a ${name} title: 920 and 921 bytes fit, 922 bytes is over the cap`, () => {
      expect(checkBudget(fileOf(920, filler))).toBeNull();
      expect(checkBudget(fileOf(921, filler))).toBeNull();
      expect(checkBudget(fileOf(922, filler))).toBe(METADATA_OVER_CAP);
    });
  }

  it('counts bytes, not characters', () => {
    const text = fileOf(922, '😀');
    expect(text.length).toBeLessThan(922); // UTF-16 code units: fewer than the bytes
    expect(checkBudget(text)).toBe(METADATA_OVER_CAP);
  });
});

describe('Fit', () => {
  it('a key count overflow trims the list', () => {
    // 30 typed keys are over 921 bytes on their own, so the byte limit is raised here to test the
    // key limit alone. 30 plain keys + the list = 31 keys: the list goes.
    const limits = { ...METADATA_LIMITS, maxBytes: 100_000 };
    const attributes = Object.fromEntries(Array.from({ length: METADATA_MAX_KEYS }, (_, i) => [`k${String(i).padStart(2, '0')}`, true]));
    const text = fit({ ...attributes, identifiers: ['a#1', 'b#2'] }, 'identifiers', limits);
    expect(checkBudget(text, limits)).toBeNull();
    expect(attributesOf(text)).not.toHaveProperty('identifiers');
    expect(keys(text)).toBe(METADATA_MAX_KEYS);
  });

  it('a byte overflow drops items from the end', () => {
    const items = Array.from({ length: 10 }, (_, n) => `service-repo#${'x'.repeat(80)}-${n}`);
    const text = fit({ title: 'T', identifiers: items }, 'identifiers');
    const kept = attributesOf(text).identifiers!.value.stringListValue as string[];
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(10);
    expect(kept).toEqual(items.slice(0, kept.length));
    expect(bytes(text)).toBeLessThanOrEqual(METADATA_MAX_BYTES);
    // The largest prefix that fits: 1 more item is over the budget.
    const more = serializeMetadata({ title: 'T', identifiers: items.slice(0, kept.length + 1) });
    expect(bytes(more)).toBeGreaterThan(METADATA_MAX_BYTES);
  });

  it('an empty list is absent', () => {
    expect(fit({ title: 'T', identifiers: [] }, 'identifiers')).toBe(serializeMetadata({ title: 'T' }));
  });

  it('a file that fits is the serializer output', () => {
    const attributes = { title: 'T', identifiers: ['a#1'] };
    expect(fit(attributes, 'identifiers')).toBe(serializeMetadata(attributes));
  });
});

describe('MarkDeprecated', () => {
  const SAMPLES = [
    serializeMetadata({ source: 'gitlab', title: 'Ünïcode – T', deprecated: false, modified_at: 1, identifiers: ['route#/x'] }),
    serializeMetadata({ source: 'confluence', title: 'T', deprecated: true }),
    '{"t":"x/a.md"}',
    '{ "metadataAttributes" : {"title": {"value": {"type": "STRING", "stringValue": "T"}}} }',
  ];

  it('the output equals the previous engine output', () => {
    // The input with `deprecated: true` set, every other attribute kept, in the serializer format.
    for (const text of SAMPLES) {
      const data = JSON.parse(text) as { metadataAttributes?: Record<string, unknown> };
      const expected = { ...data, metadataAttributes: { ...data.metadataAttributes, deprecated: { value: { type: 'BOOLEAN', booleanValue: true } } } };
      expect(markDeprecated(text), text).toBe(stableJson(expected));
    }
  });

  it('the output is in the serializer format', () => {
    const text = serializeMetadata({ title: 'T', deprecated: false });
    expect(markDeprecated(text)).toBe(serializeMetadata({ title: 'T', deprecated: true }));
    expect(markDeprecated(markDeprecated(text))).toBe(markDeprecated(text));
  });
});
