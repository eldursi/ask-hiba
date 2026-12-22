// The scope state file: types, empty state, strict parser, serialiser and the key rules.
// Pure: no I/O.
import { SOURCE_PREFIXES, STATE_ROOT, type SyncSource } from '../../contracts/runtime-constants.js';
import { StateCorruptError } from './errors.js';
import { UTC_SECONDS_ISO, stableJson } from './formats.js';

export interface OwnerMark {
  readonly invocation: string;
  readonly expiresAt: string;
}
export interface GitlabCursor {
  readonly branch: string;
  readonly sha: string;
}
export interface ConfluenceCursor {
  readonly spaceId: string;
}
export type Cursor = GitlabCursor | ConfluenceCursor;
export interface StoredObject {
  readonly sha: string;
  readonly etag: string;
}
export interface DocRecord {
  readonly v: string;
  readonly body: StoredObject;
  readonly meta: StoredObject;
}
export const HELD_BACK_REASONS = ['not-utf8', 'metadata-malformed', 'metadata-over-budget', 'unread-3-runs'] as const;
export type HeldBackReason = (typeof HELD_BACK_REASONS)[number];
export interface HeldBackRecord {
  readonly v: string;
  readonly reason: HeldBackReason;
  readonly at: string;
  readonly run: string;
}
interface FailureRecord {
  readonly v: string;
  readonly count: number;
  readonly run: string;
}
interface Unreadable {
  readonly reason: string;
  readonly since: string;
  readonly lastGoodSync: string | null;
}
export type ListingKind = 'inventory' | 'delta';
export type FoundFile = readonly [path: string, blobId: string];
export type FoundPage = readonly [pageId: string, version: number, title: string];
export interface GitlabTreeListing {
  readonly stage: 'listing';
  readonly kind: ListingKind;
  readonly target: GitlabCursor;
  readonly phase: 'tree';
  readonly next: string | null;
  readonly found: readonly FoundFile[];
}
export interface ConfluencePagesListing {
  readonly stage: 'listing';
  readonly kind: ListingKind;
  readonly target: ConfluenceCursor;
  readonly phase: 'pages';
  readonly next: string | null;
  readonly found: readonly FoundPage[];
}
/** The label phase: `labelIds` are the ids of the `deprecated` labels found so far (every prefix counts). */
export interface ConfluenceLabelListing {
  readonly stage: 'listing';
  readonly kind: ListingKind;
  readonly target: ConfluenceCursor;
  readonly phase: 'label';
  readonly next: string | null;
  readonly found: readonly FoundPage[];
  readonly labelIds: readonly string[];
}
/** The labelPages phase: `labelIds` are the labels still to list, the first one now; `labelled` the page ids so far. */
export interface ConfluenceLabelPagesListing {
  readonly stage: 'listing';
  readonly kind: ListingKind;
  readonly target: ConfluenceCursor;
  readonly phase: 'labelPages';
  readonly labelIds: readonly string[];
  readonly next: string | null;
  readonly found: readonly FoundPage[];
  readonly labelled: readonly string[];
}
export type ListingStage =
  GitlabTreeListing | ConfluencePagesListing | ConfluenceLabelListing | ConfluenceLabelPagesListing;
export interface GitlabRef {
  readonly key: string;
  readonly path: string;
  readonly v: string | null;
}
/** `title` is the listed title: the fallback when a page read has none. */
export interface ConfluenceRef {
  readonly key: string;
  readonly pageId: string;
  readonly title: string;
  readonly v: string | null;
}
export interface FetchingStage {
  readonly stage: 'fetching';
  readonly kind: ListingKind;
  readonly target: Cursor;
  readonly pending: readonly (GitlabRef | ConfluenceRef)[];
}
type SavedListing = ListingStage | FetchingStage;

export interface ScopeState {
  readonly source: SyncSource;
  readonly scope: string;
  readonly ownerMark: OwnerMark | null;
  readonly cursor: Cursor | null;
  readonly docs: Readonly<Record<string, DocRecord>>;
  readonly heldBack: Readonly<Record<string, HeldBackRecord>>;
  readonly failures: Readonly<Record<string, FailureRecord>>;
  readonly unreadable: Unreadable | null;
  readonly refetch: readonly string[];
  readonly inFlight: readonly string[];
  readonly listing: SavedListing | null;
}

