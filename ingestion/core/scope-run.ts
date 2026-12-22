// The scope run: 1 whole call of 1 scope. `scope-file.ts` opens the state file, takes the owner mark and
// plans the work; this file applies the removals and writes the documents in batches, then ends the listing.
// Core code: no AWS SDK, no env. S3 is reached only through `StateStorePort` and `CorpusPort`.
import { BATCH_SIZE, HELD_BACK_LOG_TERM, SCOPE_DONE_LOG_TERM } from '../../contracts/runtime-constants.js';
import { CorpusWriteRefused, PreconditionRefused } from './errors.js';
import { contentSha, singlePutEtag } from './formats.js';
import { markDeprecated } from './metadata.js';
import {
  classify,
  countFailure,
  finish,
  operationsFor,
  recordChange,
  type DocChange,
  type ObjectName,
  type Operation,
  type Run,
} from './plan.js';
import { MAX_REQUESTED_WAIT_SECONDS, WaitRequired } from './retry.js';
import type { ReadResult, Ref } from './scope-adapter.js';
import {
  documentKey,
  metadataKey,
  type DocRecord,
  type FetchingStage,
  type ScopeState,
  type StoredObject,
} from './state.js';
import {
  noCounts,
  releaseOwnerMark,
  saveState,
  startScope,
  type DocCounts,
  type ScopeFile,
  type ScopeRequest,
  type ScopeRunDeps,
  type ScopeRunResult,
} from './scope-file.js';

/** The corpus bucket as the scope run sees it (`ingestion/aws/corpus-store.ts`). A refused condition throws `PreconditionRefused`. */
export interface CorpusPort {
  /** The object's bytes, or `null` when the key is not there. */
  get(key: string): Promise<Uint8Array | null>;
  /** The object's ETag, or `null` when the key is not there. */
  head(key: string): Promise<string | null>;
  put(key: string, bytes: Uint8Array, condition: { ifNoneMatch: true } | { ifMatch: string }): Promise<string>;
  delete(key: string, condition: { ifMatch: string }): Promise<void>;
}

/** What a whole call needs: the ports of `scope-file.ts` plus the corpus. */
export interface RunScopeDeps extends ScopeRunDeps {
  readonly corpus: CorpusPort;
}

// The 1 error line of a read that the source asked to wait for longer than `MAX_REQUESTED_WAIT_SECONDS`. It has no alarm.
const WAIT_TOO_LONG_LOG = 'RAG_INGEST_WAIT_TOO_LONG';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
type Written = { body?: StoredObject; meta?: StoredObject };

/** The object key of 1 object of a document. */
const objectKey = (deps: RunScopeDeps, scope: string, key: string, object: ObjectName): string => {
  const body = documentKey(deps.source, scope, key);
  return object === 'body' ? body : metadataKey(body);
};

/**
 * Conditional put. `expected`: the ETag the object should have now, `null` for none. `recheck` (a `refetch` key): the
 * stored bytes are unknown, so `HEAD` gives the condition, and an object that already holds the bytes is adopted.
 * A refusal is adopted when a `HEAD` shows the bytes; otherwise it is `CorpusWriteRefused`.
 */
const putObject = async (
  corpus: CorpusPort,
  key: string,
  text: string,
  expected: string | null,
  recheck: boolean,
): Promise<StoredObject> => {
  const bytes = encoder.encode(text);
  const want = singlePutEtag(bytes);
  const sha = contentSha(text);
  let current = expected;
  if (recheck) {
    current = await corpus.head(key);
    if (current === want) return { sha, etag: want };
  }
  try {
    return { sha, etag: await corpus.put(key, bytes, current === null ? { ifNoneMatch: true } : { ifMatch: current }) };
  } catch (error) {
    if (!(error instanceof PreconditionRefused)) throw error;
    if ((await corpus.head(key)) === want) return { sha, etag: want };
    throw new CorpusWriteRefused(key, { cause: error });
  }
};

/** Conditional delete: `If-Match` on the expected ETag, or on a `HEAD` when it is unknown. An object already gone is adopted. */
const deleteObject = async (
  corpus: CorpusPort,
  key: string,
  expected: string | null,
  recheck: boolean,
): Promise<void> => {
  const current = recheck || expected === null ? await corpus.head(key) : expected;
  if (current === null) return;
  try {
    await corpus.delete(key, { ifMatch: current });
  } catch (error) {
    if (!(error instanceof PreconditionRefused)) throw error;
    if ((await corpus.head(key)) === null) return;
    throw new CorpusWriteRefused(key, { cause: error });
  }
};

