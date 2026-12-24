// The metadata module owns the metadata file: its budget, its bytes,
// its `deprecated` mark and the trimming of a list attribute until the file fits.
import { describe, expect, it } from 'vitest';
import { stableJson } from './formats.js';
import { METADATA_MAX_BYTES, fit, fitsBudget, inspectMetadata, markDeprecated, serializeMetadata } from './metadata.js';

type Attrs = Record<string, { value: Record<string, unknown> }>;
const attributesOf = (text: string): Attrs => (JSON.parse(text) as { metadataAttributes: Attrs }).metadataAttributes;
const bytes = (text: string): number => Buffer.byteLength(text, 'utf8');

describe('Budget', () => {
  it('a file inside the budget passes', () => {
    expect(inspectMetadata(serializeMetadata({ title: 'T' })).ok).toBe(true);
  });

  it('too many bytes is over the budget', () => {
    expect(inspectMetadata(serializeMetadata({ title: 't'.repeat(METADATA_MAX_BYTES) }))).toEqual({
      ok: false,
      reason: 'metadata-over-budget',
    });
  });

  it('malformed json has its own reason', () => {
    expect(inspectMetadata('{"metadataAttributes": ')).toEqual({ ok: false, reason: 'metadata-malformed' });
  });

  it('a file of the wrong shape is malformed', () => {
    for (const text of [
      '{"metadataAttributes": null}',
      '{"metadataAttributes": "x"}',
      '{"metadataAttributes": [1, 2]}',
      '[]',
      '"x"',
      '{}',
      '{"source": "x"}',
      '{"metadataAttributes": {"title": "T"}}',
      '{"metadataAttributes": {"title": {"type": "STRING"}}}',
    ]) {
      expect(inspectMetadata(text), text).toEqual({ ok: false, reason: 'metadata-malformed' });
    }
  });
});

// The budget measures the UTF-8 bytes of the exact string written. Bedrock skips a metadata file
// over 1 KB with no alarm, so 1 byte matters.
describe('Budget boundary', () => {
  /** A metadata file of exactly `size` bytes, its title padded with `filler`. */
  const fileOf = (size: number, filler: string): string => {
    let title = '';
    while (bytes(serializeMetadata({ title: title + filler })) <= size) title += filler;
    // Pad the rest with 1-byte characters.
    while (bytes(serializeMetadata({ title })) < size) title += 'a';
    const text = serializeMetadata({ title });
    expect(bytes(text)).toBe(size);
    return text;
  };

  for (const [name, filler] of [
    ['ASCII', 'a'],
    ['2-byte', 'é'],
    ['3-byte', '–'],
    ['4-byte', '😀'],
  ] as const) {
    it(`a ${name} title: 920 and 921 bytes fit, 922 bytes is over the budget`, () => {
      expect(inspectMetadata(fileOf(920, filler)).ok).toBe(true);
      expect(inspectMetadata(fileOf(921, filler)).ok).toBe(true);
      expect(inspectMetadata(fileOf(922, filler))).toEqual({ ok: false, reason: 'metadata-over-budget' });
    });
  }

  it('counts bytes, not characters', () => {
    const text = fileOf(922, '😀');
    expect(text.length).toBeLessThan(922); // UTF-16 code units: fewer than the bytes
    expect(inspectMetadata(text)).toEqual({ ok: false, reason: 'metadata-over-budget' });
  });

  it('fitsBudget checks exact UTF-8 byte boundary (921 fits, 922 does not)', () => {
    expect(fitsBudget(fileOf(921, '😀'))).toBe(true);
    expect(fitsBudget(fileOf(922, '😀'))).toBe(false);
    expect(fitsBudget('a'.repeat(METADATA_MAX_BYTES))).toBe(true);
    expect(fitsBudget('a'.repeat(METADATA_MAX_BYTES + 1))).toBe(false);
  });

  it('inspectMetadata validates shape, byte budget and deprecated flag in one parse', () => {
    expect(inspectMetadata(serializeMetadata({ title: 'T', deprecated: true }))).toEqual({
      ok: true,
      deprecated: true,
    });
    expect(inspectMetadata(serializeMetadata({ title: 'T', deprecated: false }))).toEqual({
      ok: true,
      deprecated: false,
    });
    expect(inspectMetadata(serializeMetadata({ title: 'T' }))).toEqual({
      ok: true,
      deprecated: false,
    });
    expect(inspectMetadata(fileOf(921, 'é'))).toEqual({ ok: true, deprecated: false });
    expect(inspectMetadata(fileOf(922, 'é'))).toEqual({ ok: false, reason: 'metadata-over-budget' });
    expect(inspectMetadata('{"metadataAttributes": ')).toEqual({ ok: false, reason: 'metadata-malformed' });
    expect(inspectMetadata('{"metadataAttributes":{"title":"flat"}}')).toEqual({
      ok: false,
      reason: 'metadata-malformed',
    });
  });
});

describe('Fit', () => {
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
    serializeMetadata({
      source: 'gitlab',
      title: 'Ünïcode – T',
      deprecated: false,
      modified_at: 1,
      identifiers: ['route#/x'],
    }),
    serializeMetadata({ source: 'confluence', title: 'T', deprecated: true }),
    '{"t":"x/a.md"}',
    '{ "metadataAttributes" : {"title": {"value": {"type": "STRING", "stringValue": "T"}}} }',
  ];

  it('the output keeps every other attribute', () => {
    // The input with `deprecated: true` set, every other attribute kept, in the serializer format.
    for (const text of SAMPLES) {
      const data = JSON.parse(text) as { metadataAttributes?: Record<string, unknown> };
      const expected = {
        ...data,
        metadataAttributes: {
          ...data.metadataAttributes,
          deprecated: { value: { type: 'BOOLEAN', booleanValue: true } },
        },
      };
      expect(markDeprecated(text), text).toBe(stableJson(expected));
    }
  });

  it('the output is in the serializer format', () => {
    const text = serializeMetadata({ title: 'T', deprecated: false });
    expect(markDeprecated(text)).toBe(serializeMetadata({ title: 'T', deprecated: true }));
    expect(markDeprecated(markDeprecated(text))).toBe(markDeprecated(text));
  });
});