export const STATE_FIELDS = [
  'source',
  'scope',
  'ownerMark',
  'cursor',
  'docs',
  'heldBack',
  'failures',
  'unreadable',
  'refetch',
  'inFlight',
  'listing',
] as const;

// ---- keys: the 1 home for the key rules ----

/** A path under the scope prefix: no leading `/`, and no empty, `.` or `..` segment. */
const isRelativeKey = (key: string): boolean =>
  key.split('/').every((part) => part !== '' && part !== '.' && part !== '..');

/** A scope name is a `/`-joined path (a GitLab project) or a space key; it must stay inside `<source>/`. */
const checkScope = (scope: string): void => {
  if (!isRelativeKey(scope)) throw new RangeError(`not a valid scope name: ${JSON.stringify(scope)}`);
};

/** `ingestion-state/<source>/<URL-encoded scope>.json`: outside every indexed prefix. */
export const stateKey = (source: SyncSource, scope: string): string => {
  checkScope(scope);
  return `${STATE_ROOT}${source}/${encodeURIComponent(scope)}.json`;
};

/** The corpus prefix of a scope: `gitlab/<project>/` or `confluence/<space>/`. */
export const scopePrefix = (source: SyncSource, scope: string): string => {
  checkScope(scope);
  return `${SOURCE_PREFIXES[source]}${scope}/`;
};

/** The object key of a document, from its key relative to the scope prefix. */
export const documentKey = (source: SyncSource, scope: string, relativeKey: string): string => {
  if (!isRelativeKey(relativeKey)) throw new RangeError(`not a relative key: ${JSON.stringify(relativeKey)}`);
  return `${scopePrefix(source, scope)}${relativeKey}`;
};

/** The metadata file of a document object (Bedrock S3 connector convention): `<object key>.metadata.json`. */
export const metadataKey = (objectKey: string): string => `${objectKey}.metadata.json`;

// ---- empty state and serialiser ----

export const emptyState = (source: SyncSource, scope: string): ScopeState => {
  checkScope(scope);
  return {
    source,
    scope,
    ownerMark: null,
    cursor: null,
    docs: {},
    heldBack: {},
    failures: {},
    unreadable: null,
    refetch: [],
    inFlight: [],
    listing: null,
  };
};

/** `stableJson`: equal states give equal bytes, so a state write that changes nothing is detectable. */
export const serializeState = (state: ScopeState): string => stableJson(state);

// ---- strict parser ----

type Obj = Record<string, unknown>;

const bad = (at: string, why: string): never => {
  throw new StateCorruptError(`state file: ${at} ${why}`);
};

const isObject = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** An object with exactly these fields: a missing or an unknown field is corrupt. */
const exact = (v: unknown, at: string, fields: readonly string[]): Obj => {
  if (!isObject(v)) return bad(at, 'must be an object');
  for (const name of Object.keys(v)) if (!fields.includes(name)) bad(`${at}.${name}`, 'is an unknown field');
  for (const name of fields) if (!Object.hasOwn(v, name)) bad(`${at}.${name}`, 'is missing');
  return v;
};

const text = (v: unknown, at: string): string => {
  if (typeof v !== 'string' || v === '') bad(at, 'must be a non-empty string');
  return v as string;
};

/** A version identity: a blob id, a Confluence token or `commit:<sha>`. Never empty. */
const version = (v: unknown, at: string): void => {
  if (text(v, at) === 'commit:') bad(at, 'is a commit: value with no sha');
};

const utc = (v: unknown, at: string): void => {
  if (typeof v !== 'string' || !UTC_SECONDS_ISO.test(v)) bad(at, 'must be a UTC time in whole seconds with a Z');
};

const relative = (v: unknown, at: string): void => {
  if (typeof v !== 'string' || !isRelativeKey(v)) bad(at, 'must be a key relative to the scope prefix');
};

