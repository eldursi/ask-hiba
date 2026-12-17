// The scope run, part A: who may write a scope, and how its
// state file is read and written. Part B does the batches, the corpus writes and the end of a
// listing with work. Core code: no AWS SDK, no env. S3 is reached only through `StateStorePort`.
//
// - The call checks the source lock (`assertOwner`) at its start and before every state write.
// - The state file's ETag chain fences the scope: every write is `If-Match` on the ETag of the previous
//   write, `If-None-Match: *` for the first. A write that fails in any way (refused, or its answer lost)
//   ends the call with `ScopeOwned`: this call no longer knows the ETag, so it may write nothing more.
// - The lease is taken only when the call has in-flight keys or work to fetch or remove. An unchanged
//   scope costs 1 state read and 0 writes; a call with nothing to fetch that changes only the state
//   writes it once, with no lease. Every normal exit clears the lease in its last state write.
import {
  BATCH_SIZE, HELD_BACK_LOG_TERM, SCOPE_DONE_LOG_TERM, PROJECT_STALE_LOG_TERM, type SyncSource,
} from '../../contracts/runtime-constants.js';
import { CorpusWriteRefused, ListingUnavailable, PreconditionRefused, ScopeOwned } from './errors.js';
import { contentSha, singlePutEtag, stableJson, utcIso } from './formats.js';
import { markDeprecated } from './metadata.js';
import {
  classify, countFailure, finish, operationsFor, plan, recordChange,
  type DocChange, type ObjectName, type Operation, type Run,
} from './plan.js';
import { WaitRequired } from './retry.js';
import type { ListOutcome, ReadResult, Ref, ScopeAdapter } from './scope-adapter.js';
import {
  documentKey, emptyState, metadataKey, parseState, serializeState,
  type Cursor, type DocRecord, type FetchingStage, type Lease, type ListingKind, type ScopeState,
  type StoredObject,
} from './state.js';

// The log terms live in contracts/runtime-constants.ts; each such line starts with its term. Only
// `RAG_INGEST_HELD_BACK` and `RAG_INGEST_PROJECT_STALE` have a metric filter; `RAG_INGEST_SCOPE_DONE` and
// `RAG_INGEST_RECOVERED` are for the log only.
/** A call that moved in-flight keys to `refetch`. No alarm. */
export const RECOVERED_LOG_TERM = 'RAG_INGEST_RECOVERED';

/** A lease ends this long after the Lambda's own deadline, so no call outlives its lease. */
export const LEASE_MARGIN_MS = 60_000;

export interface Logger {
  info(line: string): void;
  error(line: string): void;
}

export const consoleLogger: Logger = {
  info: (line) => console.info(line),
  error: (line) => console.error(line),
};

/** The state file as read: its text and ETag, or `{body: null}` when the scope has none. */
export type StoredState = { readonly body: string; readonly etag: string } | { readonly body: null };

/** The conditional store of the state files (`ingestion/aws/state-store.ts`). */
export interface StateStorePort {
  read(source: SyncSource, scope: string): Promise<StoredState>;
  /** `If-Match: etag`, or `If-None-Match: *` when `etag` is `null`. Returns the new ETag; throws when refused. */
  write(source: SyncSource, scope: string, body: string, etag: string | null): Promise<string>;
}

/** What 1 call needs. A source fills it with its adapter; nothing here names GitLab or Confluence. */
export interface ScopeRunDeps {
  readonly source: SyncSource;
  /** The Lambda request id: the lease's `invocation`. */
  readonly invocation: string;
  readonly states: StateStorePort;
  readonly adapter: ScopeAdapter;
  /** Throws `LockLost` when the source lock changed hands, expired or drains. */
  readonly assertOwner: () => Promise<void>;
  readonly clock: () => Date;
  /** The Lambda's `getRemainingTimeInMillis()`. */
  readonly remainingMs: () => number;
  /** The time margin: the adapter asks it before each source request. */
  readonly shouldStop: () => boolean;
  /** `snapshotCapturedAt` of the source's last complete sync, `null` before the first. Read only on a failed listing. */
  readonly lastGoodSync: () => Promise<string | null>;
  readonly log: Logger;
  /** The source client's request counters, read once when the `RAG_INGEST_SCOPE_DONE` line is written. */
  readonly stats?: () => CallStats;
}

/** The request counters of the call's retry policy, for the log line only. */
export interface CallStats {
  readonly calls: number;
  readonly http429: number;
  readonly rateRemaining: string | null;
}