/** Rule 7: put the stored metadata file with `deprecated: true`. A missing file stays missing; an unchanged one is not written. */
const deprecate = async (
  corpus: CorpusPort,
  key: string,
  stored: StoredObject | undefined,
  recheck: boolean,
): Promise<StoredObject | undefined> => {
  const bytes = await corpus.get(key);
  if (bytes === null) return undefined;
  const text = decoder.decode(bytes);
  const marked = markDeprecated(text);
  if (marked === text) return { sha: contentSha(text), etag: singlePutEtag(bytes) };
  return putObject(corpus, key, marked, recheck || !stored ? singlePutEtag(bytes) : stored.etag, false);
};

/** Do the operations of 1 document in order. `record` is its entry in the state file as written. */
const apply = async (
  deps: RunScopeDeps,
  scope: string,
  key: string,
  ops: readonly Operation[],
  record: DocRecord | undefined,
  recheck: boolean,
): Promise<Written> => {
  const written: Written = {};
  for (const op of ops) {
    const at = objectKey(deps, scope, key, op.object);
    const expected = record?.[op.object].etag ?? null;
    if (op.action === 'put') written[op.object] = await putObject(deps.corpus, at, op.text, expected, recheck);
    else if (op.action === 'delete') await deleteObject(deps.corpus, at, expected, recheck);
    else written.meta = await deprecate(deps.corpus, at, record?.meta, recheck);
  }
  return written;
};

const heldBackLine = (deps: RunScopeDeps, file: ScopeFile, key: string, reason: string): void => {
  file.counts.heldBack += 1;
  const scope = file.scope;
  deps.log.error(
    `${HELD_BACK_LOG_TERM} ${JSON.stringify({ source: deps.source, projectOrSpace: scope, path: key, reason })}`,
  );
};

/**
 * Remove a batch of keys: the keys in flight, then body and metadata file of each, then the state
 * without them. Until all removals are done the state keeps the stored entries of the rest, so a stopped call
 * lists again and finds them (no saved fetching stage yet).
 */
const removeBatch = async (deps: RunScopeDeps, file: ScopeFile, keys: readonly string[]): Promise<void> => {
  const before = file.state;
  await saveState(deps, file, { ...before, inFlight: keys });
  file.counts.removed += keys.length;
  for (const key of keys) {
    await apply(
      deps,
      file.scope,
      key,
      operationsFor({ kind: 'remove', key }),
      before.docs[key],
      before.refetch.includes(key),
    );
  }
  const gone = (key: string): boolean => keys.includes(key);
  const keep = <T>(map: Readonly<Record<string, T>>): Record<string, T> =>
    Object.fromEntries(Object.entries(map).filter(([key]) => !gone(key)));
  await saveState(deps, file, {
    ...before,
    docs: keep(before.docs),
    heldBack: keep(before.heldBack),
    failures: keep(before.failures),
    refetch: before.refetch.filter((key) => !gone(key)),
    inFlight: [],
  });
};

/**
 * Settle 1 batch of read results: classify, the in-flight write (when any object
 * changes), the operations in write order, then the state with the results and the refs popped.
 */
const writeBatch = async (
  deps: RunScopeDeps,
  file: ScopeFile,
  state: ScopeState,
  results: readonly (readonly [Ref, ReadResult])[],
  run: Run,
): Promise<ScopeState> => {
  let next = state;
  const changes: { change: DocChange; ops: Operation[]; leftovers: boolean }[] = [];
  for (const [ref, result] of results) {
    if (result.kind === 'unread') {
      const settled = countFailure(next, ref.key, result.v, run);
      next = settled.state;
      file.counts.unread += 1;
      if (settled.heldBack) heldBackLine(deps, file, ref.key, 'unread-3-runs');
      // Held back now: a stored old version stops being cited (rule 7, a metadata-only write).
      if (settled.heldBack && next.docs[ref.key]) {
        const change: DocChange = { kind: 'withdraw', key: ref.key, v: result.v, reason: 'unread-3-runs' };
        changes.push({ change, ops: operationsFor(change), leftovers: false });
      }
      continue;
    }
    const change = classify(ref.key, result, next);
    // A refetch key now held back with nothing stored may hold what a crash left. Remove it.
    const leftovers = change.kind === 'hold' && next.refetch.includes(ref.key);
    changes.push({ change, ops: operationsFor(leftovers ? { kind: 'remove', key: ref.key } : change), leftovers });
  }
  const inFlight = changes.filter((c) => c.ops.length > 0).map((c) => c.change.key);
  if (inFlight.length > 0) await saveState(deps, file, { ...state, inFlight }); // after assertOwner
  for (const { change, ops, leftovers } of changes) {
    const { key } = change;
    const written = await apply(deps, file.scope, key, ops, state.docs[key], state.refetch.includes(key));
    const settled = recordChange(next, change, run, written);
    next = leftovers ? { ...settled.state, refetch: settled.state.refetch.filter((k) => k !== key) } : settled.state;
    if (change.kind === 'write' && ops.length > 0) file.counts.written += 1;
    if (settled.heldBack && change.kind !== 'write') heldBackLine(deps, file, key, change.reason);
  }
  const listing = state.listing as FetchingStage;
  next = { ...next, inFlight: [], listing: { ...listing, pending: listing.pending.slice(results.length) } };
  await saveState(deps, file, next);
  return next;
};