const list = (v: unknown, at: string, each: (item: unknown, at: string) => void): void => {
  if (!Array.isArray(v)) bad(at, 'must be an array');
  for (const [i, item] of (v as unknown[]).entries()) {
    each(item, `${at}[${i}]`);
  }
};

/** A tuple of fixed length, checked item by item. */
const tuple = (v: unknown, at: string, checks: readonly ((item: unknown, at: string) => void)[]): void => {
  if (!Array.isArray(v) || v.length !== checks.length) bad(at, `must be an array of ${checks.length} items`);
  for (const [i, check] of checks.entries()) {
    check((v as unknown[])[i], `${at}[${i}]`);
  }
};

/** A map from relative key to a record. */
const keyed = (v: unknown, at: string, each: (record: unknown, at: string) => void): void => {
  if (!isObject(v)) bad(at, 'must be an object');
  for (const [key, record] of Object.entries(v as Obj)) {
    relative(key, `${at} key ${JSON.stringify(key)}`);
    each(record, `${at}[${JSON.stringify(key)}]`);
  }
};

const nextCursor = (v: unknown, at: string): void => {
  if (v !== null) text(v, at);
};

const stored = (v: unknown, at: string): void => {
  const o = exact(v, at, ['sha', 'etag']);
  text(o.sha, `${at}.sha`);
  text(o.etag, `${at}.etag`);
};

const docRecord = (v: unknown, at: string): void => {
  const o = exact(v, at, ['v', 'body', 'meta']);
  version(o.v, `${at}.v`);
  stored(o.body, `${at}.body`);
  stored(o.meta, `${at}.meta`);
};

const heldBackRecord = (v: unknown, at: string): void => {
  const o = exact(v, at, ['v', 'reason', 'at', 'run']);
  version(o.v, `${at}.v`);
  if (!(HELD_BACK_REASONS as readonly unknown[]).includes(o.reason)) bad(`${at}.reason`, 'is not a held-back reason');
  utc(o.at, `${at}.at`);
  text(o.run, `${at}.run`);
};

const failureRecord = (v: unknown, at: string): void => {
  const o = exact(v, at, ['v', 'count', 'run']);
  version(o.v, `${at}.v`);
  if (!Number.isInteger(o.count) || (o.count as number) < 1) bad(`${at}.count`, 'must be a positive whole number');
  text(o.run, `${at}.run`);
};

const ownerMark = (v: unknown, at: string): void => {
  if (v === null) return;
  const o = exact(v, at, ['invocation', 'expiresAt']);
  text(o.invocation, `${at}.invocation`);
  utc(o.expiresAt, `${at}.expiresAt`);
};

const unreadable = (v: unknown, at: string): void => {
  if (v === null) return;
  const o = exact(v, at, ['reason', 'since', 'lastGoodSync']);
  text(o.reason, `${at}.reason`);
  utc(o.since, `${at}.since`);
  if (o.lastGoodSync !== null) utc(o.lastGoodSync, `${at}.lastGoodSync`);
};

/** A cursor or a listing target: the form of the source. */
const cursor = (source: SyncSource, v: unknown, at: string): void => {
  if (source === 'gitlab') {
    const o = exact(v, at, ['branch', 'sha']);
    text(o.branch, `${at}.branch`);
    text(o.sha, `${at}.sha`);
  } else {
    text(exact(v, at, ['spaceId']).spaceId, `${at}.spaceId`);
  }
};

const listingKind = (v: unknown, at: string): void => {
  if (v !== 'inventory' && v !== 'delta') bad(at, 'must be inventory or delta');
};

const foundFile = (v: unknown, at: string): void => tuple(v, at, [relative, text]);
const foundPage = (v: unknown, at: string): void =>
  tuple(v, at, [
    text,
    (n, where) => {
      if (!Number.isInteger(n)) bad(where, 'must be a whole number');
    },
    (t, where) => {
      if (typeof t !== 'string') bad(where, 'must be a string');
    },
  ]);

const LISTING_BASE = ['stage', 'kind', 'target', 'phase', 'next', 'found'] as const;