/** What `openScope` and `takeLease` need: the cleanup reuses them with `invocation` `cleanup:<import owner>`. */
export type LeaseDeps = Pick<ScopeRunDeps, 'source' | 'invocation' | 'states' | 'assertOwner' | 'clock' | 'remainingMs' | 'log'>;

/** The open state file of 1 scope: the state as last read or written, and its ETag (`null`: no file yet). */
export interface ScopeFile {
  readonly scope: string;
  state: ScopeState;
  etag: string | null;
  /** The size of the file as last read or written: `stateBytes` of the log line. */
  bytes: number;
  /** This call holds the lease: it wrote it. */
  leased: boolean;
  /** What this call did, for the `written`, `removed`, `unread` and `heldBack` of the log line. */
  readonly counts: DocCounts;
}

/** The documents of 1 call by outcome. A held-back count is the number of `RAG_INGEST_HELD_BACK` lines. */
interface DocCounts { written: number; removed: number; unread: number; heldBack: number }
const noCounts = (): DocCounts => ({ written: 0, removed: 0, unread: 0, heldBack: 0 });

/** The call's answer to ImportSource (`contracts/sync-protocol.contract.json`). */
export type ScopeRunResult =
  | { readonly status: 'more' }
  | { readonly status: 'retry'; readonly retryAfterSeconds: number }
  | { readonly status: 'failed'; readonly error: 'ListingUnavailable' | 'DocumentReadFailed' }
  | { readonly status: 'complete'; readonly partial: boolean };

/** A planned listing with work left: the removals to apply and the refs to fetch, toward `target`. */
interface Work {
  readonly kind: ListingKind;
  readonly target: Cursor;
  readonly removals: readonly string[];
  readonly pending: readonly Ref[];
}

/**
 * What `startScope` returns: the call's result, or work for part B under the lease this call
 * holds. `planned` is the state with the plan applied (removed keys gone, `unreadable` cleared). It is not
 * written yet: `file.state` is what the state file holds. Write `planned` only with or after the in-flight
 * write of the removals, or a crash forgets what to remove.
 */
export type Started =
  | { readonly result: ScopeRunResult; readonly stateBytes: number }
  | { readonly work: Work; readonly planned: ScopeState; readonly file: ScopeFile; readonly run: Run };

/** The call event: the scope and the import owner string (`import#<run id>`, the run id). */
interface ScopeRequest {
  readonly scope: string;
  readonly owner: string;
}

const byteLength = (text: string): number => new TextEncoder().encode(text).length;

/** `expiresAt`: now plus the remaining time (the Lambda deadline) plus the margin, rounded up to a second. */
function leaseEnd(deps: LeaseDeps): string {
  const end = deps.clock().getTime() + deps.remainingMs() + LEASE_MARGIN_MS;
  return utcIso(new Date(Math.ceil(end / 1000) * 1000));
}

/** A lease that blocks this call: another invocation's, not past its `expiresAt`. */
const foreignLive = (lease: Lease | null, deps: LeaseDeps): boolean =>
  lease !== null && lease.invocation !== deps.invocation && Date.parse(lease.expiresAt) >= deps.clock().getTime();

/**
 * Read the state file with its ETag. A missing file is an empty state; a bad file throws `StateCorruptError`;
 * a live lease of another invocation throws `ScopeOwned`. A lease past its `expiresAt` is taken over by the
 * next write.
 */
export async function openScope(deps: LeaseDeps, scope: string): Promise<ScopeFile> {
  const stored = await deps.states.read(deps.source, scope);
  if (stored.body === null) return { scope, state: emptyState(deps.source, scope), etag: null, bytes: 0, leased: false, counts: noCounts() };
  const state = parseState(deps.source, scope, stored.body);
  if (foreignLive(state.lease, deps)) {
    throw new ScopeOwned(deps.source, scope, `leased by ${state.lease!.invocation} until ${state.lease!.expiresAt}`);
  }
  return { scope, state, etag: stored.etag, bytes: byteLength(stored.body), leased: false, counts: noCounts() };
}

/** The 1 state write: the owner check, then a write conditional on the previous ETag. */
async function write(deps: LeaseDeps, file: ScopeFile, next: ScopeState): Promise<number> {
  await deps.assertOwner();
  const body = serializeState(next);
  try {
    file.etag = await deps.states.write(deps.source, file.scope, body, file.etag);
  } catch (cause) {
    // Refused (412, 409, 404) or the answer was lost: either way the stored ETag is no longer ours.
    throw new ScopeOwned(deps.source, file.scope, 'state write refused or its answer lost; writing nothing more', { cause });
  }
  file.state = next;
  file.bytes = byteLength(body);
  return file.bytes;
}

