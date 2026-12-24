// The planner rules of the scope run (numbered 1 to 11) and the write order of 1 document.
// Pure: plain data in, plain data out, no I/O. Imports no source file. There is no
// size cap on a body. The scope run calls these functions in this order:
// `plan` on the listing, then per ref `read`, then `planReadResult` (it calls `classify` and `operationsFor`,
// or `countFailure` for an unread result), then `settleReadResult` once the corpus operations succeed
// (it calls `recordChange` or `countFailure`), and at the end `finish`.
//
// The planner rules:
// 1. A key is removed only when a finished listing proves it is gone; a paused or failed listing removes nothing.
// 2. A removed key leaves `docs`, `heldBack`, `failures` and `refetch`, and is never both a removal and a ref.
//    `Plan.removals` (the delete calls) lists only removed keys with a `docs` or `refetch` entry: no other key owns an object.
// 3. A ref is skipped when it is a tree or space entry, a deterministic `heldBack` record exists, and its `v`
//    equals the listed version identity; a compare ref is never skipped.
// 4. A `heldBack` or `failures` record is dropped when an inventory does not report its key, or after a delta on
//    an explicit removal or a successful read; records stay when the scope is unreadable. A `failures` record is
//    also dropped when an inventory does not plan its key as a ref (the source shows the stored version, or a held-back
//    version that is skipped): the failed change is gone (a revert).
// 5. Write gate: a body is written when it has no entry, its SHA differs, or its key is in `refetch`; the
//    metadata file is gated the same way, separately.
// 6. Held back, with no write: body not UTF-8; metadata file malformed; metadata file over 921 bytes.
// 7. Withdrawal: a stored document whose new version is held back keeps its object, and its stored metadata
//    file gets `deprecated: true`; the flag turns off when a readable version comes.
// 8. Unread document: the read failed after retries; a failure in a new run adds 1 to `count`, and at 3 the
//    document moves to `heldBack` with reason `unread-3-runs`.
// 9. Held-back retry: every `unread-3-runs` record from an earlier run becomes a ref once per import.
// 10. Cursor: the cursor moves to `target` only when no ref of the scope is left unread. A document held back as
//    `unread-3-runs` does not block it.
// 11. `partial` is true when `heldBack` is not empty.
import { contentSha } from './formats.js';
import { inspectMetadata } from './metadata.js';
import type { ListOutcome, ReadResult, Ref } from './scope-adapter.js';
import type { Cursor, HeldBackReason, HeldBackRecord, ScopeState, StoredObject } from './state.js';

/** The import run: `id` is the import owner string (`import#<run id>`); `at` is now (`utcIso`). */
export interface Run {
  readonly id: string;
  readonly at: string;
}

/** Failed reads in this many runs in a row hold a document back. */
const FAILED_RUNS_TO_HOLD = 3;

interface Plan {
  /** The state with rules 2 and 4 applied: removed keys and records an inventory did not report are gone. */
  readonly state: ScopeState;
  /** Keys to remove: delete the body, then the metadata file. */
  readonly removals: readonly string[];
  /** Refs to read, in listing order. */
  readonly refs: readonly Ref[];
  /** Keys due for the held-back retry (rule 9) that no ref names: read each with `adapter.retryRef(key)`. */
  readonly retries: readonly string[];
  /** The cursor to reach (`finish`), or `null` when the listing paused. */
  readonly target: Cursor | null;
}

/** The new text of 1 object, with its SHA-256. `null` in a `write` change: the gate says unchanged. */
interface ObjectWrite {
  readonly text: string;
  readonly sha: string;
}
type HoldReason = Exclude<HeldBackReason, 'unread-3-runs'>;

/** What to do with 1 document. */
type Change =
  | {
      readonly kind: 'write';
      readonly key: string;
      readonly v: string;
      readonly deprecated: boolean;
      readonly body: ObjectWrite | null;
      readonly meta: ObjectWrite | null;
    }
  /**
   * Rule 7: a held-back new version of a stored document. The stored pair stays; its metadata file gets `deprecated: true`.
   * Also a stored document held back after 3 failed reads.
   */
  | { readonly kind: 'withdraw'; readonly key: string; readonly v: string; readonly reason: HeldBackReason }
  /** Rule 6: a held-back document with nothing stored. Nothing is written. */
  | { readonly kind: 'hold'; readonly key: string; readonly v: string; readonly reason: HoldReason }
  | { readonly kind: 'remove'; readonly key: string };
/** The change of 1 read document: what `classify` returns and `recordChange` takes. */
type DocChange = Exclude<Change, { readonly kind: 'remove' }>;
/** A read result `classify` judges; an `unread` one goes to `countFailure`. */
export type ReadOutcome = Exclude<ReadResult, { readonly kind: 'unread' }>;