/** A paused listing, in the phase of its source. A label listing holds `labelIds`; a labelPages listing also `labelled`. */
const listingStage = (source: SyncSource, v: Obj, at: string): void => {
  const phase = v.phase;
  const fields =
    phase === 'labelPages'
      ? [...LISTING_BASE, 'labelIds', 'labelled']
      : phase === 'label'
        ? [...LISTING_BASE, 'labelIds']
        : LISTING_BASE;
  const o = exact(v, at, fields);
  listingKind(o.kind, `${at}.kind`);
  cursor(source, o.target, `${at}.target`);
  nextCursor(o.next, `${at}.next`);
  if (source === 'gitlab') {
    if (phase !== 'tree') bad(`${at}.phase`, 'must be tree for a GitLab listing');
    list(o.found, `${at}.found`, foundFile);
    return;
  }
  if (!['pages', 'label', 'labelPages'].includes(phase as string))
    bad(`${at}.phase`, 'must be pages, label or labelPages');
  list(o.found, `${at}.found`, foundPage);
  if (phase === 'label') list(o.labelIds, `${at}.labelIds`, text);
  if (phase === 'labelPages') {
    list(o.labelIds, `${at}.labelIds`, text);
    if ((o.labelIds as unknown[]).length === 0) bad(`${at}.labelIds`, 'must name the label to list');
    list(o.labelled, `${at}.labelled`, text);
  }
};

/** A planned listing: the refs still to fetch. Only a pending ref may have an unknown `v`. */
const fetchingStage = (source: SyncSource, v: unknown, at: string): void => {
  const o = exact(v, at, ['stage', 'kind', 'target', 'pending']);
  listingKind(o.kind, `${at}.kind`);
  cursor(source, o.target, `${at}.target`);
  list(o.pending, `${at}.pending`, (ref, where) => {
    const r = exact(ref, where, source === 'gitlab' ? ['key', 'path', 'v'] : ['key', 'pageId', 'title', 'v']);
    relative(r.key, `${where}.key`);
    if (source === 'gitlab') relative(r.path, `${where}.path`);
    else {
      text(r.pageId, `${where}.pageId`);
      if (typeof r.title !== 'string') bad(`${where}.title`, 'must be a string');
    }
    if (r.v !== null) version(r.v, `${where}.v`);
  });
};

const savedListing = (source: SyncSource, v: unknown, at: string): void => {
  if (v === null) return;
  const stage = isObject(v) ? v.stage : undefined;
  if (stage === 'listing') listingStage(source, v as Obj, at);
  else if (stage === 'fetching') fetchingStage(source, v, at);
  else bad(`${at}.stage`, 'must be listing or fetching');
};

/**
 * Parse the state file of 1 scope. Strict (no format version): any other shape, an unknown or missing
 * field, a wrong type, a `source` or `scope` that differs from the arguments, an empty version identity or a
 * key outside the scope prefix throws `StateCorruptError`. The run never treats such a file as empty, because
 * it would forget what to remove. The message names the field, never document text.
 */
export const parseState = (source: SyncSource, scope: string, body: string): ScopeState => {
  checkScope(scope);
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch (cause) {
    throw new StateCorruptError(`state file of ${source} scope ${scope} is not JSON`, { cause });
  }
  const o = exact(raw, 'state', STATE_FIELDS);
  if (o.source !== source) bad('state.source', `is ${JSON.stringify(o.source)}, expected ${source}`);
  if (o.scope !== scope) bad('state.scope', `is ${JSON.stringify(o.scope)}, expected ${scope}`);
  ownerMark(o.ownerMark, 'state.ownerMark');
  if (o.cursor !== null) cursor(source, o.cursor, 'state.cursor');
  keyed(o.docs, 'state.docs', docRecord);
  keyed(o.heldBack, 'state.heldBack', heldBackRecord);
  keyed(o.failures, 'state.failures', failureRecord);
  unreadable(o.unreadable, 'state.unreadable');
  list(o.refetch, 'state.refetch', relative);
  list(o.inFlight, 'state.inFlight', relative);
  savedListing(source, o.listing, 'state.listing');
  return raw as ScopeState;
};
