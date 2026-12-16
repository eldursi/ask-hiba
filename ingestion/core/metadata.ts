// The metadata file, shared by every source so no source module imports another: its typed attributes,
// its text (`serializeMetadata`), its budget (`checkBudget`), the trimming of a list attribute until
// it fits (`fit`) and the `deprecated` mark the engine sets (`markDeprecated`).
import { pyStrip, stableJson } from './formats.js';
import { isoEpochSeconds } from './iso-date.js';

// A Bedrock KB on S3 Vectors skips a metadata file over 1 KB, with no alarm (D-163). The budget keeps a
// margin for what Bedrock adds per vector. The 35-key cap of the KB never decides: at most 18 keys fit in
// these bytes.
const KB_METADATA_CAP_BYTES = 1024;
export const METADATA_MAX_BYTES = Math.floor((KB_METADATA_CAP_BYTES * 9) / 10); // 921: 10% margin

/** Why a metadata file is held back (stored in the sync state and logged in `RAG_INGEST_HELD_BACK`). */
type BudgetReason = 'metadata-malformed' | 'metadata-over-budget';

/** An attribute value before typing. `null` and `undefined` mean "absent". */
type AttributeValue = string | number | boolean | readonly string[] | null | undefined;
export type Attributes = Readonly<Record<string, AttributeValue>>;

/** Bedrock `MetadataAttributeValue`, wrapped in `{value: ...}` as the S3 connector requires. */
type TypedAttribute =
  | { readonly value: { readonly type: 'STRING'; readonly stringValue: string } }
  | { readonly value: { readonly type: 'BOOLEAN'; readonly booleanValue: boolean } }
  | { readonly value: { readonly type: 'NUMBER'; readonly numberValue: number } }
  | { readonly value: { readonly type: 'STRING_LIST'; readonly stringListValue: readonly string[] } };

/**
 * The typed `metadataAttributes` the S3 connector requires: each attribute is
 * `{value: {type, <typed>Value}}`, not a flat key to string map. An absent value is left out (an
 * unknown `modified_at` is omitted).
 */
export function typedAttributes(attributes: Attributes): Record<string, TypedAttribute> {
  const typed: Record<string, TypedAttribute> = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (value === null || value === undefined) continue;
    if (typeof value === 'boolean') typed[key] = { value: { type: 'BOOLEAN', booleanValue: value } };
    else if (typeof value === 'number') typed[key] = { value: { type: 'NUMBER', numberValue: value } };
    else if (typeof value === 'string') typed[key] = { value: { type: 'STRING', stringValue: value } };
    else typed[key] = { value: { type: 'STRING_LIST', stringListValue: [...value] } };
  }
  return typed;
}

/**
 * A date or date-time string as epoch seconds (UTC), or null when it does not parse: the text is
 * stripped of whitespace (`pyStrip`), every `Z` becomes `+00:00`, and the rest
 * is read as an ISO date-time (`iso-date.ts`). A value without an offset is UTC. The same input
 * always gives the same number, so it never changes the metadata SHA by itself.
 */
export function parseEpoch(raw: string): number | null {
  return isoEpochSeconds(pyStrip(raw).replaceAll('Z', '+00:00'));
}

/**
 * The metadata file text: typed `metadataAttributes`, keys sorted, compact (`stableJson`). Identical
 * metadata always gives identical text (the metadata SHA must be stable).
 */
export function serializeMetadata(attributes: Attributes): string {
  return stableJson({ metadataAttributes: typedAttributes(attributes) });
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The hold-back reason for a metadata file, or null when it fits. Bytes are the UTF-8 bytes of the
 * exact text written. A file that is not a JSON object, or whose `metadataAttributes` is not an object
 * of typed values, is `metadata-malformed`.
 */
export function checkBudget(text: string): BudgetReason | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return 'metadata-malformed';
  }
  if (!isObject(raw)) return 'metadata-malformed';
  const attributes = 'metadataAttributes' in raw ? raw.metadataAttributes : {};
  if (!isObject(attributes)
    || !Object.values(attributes).every((v) => isObject(v) && isObject(v.value) && 'type' in v.value)) {
    return 'metadata-malformed'; // not the typed shape `serializeMetadata` writes
  }
  if (Buffer.byteLength(text, 'utf8') > METADATA_MAX_BYTES) return 'metadata-over-budget';
  return null;
}

/**
 * Serialize `attributes`, dropping items from the end of the list `attributes[listKey]` until the
 * file fits the budget; an empty list is absent. A file still over the budget without the list is
 * returned as is: `checkBudget` then holds the document back.
 */
export function fit(attributes: Attributes, listKey: string): string {
  const list = attributes[listKey];
  const items = Array.isArray(list) ? [...(list as readonly string[])] : [];
  for (;;) {
    const text = serializeMetadata({ ...attributes, [listKey]: items.length > 0 ? items : null });
    if (items.length === 0 || checkBudget(text) === null) return text;
    items.pop();
  }
}

/** The stored metadata file `text` with `deprecated: true`, in the `serializeMetadata` format. */
export function markDeprecated(text: string): string {
  const data = JSON.parse(text) as Record<string, unknown>;
  const attributes = isObject(data.metadataAttributes) ? data.metadataAttributes : {};
  return stableJson({ ...data, metadataAttributes: { ...attributes, ...typedAttributes({ deprecated: true }) } });
}