/**
 * Take the lease: the first state write of the call. It also moves the in-flight keys of a stopped
 * call into `refetch` and logs `RAG_INGEST_RECOVERED`. Returns `stateBytes`.
 */
export async function takeLease(deps: LeaseDeps, file: ScopeFile): Promise<number> {
  const { inFlight, refetch } = file.state;
  const next: ScopeState = {
    ...file.state,
    lease: { invocation: deps.invocation, expiresAt: leaseEnd(deps) },
    refetch: [...refetch, ...inFlight.filter((key) => !refetch.includes(key))],
    inFlight: [],
  };
  const bytes = await write(deps, file, next);
  file.leased = true;
  if (inFlight.length > 0) {
    deps.log.info(`${RECOVERED_LOG_TERM} ${JSON.stringify({ source: deps.source, projectOrSpace: file.scope, refetch: inFlight })}`);
  }
  return bytes;
}

function checkLeased(deps: ScopeRunDeps, file: ScopeFile): void {
  if (!file.leased) throw new Error(`${deps.source} scope ${file.scope}: no lease taken; the lease comes before the first state write`);
}

/** Write the state under the lease this call holds. Returns `stateBytes`. */
async function saveState(deps: ScopeRunDeps, file: ScopeFile, state: ScopeState): Promise<number> {
  checkLeased(deps, file);
  return write(deps, file, { ...state, lease: file.state.lease });
}

/** The last state write of a normal exit: the state with the lease cleared. Returns `stateBytes`. */
async function releaseLease(deps: ScopeRunDeps, file: ScopeFile, state: ScopeState = file.state): Promise<number> {
  checkLeased(deps, file);
  const bytes = await write(deps, file, { ...state, lease: null });
  file.leased = false;
  return bytes;
}

/**
 * End the call with `result`, writing `state` with the lease cleared. A call that holds no lease has no in-flight
 * keys, so it writes once: the ETag condition still refuses the write when another call wrote first.
 */
async function exit(deps: ScopeRunDeps, file: ScopeFile, state: ScopeState, result: ScopeRunResult): Promise<Started> {
  const stateBytes = file.leased ? await releaseLease(deps, file, state) : await write(deps, file, { ...state, lease: null });
  return { result, stateBytes };
}

/** The listing failed after retries: keep everything, record `unreadable`, alarm ops. */
async function unreadable(deps: ScopeRunDeps, file: ScopeFile, error: ListingUnavailable): Promise<Started> {
  const now = utcIso(deps.clock());
  const old = file.state.unreadable;
  const lastGoodSync = old ? old.lastGoodSync : await deps.lastGoodSync();
  deps.log.error(`${PROJECT_STALE_LOG_TERM} ${JSON.stringify({ source: deps.source, projectOrSpace: file.scope, reason: error.reason, lastGoodSync })}`);
  const state: ScopeState = { ...file.state, unreadable: { reason: error.reason, since: old ? old.since : now, lastGoodSync } };
  return exit(deps, file, state, { status: 'failed', error: 'ListingUnavailable' });
}

/**
 * The first part of 1 call: owner check, state read, listing, plan. Returns the call's result when the listing
 * paused, waits, failed, or left nothing to fetch or remove; otherwise the work for part B, under the lease.
 * A call with in-flight keys takes the lease first, so the listing sees them in `refetch`; every other call
 * lists first and takes the lease only when it must write (for both sources).
 */