/** Log the 1 `RAG_INGEST_SCOPE_DONE` line of the call (with `stateBytes`) and return the result. */
const done = (
  deps: RunScopeDeps,
  scope: string,
  result: ScopeRunResult,
  stateBytes: number,
  counts: DocCounts = noCounts(),
): ScopeRunResult => {
  deps.log.info(
    `${SCOPE_DONE_LOG_TERM} ${JSON.stringify({ source: deps.source, projectOrSpace: scope, ...result, ...counts, ...deps.stats?.(), stateBytes })}`,
  );
  return result;
};

/**
 * 1 whole call: `startScope`, then the removals in batches of 25, then the refs in batches of 25,
 * then the end. The time is checked before each read and between removal batches;
 * a batch that has read its documents always finishes its writes. Throws `CorpusWriteRefused`, `ScopeOwned`
 * and `LockLost` with the owner mark and the in-flight keys left in the state file.
 */
export const runScope = async (deps: RunScopeDeps, request: ScopeRequest): Promise<ScopeRunResult> => {
  const started = await startScope(deps, request);
  if ('result' in started) return done(deps, request.scope, started.result, started.stateBytes);
  const { work, file, run } = started;
  const stop = async (result: ScopeRunResult, state: ScopeState): Promise<ScopeRunResult> =>
    done(deps, file.scope, result, await releaseOwnerMark(deps, file, state), file.counts);

  for (let i = 0; i < work.removals.length; i += BATCH_SIZE) {
    if (i > 0 && deps.shouldStop()) return stop({ status: 'more' }, file.state);
    await removeBatch(deps, file, work.removals.slice(i, i + BATCH_SIZE));
  }
  // The planned state and the fetching stage are written with the first ref batch, or by the last write.
  // `plan` already took the removals out of `refetch`.
  let state: ScopeState = {
    ...started.planned,
    listing: { stage: 'fetching', kind: work.kind, target: work.target, pending: work.pending },
  };
  for (;;) {
    const pending = (state.listing as FetchingStage).pending;
    if (pending.length === 0) break;
    const results: (readonly [Ref, ReadResult])[] = [];
    let paused: ScopeRunResult | null = null;
    let tooLong: number | null = null;
    for (const ref of pending.slice(0, BATCH_SIZE)) {
      if (deps.shouldStop()) {
        paused = { status: 'more' };
        break;
      }
      try {
        results.push([ref, await deps.adapter.read(ref, work.target)]);
      } catch (error) {
        if (!(error instanceof WaitRequired)) throw error;
        if (error.seconds > MAX_REQUESTED_WAIT_SECONDS) tooLong = error.seconds;
        else paused = { status: 'retry', retryAfterSeconds: error.seconds };
        break;
      }
    }
    if (results.length > 0) state = await writeBatch(deps, file, state, results, run);
    if (paused) return stop(paused, state);
    if (tooLong !== null) {
      // The source is busy, the document is not broken: no failure is counted, and the fetching stage stays for the next import.
      deps.log.error(
        `${WAIT_TOO_LONG_LOG} ${JSON.stringify({ source: deps.source, projectOrSpace: file.scope, retryAfterSeconds: tooLong, limitSeconds: MAX_REQUESTED_WAIT_SECONDS })}`,
      );
      return stop({ status: 'failed', error: 'DocumentReadFailed' }, state);
    }
  }
  // Rule 10: a key in `failures` was read and failed, and has not been read since: its change is not stored.
  const finished = finish(state, work.target, Object.keys(state.failures));
  const result: ScopeRunResult = finished.complete
    ? { status: 'complete', partial: finished.partial }
    : { status: 'failed', error: 'DocumentReadFailed' };
  return stop(result, finished.state);
};