export type ObjectName = 'body' | 'meta';
/**
 * 1 object operation. `deprecate`: read the stored metadata file, apply `markDeprecated` and put it when
 * its SHA differs from the stored one (the stored text is not in the state file).
 */
export type Operation =
  | { readonly action: 'put'; readonly object: ObjectName; readonly text: string; readonly sha: string }
  | { readonly action: 'delete'; readonly object: ObjectName }
  | { readonly action: 'deprecate'; readonly object: 'meta' };

/** A state after 1 document's result. `heldBack`: it became held back now, so log `ASK_HIBA_INGEST_HELD_BACK`. */
interface Settled {
  readonly state: ScopeState;
  readonly heldBack: boolean;
}

/**
 * 1 read result planned for a batch: its corpus operations and how to settle it once they succeed.
 * Represents 3-failure withdrawal and held-back `refetch` leftover cleanup explicitly so the runner never
 * synthesizes changes or relies on silent deduplication.
 */
type BatchPlan =
  | {
      /** Transient read failure (count 1 or 2, already held back, or run 3 with no stored doc). */
      readonly kind: 'unread';
      readonly key: string;
      readonly v: string;
      readonly ops: readonly [];
    }
  | {
      /** Run-3 unread failure on a stored doc: deprecate stored metadata (rule 7) and hold back once as `unread-3-runs`. */
      readonly kind: 'withdraw-unread';
      readonly key: string;
      readonly v: string;
      readonly ops: readonly Operation[];
    }
  | {
      /** Held-back key with no stored doc that was in `refetch`: delete crash leftovers and clear `refetch`. */
      readonly kind: 'clean-held-refetch';
      readonly key: string;
      readonly change: Extract<DocChange, { readonly kind: 'hold' }>;
      readonly ops: readonly Operation[];
    }
  | {
      /** Normal classified change (`write`, `withdraw`, or `hold` with no `refetch` leftovers). */
      readonly kind: 'change';
      readonly key: string;
      readonly change: DocChange;
      readonly ops: readonly Operation[];
    };

/** The state after settling 1 `BatchPlan` item. `heldBackReason` is non-null only when it became held back now. */
interface BatchSettled {
  readonly state: ScopeState;
  readonly heldBackReason: HeldBackReason | null;
}

const DELETE_PAIR: readonly Operation[] = [
  { action: 'delete', object: 'body' },
  { action: 'delete', object: 'meta' },
];
const DEPRECATE_META: readonly Operation[] = [{ action: 'deprecate', object: 'meta' }];

/** Every record holds a real version identity. A result with none is a bug in the adapter. */
const checkVersion = (v: string): void => {
  if (v === '' || v === 'commit:') throw new RangeError(`not a version identity: ${JSON.stringify(v)}`);
};

/** Rule 3: only a real listed identity can equal a record's. Unknown, empty and `commit:` values never match. */
const sameVersion = (record: string, listed: string | null): boolean =>
  listed !== null && record !== '' && !record.startsWith('commit:') && record === listed;

const without = <T>(map: Readonly<Record<string, T>>, drop: (key: string) => boolean): Record<string, T> => {
  return Object.fromEntries(Object.entries(map).filter(([key]) => !drop(key)));
};

/** Remove `keys` from every per-document record (`docs`, `heldBack`, `failures` and `refetch`). */
export const removeKeys = (state: ScopeState, keys: Iterable<string>): ScopeState => {
  const gone = keys instanceof Set ? keys : new Set(keys);
  if (gone.size === 0) return state;
  const drop = (key: string): boolean => gone.has(key);
  return {
    ...state,
    docs: without(state.docs, drop),
    heldBack: without(state.heldBack, drop),
    failures: without(state.failures, drop),
    refetch: state.refetch.filter((key) => !drop(key)),
  };
};

/** Rule 9: the `unread-3-runs` keys not yet tried in this run. */
export const retryHeldBack = (state: ScopeState, run: Run): string[] => {
  return Object.entries(state.heldBack)
    .filter(([, r]) => r.reason === 'unread-3-runs' && r.run !== run.id)
    .map(([key]) => key);
};

/**
 * Plan 1 listing: rules 1 to 4 and the due retries of rule 9. A paused listing plans nothing and keeps
 * every record (rule 1). A failed listing never gets here: the adapter throws `ListingUnavailable`.
 */