async function startScope(deps: ScopeRunDeps, request: ScopeRequest): Promise<Started> {
  await deps.assertOwner();
  const file = await openScope(deps, request.scope);
  const run: Run = { id: request.owner, at: utcIso(deps.clock()) };
  if (file.state.inFlight.length > 0) await takeLease(deps, file);

  const saved = file.state.listing;
  if (saved?.stage === 'fetching') {
    if (!file.leased) await takeLease(deps, file);
    return { work: { kind: saved.kind, target: saved.target, removals: [], pending: saved.pending }, planned: file.state, file, run };
  }

  let outcome: ListOutcome;
  try {
    outcome = await deps.adapter.list(file.state, request.scope, saved, deps.shouldStop);
  } catch (error) {
    if (error instanceof ListingUnavailable) return unreadable(deps, file, error);
    throw error;
  }
  if ('paused' in outcome) return exit(deps, file, { ...file.state, listing: outcome.paused }, { status: 'more' });
  if ('wait' in outcome) {
    return exit(deps, file, { ...file.state, listing: outcome.saved }, { status: 'retry', retryAfterSeconds: outcome.wait });
  }

  const planned = plan(file.state, outcome, run);
  const target = outcome.done.target;
  const pending = [...planned.refs, ...planned.retries.map((key) => deps.adapter.retryRef(key))];
  const state: ScopeState = { ...planned.state, unreadable: null };
  if (planned.removals.length > 0 || pending.length > 0) {
    if (!file.leased) await takeLease(deps, file);
    return { work: { kind: outcome.done.kind, target, removals: planned.removals, pending }, planned: state, file, run };
  }
  const finished = finish(state, target, []);
  if (!file.leased && stableJson(finished.state) === stableJson(file.state)) {
    return { result: { status: 'complete', partial: finished.partial }, stateBytes: file.bytes };
  }
  return exit(deps, file, finished.state, { status: 'complete', partial: finished.partial });
}

// ---- part B: batches, write order, recovery ----

/** The corpus bucket as the scope run sees it (`ingestion/aws/corpus-store.ts`). A refused condition throws `PreconditionRefused`. */
export interface CorpusPort {
  /** The object's bytes, or `null` when the key is not there. */
  get(key: string): Promise<Uint8Array | null>;
  /** The object's ETag, or `null` when the key is not there. */
  head(key: string): Promise<string | null>;
  put(key: string, bytes: Uint8Array, condition: { ifNoneMatch: true } | { ifMatch: string }): Promise<string>;
  delete(key: string, condition: { ifMatch: string }): Promise<void>;
}

/** What a whole call needs: part A's ports plus the corpus. */
export interface RunScopeDeps extends ScopeRunDeps {
  readonly corpus: CorpusPort;
}


const encoder = new TextEncoder();
const decoder = new TextDecoder();
type Written = { body?: StoredObject; meta?: StoredObject };

/** The object key of 1 object of a document. */
function objectKey(deps: RunScopeDeps, scope: string, key: string, object: ObjectName): string {
  const body = documentKey(deps.source, scope, key);
  return object === 'body' ? body : metadataKey(body);
}

/**
 * Conditional put. `expected`: the ETag the object should have now, `null` for none. `recheck` (a `refetch` key): the
 * stored bytes are unknown, so `HEAD` gives the condition, and an object that already holds the bytes is adopted.
 * A refusal is adopted when a `HEAD` shows the bytes; otherwise it is `CorpusWriteRefused`.
 */
async function putObject(corpus: CorpusPort, key: string, text: string, expected: string | null, recheck: boolean): Promise<StoredObject> {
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
}

/** Conditional delete: `If-Match` on the expected ETag, or on a `HEAD` when it is unknown. An object already gone is adopted. */
async function deleteObject(corpus: CorpusPort, key: string, expected: string | null, recheck: boolean): Promise<void> {
  const current = recheck || expected === null ? await corpus.head(key) : expected;
  if (current === null) return;
  try {
    await corpus.delete(key, { ifMatch: current });
  } catch (error) {
    if (!(error instanceof PreconditionRefused)) throw error;
    if ((await corpus.head(key)) === null) return;
    throw new CorpusWriteRefused(key, { cause: error });
  }
}

/** Rule 7: put the stored metadata file with `deprecated: true`. A missing file stays missing; an unchanged one is not written. */
async function deprecate(corpus: CorpusPort, key: string, stored: StoredObject | undefined, recheck: boolean): Promise<StoredObject | undefined> {
  const bytes = await corpus.get(key);
  if (bytes === null) return undefined;
  const text = decoder.decode(bytes);
  const marked = markDeprecated(text);
  if (marked === text) return { sha: contentSha(text), etag: singlePutEtag(bytes) };
  return putObject(corpus, key, marked, recheck || !stored ? singlePutEtag(bytes) : stored.etag, false);
}

