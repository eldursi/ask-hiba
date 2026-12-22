// The metadata file, shared by every source so no source module imports another: its typed attributes,
// its text (`serializeMetadata`), its budget (`checkBudget`), the trimming of a list attribute until
// it fits (`fit`) and the `deprecated` mark the scope run sets (`markDeprecated`).
import { stableJson } from './formats.js';

// A Bedrock KB on S3 Vectors skips a metadata file over 1 KB silently, with no alarm; more than 35 keys fail
// that 1 document (D-163). The budget keeps a margin for what Bedrock adds per vector. The 35-key cap never
// decides: at most 18 keys fit in these bytes.
const KB_METADATA_CAP_BYTES = 1024;
export const METADATA_MAX_BYTES = Math.floor((KB_METADATA_CAP_BYTES * 9) / 10); // 921: 10% margin

/** Why a metadata file is held back (stored in the sync state and logged in `RAG_INGEST_HELD_BACK`). */
export type BudgetReason = 'metadata-malformed' | 'metadata-over-budget';

/** The result of inspecting a metadata file in a single JSON parse. */
export type MetadataInspection =
  { readonly ok: true; readonly deprecated: boolean } | { readonly ok: false; readonly reason: BudgetReason };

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
export const typedAttributes = (attributes: Attributes): Record<string, TypedAttribute> => {
  const typed: Record<string, TypedAttribute> = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (value === null || value === undefined) continue;
    if (typeof value === 'boolean') typed[key] = { value: { type: 'BOOLEAN', booleanValue: value } };
    else if (typeof value === 'number') typed[key] = { value: { type: 'NUMBER', numberValue: value } };
    else if (typeof value === 'string') typed[key] = { value: { type: 'STRING', stringValue: value } };
    else typed[key] = { value: { type: 'STRING_LIST', stringListValue: [...value] } };
  }
  return typed;
};

// `YYYY-MM-DD`, optionally followed by `T` or a space and `hh:mm[:ss[.fraction]]` and an offset (`Z`, `+hh:mm`, `+hhmm`).
const ISO_DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/i;

/**
 * An ISO date or date-time string as epoch seconds (UTC), or null when it does not match the form above (the letters T and Z in either case) or names an
 * impossible date or time zone offset. A value without an offset is UTC; a fraction of a second is dropped. The same input
 * always gives the same number, so it never changes the metadata SHA by itself.
 */
export const parseEpoch = (raw: string): number | null => {
  const m = ISO_DATE_TIME.exec(raw.trim());
  if (!m) return null;
  const [year, month, day, hour, minute, second] = [m[1], m[2], m[3], m[4] ?? '0', m[5] ?? '0', m[6] ?? '0'].map(
    Number,
  ) as [number, number, number, number, number, number];
  if (hour > 23 || minute > 59 || second > 59) return null;
  const at = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (at.getUTCFullYear() !== year || at.getUTCMonth() !== month - 1 || at.getUTCDate() !== day) return null;
  const zone = m[7]?.toUpperCase();
  const zoneHours = zone === undefined || zone === 'Z' ? 0 : Number(zone.slice(1, 3));
  const zoneMinutes = zone === undefined || zone === 'Z' ? 0 : Number(zone.slice(-2));
  if (zoneHours > 23 || zoneMinutes > 59) return null;
  const offsetMinutes = (zone?.startsWith('-') ? -1 : 1) * (zoneHours * 60 + zoneMinutes);
  return at.getTime() / 1000 - offsetMinutes * 60;
};

/**
 * The metadata file text: typed `metadataAttributes`, keys sorted, compact (`stableJson`). Identical
 * metadata always gives identical text (the metadata SHA must be stable).
 */
export const serializeMetadata = (attributes: Attributes): string => {
  return stableJson({ metadataAttributes: typedAttributes(attributes) });
};

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Whether `text` fits inside the UTF-8 byte budget without parsing JSON (for trimming loops over `serializeMetadata`). */
export const fitsBudget = (text: string): boolean => Buffer.byteLength(text, 'utf8') <= METADATA_MAX_BYTES;

/**
 * Validate a metadata file's JSON shape, UTF-8 byte budget and `deprecated` flag in a single parse.
 * A file that is not a JSON object, or whose `metadataAttributes` is not an object of typed values,
 * is `metadata-malformed`.
 */
export const inspectMetadata = (text: string): MetadataInspection => {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'metadata-malformed' };
  }
  if (!isObject(raw)) return { ok: false, reason: 'metadata-malformed' };
  const attributes = raw.metadataAttributes;
  if (
    !isObject(attributes) ||
    !Object.values(attributes).every((v) => isObject(v) && isObject(v.value) && 'type' in v.value)
  ) {
    return { ok: false, reason: 'metadata-malformed' }; // not the typed shape `serializeMetadata` writes
  }
  if (!fitsBudget(text)) return { ok: false, reason: 'metadata-over-budget' };
  const dep = attributes.deprecated;
  const deprecated = isObject(dep) && isObject(dep.value) && dep.value.booleanValue === true;
  return { ok: true, deprecated };
};

/**
 * The hold-back reason for a metadata file, or null when it fits. Bytes are the UTF-8 bytes of the
 * exact text written. A file that is not a JSON object, or whose `metadataAttributes` is not an object
 * of typed values, is `metadata-malformed`.
 */
export const checkBudget = (text: string): BudgetReason | null => {
  const inspected = inspectMetadata(text);
  return inspected.ok ? null : inspected.reason;
};

/**
 * Serialize `attributes`, dropping items from the end of the list `attributes[listKey]` until the
 * file fits the budget; an empty list is absent. A file still over the budget without the list is
 * returned as is: `checkBudget` then holds the document back.
 */
export const fit = (attributes: Attributes, listKey: string): string => {
  const list = attributes[listKey];
  const items = Array.isArray(list) ? [...(list as readonly string[])] : [];
  for (;;) {
    const text = serializeMetadata({ ...attributes, [listKey]: items.length > 0 ? items : null });
    if (items.length === 0 || fitsBudget(text)) return text;
    items.pop();
  }
};

/** The stored metadata file `text` with `deprecated: true`, in the `serializeMetadata` format. */
export const markDeprecated = (text: string): string => {
  const data = JSON.parse(text) as Record<string, unknown>;
  const attributes = isObject(data.metadataAttributes) ? data.metadataAttributes : {};
  return stableJson({ ...data, metadataAttributes: { ...attributes, ...typedAttributes({ deprecated: true }) } });
};