export const plan = (state: ScopeState, outcome: ListOutcome, run: Run): Plan => {
  if (!('done' in outcome)) return { state, removals: [], refs: [], retries: [], target: null };
  const { kind, target, refs: listed, removals: named } = outcome.done;
  const listedKeys = new Set(listed.map((r) => r.key));
  const namedRemovals = new Set(named);
  // An inventory reports a key as a ref, or as a docs entry it did not name as removed (scope-adapter.ts).
  const unreported = (key: string): boolean =>
    kind === 'inventory' && !listedKeys.has(key) && (!(key in state.docs) || namedRemovals.has(key));
  // Rule 2: a key the listing names as a ref is never removed. A refetch key an inventory lost is a removal.
  // `removed` is the whole logical set: it clears every record of the key.
  const removed = new Set([...named, ...state.refetch.filter(unreported)].filter((key) => !listedKeys.has(key)));
  // Only a key that has a stored entry or an in-flight write can own an object: the others have nothing to delete.
  const removals = [...removed].filter((key) => key in state.docs || state.refetch.includes(key));
  const drop = (key: string): boolean => removed.has(key) || unreported(key); // rule 4
  const refs = listed.filter((r) => {
    const held = state.heldBack[r.key];
    if (kind !== 'inventory' || held === undefined) return true;
    // Rule 9: an `unread-3-runs` key is read once per import, so a call that lists again inside the same import
    // skips it. A listed version that differs from the record's real one is a new version: read it at once.
    if (held.reason === 'unread-3-runs')
      return held.run !== run.id || !(held.v.startsWith('commit:') || held.v === r.v);
    return !sameVersion(held.v, r.v);
  });
  const plannedRefKeys = new Set(refs.map((r) => r.key));
  // An inventory that does not plan a failed key lists it at its stored version, or at a held-back version it
  // skips, so the failed change is gone (a revert) and the record clears. Else a stale record blocks every later import.
  const afterRemoval = removeKeys(state, removed);
  const dropFailure = (key: string): boolean => unreported(key) || (kind === 'inventory' && !plannedRefKeys.has(key));
  return {
    state: {
      ...afterRemoval,
      heldBack: without(afterRemoval.heldBack, unreported),
      failures: without(afterRemoval.failures, dropFailure),
    },
    removals,
    refs,
    retries: retryHeldBack(state, run).filter((key) => !listedKeys.has(key) && !drop(key)),
    target,
  };
};

/**
 * Rule 8: 1 unread result, with the `v` the adapter gave. Counts once per run. In the third run the document
 * is held back (`unread-3-runs`). A failed held-back retry keeps its record, sets its `run` and is no event.
 */
export const countFailure = (state: ScopeState, key: string, v: string, run: Run): Settled => {
  checkVersion(v);
  const held = state.heldBack[key];
  if (held?.reason === 'unread-3-runs') {
    return { state: { ...state, heldBack: { ...state.heldBack, [key]: { ...held, run: run.id } } }, heldBack: false };
  }
  const old = state.failures[key];
  if (old?.run === run.id) return { state, heldBack: false };
  const count = (old?.count ?? 0) + 1;
  if (count < FAILED_RUNS_TO_HOLD) {
    return { state: { ...state, failures: { ...state.failures, [key]: { v, count, run: run.id } } }, heldBack: false };
  }
  const record: HeldBackRecord = { v, reason: 'unread-3-runs', at: run.at, run: run.id };
  return {
    state: {
      ...state,
      failures: without(state.failures, (k) => k === key),
      heldBack: { ...state.heldBack, [key]: record },
    },
    heldBack: true,
  };
};

/**
 * Rules 5, 6 and 7 for 1 read or permanent result. Held back: not UTF-8 (the reader's result), metadata
 * malformed or over the budget (`inspectMetadata`). Otherwise each object is written when it has no stored SHA,
 * a different SHA, or the key is in `refetch`.
 */
export const classify = (key: string, result: ReadOutcome, state: ScopeState): DocChange => {
  checkVersion(result.v);
  const record = state.docs[key];
  const hold = (reason: HoldReason): DocChange => ({ kind: record ? 'withdraw' : 'hold', key, v: result.v, reason });
  if (result.kind === 'permanent') return hold(result.reason);
  const { body, metadata } = result.doc;
  const inspected = inspectMetadata(metadata);
  if (!inspected.ok) return hold(inspected.reason);
  const refetch = state.refetch.includes(key);
  const gate = (text: string, stored: StoredObject | undefined): ObjectWrite | null => {
    const sha = contentSha(text);
    return refetch || stored?.sha !== sha ? { text, sha } : null;
  };
  return {
    kind: 'write',
    key,
    v: result.v,
    deprecated: inspected.deprecated,
    body: gate(body, record?.body),
    meta: gate(metadata, record?.meta),
  };
};

/** Removal body first; a deprecated new version metadata file first; otherwise body first. */
export const operationsFor = (change: Change): Operation[] => {
  switch (change.kind) {
    case 'remove':
      return [...DELETE_PAIR];
    case 'hold':
      return [];
    case 'withdraw':
      return [...DEPRECATE_META];
    case 'write': {
      const put = (object: ObjectName, w: ObjectWrite | null): Operation[] =>
        w ? [{ action: 'put', object, text: w.text, sha: w.sha }] : [];
      const [first, second] = change.deprecated ? (['meta', 'body'] as const) : (['body', 'meta'] as const);
      return [...put(first, change[first]), ...put(second, change[second])];
    }
  }
};