/** Do the operations of 1 document in order. `record` is its entry in the state file as written. */
async function apply(deps: RunScopeDeps, scope: string, key: string, ops: readonly Operation[], record: DocRecord | undefined, recheck: boolean): Promise<Written> {
  const written: Written = {};
  for (const op of ops) {
    const at = objectKey(deps, scope, key, op.object);
    const expected = record?.[op.object].etag ?? null;
    if (op.action === 'put') written[op.object] = await putObject(deps.corpus, at, op.text, expected, recheck);
    else if (op.action === 'delete') await deleteObject(deps.corpus, at, expected, recheck);
    else written.meta = await deprecate(deps.corpus, at, record?.meta, recheck);
  }
  return written;
}

function heldBackLine(deps: RunScopeDeps, file: ScopeFile, key: string, reason: string): void {
  file.counts.heldBack += 1;
  const scope = file.scope;
  deps.log.error(`${HELD_BACK_LOG_TERM} ${JSON.stringify({ source: deps.source, projectOrSpace: scope, path: key, reason })}`);
}

/**
 * Remove a batch of keys: the keys in flight, then body and metadata file of each, then the state
 * without them. Until all removals are done the state keeps the stored entries of the rest, so a stopped call
 * lists again and finds them (no saved fetching stage yet).
 */
async function removeBatch(deps: RunScopeDeps, file: ScopeFile, keys: readonly string[]): Promise<void> {
  const before = file.state;
  await saveState(deps, file, { ...before, inFlight: keys });
  file.counts.removed += keys.length;
  for (const key of keys) {
    await apply(deps, file.scope, key, operationsFor({ kind: 'remove', key }), before.docs[key], before.refetch.includes(key));
  }
  const gone = (key: string): boolean => keys.includes(key);
  const keep = <T>(map: Readonly<Record<string, T>>): Record<string, T> => Object.fromEntries(Object.entries(map).filter(([key]) => !gone(key)));
  await saveState(deps, file, {
    ...before, docs: keep(before.docs), heldBack: keep(before.heldBack), failures: keep(before.failures),
    refetch: before.refetch.filter((key) => !gone(key)), inFlight: [],
  });
}

/**
 * Settle 1 batch of read results: classify, the in-flight write (when any object
 * changes), the operations in write order, then the state with the results and the refs popped.
 */
async function writeBatch(
  deps: RunScopeDeps, file: ScopeFile, state: ScopeState, results: readonly (readonly [Ref, ReadResult])[], run: Run,
): Promise<ScopeState> {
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
}

/** Log the 1 `RAG_INGEST_SCOPE_DONE` line of the call (with `stateBytes`) and return the result. */
function done(deps: RunScopeDeps, scope: string, result: ScopeRunResult, stateBytes: number, counts: DocCounts = noCounts()): ScopeRunResult {
  deps.log.info(`${SCOPE_DONE_LOG_TERM} ${JSON.stringify({ source: deps.source, projectOrSpace: scope, ...result, ...counts, ...deps.stats?.(), stateBytes })}`);
  return result;
}

/**
 * 1 whole call: part A, then the removals in batches of 25, then the refs in batches of 25,
 * then the end. The time is checked before each read and between removal batches;
 * a batch that has read its documents always finishes its writes. Throws `CorpusWriteRefused`, `ScopeOwned`
 * and `LockLost` with the lease and the in-flight keys left in the state file.
 */
export async function runScope(deps: RunScopeDeps, request: ScopeRequest): Promise<ScopeRunResult> {
  const started = await startScope(deps, request);
  if ('result' in started) return done(deps, request.scope, started.result, started.stateBytes);
  const { work, file, run } = started;
  const stop = async (result: ScopeRunResult, state: ScopeState): Promise<ScopeRunResult> =>
    done(deps, file.scope, result, await releaseLease(deps, file, state), file.counts);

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
    for (const ref of pending.slice(0, BATCH_SIZE)) {
      if (deps.shouldStop()) { paused = { status: 'more' }; break; }
      try {
        results.push([ref, await deps.adapter.read(ref, work.target)]);
      } catch (error) {
        if (!(error instanceof WaitRequired)) throw error;
        paused = { status: 'retry', retryAfterSeconds: error.seconds };
        break;
      }
    }
    if (results.length > 0) state = await writeBatch(deps, file, state, results, run);
    if (paused) return stop(paused, state);
  }
  // Rule 10: a key in `failures` was read and failed, and has not been read since: its change is not stored.
  const finished = finish(state, work.target, Object.keys(state.failures));
  const result: ScopeRunResult = finished.complete
    ? { status: 'complete', partial: finished.partial }
    : { status: 'failed', error: 'DocumentReadFailed' };
  return stop(result, finished.state);
}