/** Plan 1 read result (including `unread`) into its explicit batch item and S3 operations. */
export const planReadResult = (state: ScopeState, key: string, result: ReadResult, run: Run): BatchPlan => {
  if (result.kind === 'unread') {
    const counted = countFailure(state, key, result.v, run);
    if (counted.heldBack && state.docs[key]) {
      return { kind: 'withdraw-unread', key, v: result.v, ops: [...DEPRECATE_META] };
    }
    return { kind: 'unread', key, v: result.v, ops: [] };
  }
  const change = classify(key, result, state);
  if (change.kind === 'hold' && state.refetch.includes(key)) {
    return { kind: 'clean-held-refetch', key, change, ops: [...DELETE_PAIR] };
  }
  return { kind: 'change', key, change, ops: operationsFor(change) };
};

/** Settle 1 planned batch item into state after its corpus operations succeed. */
export const settleReadResult = (
  state: ScopeState,
  item: BatchPlan,
  run: Run,
  written: { readonly body?: StoredObject; readonly meta?: StoredObject },
): BatchSettled => {
  switch (item.kind) {
    case 'unread': {
      const counted = countFailure(state, item.key, item.v, run);
      return { state: counted.state, heldBackReason: counted.heldBack ? 'unread-3-runs' : null };
    }
    case 'withdraw-unread': {
      const counted = countFailure(state, item.key, item.v, run);
      const record = counted.state.docs[item.key];
      const docs =
        record && written.meta
          ? { ...counted.state.docs, [item.key]: { ...record, meta: written.meta } }
          : counted.state.docs;
      return {
        state: { ...counted.state, docs },
        heldBackReason: counted.heldBack ? 'unread-3-runs' : null,
      };
    }
    case 'clean-held-refetch': {
      const settled = recordChange(state, item.change, run, written);
      return {
        state: { ...settled.state, refetch: settled.state.refetch.filter((k) => k !== item.key) },
        heldBackReason: settled.heldBack ? item.change.reason : null,
      };
    }
    case 'change': {
      const settled = recordChange(state, item.change, run, written);
      return {
        state: settled.state,
        heldBackReason: settled.heldBack && item.change.kind !== 'write' ? item.change.reason : null,
      };
    }
  }
};

/**
 * Record 1 settled change. `written` holds the SHA and ETag of each object the run wrote or adopted. A write
 * releases the document (no `heldBack`, no `failures`, out of `refetch`). A hold or withdrawal keeps the key
 * in `refetch` until a write: its stored bytes stay unknown.
 */
export const recordChange = (
  state: ScopeState,
  change: DocChange,
  run: Run,
  written: { readonly body?: StoredObject; readonly meta?: StoredObject },
): Settled => {
  const { key, v } = change;
  const record = state.docs[key];
  const object = (name: ObjectName): StoredObject => {
    const stored = written[name] ?? record?.[name];
    if (!stored) throw new Error(`${key}: no ${name} object written or stored`);
    return stored;
  };
  const failures = without(state.failures, (k) => k === key);
  if (change.kind === 'write') {
    return {
      state: {
        ...state,
        docs: { ...state.docs, [key]: { v, body: object('body'), meta: object('meta') } },
        heldBack: without(state.heldBack, (k) => k === key),
        failures,
        refetch: state.refetch.filter((k) => k !== key),
      },
      heldBack: false,
    };
  }
  const old = state.heldBack[key];
  const docs =
    change.kind === 'withdraw' && record ? { ...state.docs, [key]: { ...record, meta: object('meta') } } : state.docs;
  return {
    state: {
      ...state,
      docs,
      failures,
      heldBack: { ...state.heldBack, [key]: { v, reason: change.reason, at: run.at, run: run.id } },
    },
    heldBack: !(old && old.reason === change.reason && old.v === v),
  };
};

/**
 * Rules 10 and 11 at the end of a listing. `unread`: the keys whose read failed in this call. The cursor
 * moves to `target` only when each of them is held back as `unread-3-runs`. The saved listing goes either way.
 */
export const finish = (
  state: ScopeState,
  target: Cursor,
  unread: readonly string[],
): { state: ScopeState; complete: boolean; partial: boolean } => {
  const complete = unread.every((key) => state.heldBack[key]?.reason === 'unread-3-runs');
  return {
    state: { ...state, cursor: complete ? target : state.cursor, listing: null },
    complete,
    partial: Object.keys(state.heldBack).length > 0,
  };
};
