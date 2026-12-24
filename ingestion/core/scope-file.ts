// The open state file of 1 scope: who may write the scope, how its state file is read and written,
// and the start of a call (read, decide, list, plan). `scope-run.ts` does the batches, the corpus writes
// and the end of a listing with work. Core code: no AWS SDK, no env. S3 is reached only through `StateStorePort`.
//
// - The call checks the source lock (`assertOwner`) at its start and before every state write.
// - The state file's ETag chain fences the scope: every write is `If-Match` on the ETag of the previous
//   write, `If-None-Match: *` for the first. A write that fails in any way (refused, or its answer lost)
//   ends the call with `ScopeOwned`: this call no longer knows the ETag, so it may write nothing more. The
//   exception is an error that proves S3 did not apply the write (`refusedBeforeApply`: `AccessDenied`,
//   `NoSuchBucket`): it leaves the call under its own name, and the call still writes nothing more.
// - The owner mark is taken only when the call has in-flight keys or work to fetch or remove. An unchanged
//   scope costs 1 state read and 0 writes; a call with nothing to fetch that changes only the state
//   writes it once, with no owner mark. Every normal exit clears the owner mark in its last state write.
import { PROJECT_STALE_LOG_TERM, type SyncSource } from '../../contracts/runtime-constants.js';
import { ListingUnavailable, ScopeOwned, refusedBeforeApply } from './errors.js';
import { stableJson, utcIso } from './formats.js';
import { finish, plan, type Run } from './plan.js';
import { MAX_REQUESTED_WAIT_SECONDS } from './retry.js';
import type { ListOutcome, Ref, ScopeAdapter } from './scope-adapter.js';
import {
  emptyState,
  parseState,
  serializeState,
  type Cursor,
  type OwnerMark,
  type ListingKind,
  type ScopeState,
} from './state.js';

// The log terms live in contracts/runtime-constants.ts; each such line starts with its term. Only
// `ASK_HIBA_INGEST_HELD_BACK` and `ASK_HIBA_INGEST_PROJECT_STALE` have a metric filter; `ASK_HIBA_INGEST_SCOPE_DONE` and
// `ASK_HIBA_INGEST_RECOVERED` are for the log only.
/** A call that moved in-flight keys to `refetch`. No alarm. */
export const RECOVERED_LOG_TERM = 'ASK_HIBA_INGEST_RECOVERED';

/** An owner mark ends this long after the Lambda's own deadline, so no call outlives its owner mark. */
export const OWNER_MARK_MARGIN_MS = 60_000;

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
  /** The Lambda request id: the owner mark's `invocation`. */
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
  /** The source client's request counters, read once when the `ASK_HIBA_INGEST_SCOPE_DONE` line is written. */
  readonly stats?: () => CallStats;
}

/** The request counters of the call's retry policy, for the log line only. */
export interface CallStats {
  readonly calls: number;
  readonly http429: number;
  readonly rateRemaining: string | null;
}

/** What `openScope` and `takeOwnerMark` need: the cleanup reuses them with `invocation` `cleanup:<import owner>`. */
export type OwnerMarkDeps = Pick<
  ScopeRunDeps,
  'source' | 'invocation' | 'states' | 'assertOwner' | 'clock' | 'remainingMs' | 'log'
>;

/** The open state file of 1 scope: the state as last read or written, and its ETag (`null`: no file yet). */
export interface ScopeFile {
  readonly scope: string;
  state: ScopeState;
  etag: string | null;
  /** The size of the file as last read or written: `stateBytes` of the log line. */
  bytes: number;
  /** This call holds the owner mark: it wrote it. */
  holdsOwnerMark: boolean;
  /** What this call did, for the `written`, `removed`, `unread` and `heldBack` of the log line. */
  readonly counts: DocCounts;
}

/** The documents of 1 call by outcome. A held-back count is the number of `ASK_HIBA_INGEST_HELD_BACK` lines. */
export interface DocCounts {
  written: number;
  removed: number;
  unread: number;
  heldBack: number;
}
export const noCounts = (): DocCounts => ({ written: 0, removed: 0, unread: 0, heldBack: 0 });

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
 * What `startScope` returns: the call's result, or work for `runScope` (scope-run.ts) under the owner mark this call
 * holds. `file.state` is the state currently persisted in S3 (still holding any removals so a crash remembers them);
 * `postRemovalState` is the state after removals finish (`unreadable` cleared, removed keys gone, fresh `ownerMark`).
 * Write `postRemovalState` only after `removeBatch` finishes all removals.
 */
type Started =
  | { readonly result: ScopeRunResult; readonly stateBytes: number }
  | { readonly work: Work; readonly postRemovalState: ScopeState; readonly file: ScopeFile; readonly run: Run };

/** The call event: the scope and the import owner string (`import#<run id>`, the run id). */
export interface ScopeRequest {
  readonly scope: string;
  readonly owner: string;
}

const byteLength = (text: string): number => new TextEncoder().encode(text).length;

/** `expiresAt`: now plus the remaining time (the Lambda deadline) plus the margin, rounded up to a second. */
const ownerMarkEnd = (deps: OwnerMarkDeps): string => {
  const end = deps.clock().getTime() + deps.remainingMs() + OWNER_MARK_MARGIN_MS;
  return utcIso(new Date(Math.ceil(end / 1000) * 1000));
};

/** An owner mark that blocks this call: another invocation's, not past its `expiresAt`. */
const foreignLive = (ownerMark: OwnerMark | null, deps: OwnerMarkDeps): boolean =>
  ownerMark !== null &&
  ownerMark.invocation !== deps.invocation &&
  Date.parse(ownerMark.expiresAt) >= deps.clock().getTime();

/**
 * Read the state file with its ETag. A missing file is an empty state; a bad file throws `StateCorruptError`;
 * a live owner mark of another invocation throws `ScopeOwned`. An owner mark past its `expiresAt` is taken over by the
 * next write.
 */
export const openScope = async (deps: OwnerMarkDeps, scope: string): Promise<ScopeFile> => {
  const stored = await deps.states.read(deps.source, scope);
  if (stored.body === null)
    return {
      scope,
      state: emptyState(deps.source, scope),
      etag: null,
      bytes: 0,
      holdsOwnerMark: false,
      counts: noCounts(),
    };
  const state = parseState(deps.source, scope, stored.body);
  if (foreignLive(state.ownerMark, deps)) {
    throw new ScopeOwned(
      deps.source,
      scope,
      `owner mark held by ${state.ownerMark!.invocation} until ${state.ownerMark!.expiresAt}`,
    );
  }
  return { scope, state, etag: stored.etag, bytes: byteLength(stored.body), holdsOwnerMark: false, counts: noCounts() };
};

/** The 1 state write: the owner check, then a write conditional on the previous ETag. */
const write = async (deps: OwnerMarkDeps, file: ScopeFile, next: ScopeState): Promise<number> => {
  await deps.assertOwner();
  const body = serializeState(next);
  try {
    file.etag = await deps.states.write(deps.source, file.scope, body, file.etag);
  } catch (cause) {
    // S3 refused the request before it could apply it (no access, no bucket): the file is as it was, so the error
    // keeps its name for ImportSource and the ops email. The call ends here either way and writes nothing more.
    if (refusedBeforeApply(cause)) throw cause;
    // Refused (412, 409, 404) or the answer was lost: either way the stored ETag is no longer ours.
    throw new ScopeOwned(deps.source, file.scope, 'state write refused or its answer lost; writing nothing more', {
      cause,
    });
  }
  file.state = next;
  file.bytes = byteLength(body);
  return file.bytes;
};

/**
 * Take the owner mark: the first state write of the call. It also moves the in-flight keys of a stopped
 * call into `refetch` and logs `ASK_HIBA_INGEST_RECOVERED`. Returns `stateBytes`.
 */
export const takeOwnerMark = async (deps: OwnerMarkDeps, file: ScopeFile): Promise<number> => {
  const { inFlight, refetch } = file.state;
  const next: ScopeState = {
    ...file.state,
    ownerMark: { invocation: deps.invocation, expiresAt: ownerMarkEnd(deps) },
    refetch: [...refetch, ...inFlight.filter((key) => !refetch.includes(key))],
    inFlight: [],
  };
  const bytes = await write(deps, file, next);
  file.holdsOwnerMark = true;
  if (inFlight.length > 0) {
    deps.log.info(
      `${RECOVERED_LOG_TERM} ${JSON.stringify({ source: deps.source, projectOrSpace: file.scope, refetch: inFlight })}`,
    );
  }
  return bytes;
};

const checkOwnerMarkHeld = (deps: ScopeRunDeps, file: ScopeFile): void => {
  if (!file.holdsOwnerMark)
    throw new Error(
      `${deps.source} scope ${file.scope}: no owner mark taken; the owner mark comes before the first state write`,
    );
};

/** Write the state under the owner mark this call holds. Returns `stateBytes`. */
export const saveState = async (deps: ScopeRunDeps, file: ScopeFile, state: ScopeState): Promise<number> => {
  checkOwnerMarkHeld(deps, file);
  return write(deps, file, { ...state, ownerMark: file.state.ownerMark });
};

/** The last state write of a normal exit: the state with the owner mark cleared. Returns `stateBytes`. */
export const releaseOwnerMark = async (
  deps: ScopeRunDeps,
  file: ScopeFile,
  state: ScopeState = file.state,
): Promise<number> => {
  checkOwnerMarkHeld(deps, file);
  const bytes = await write(deps, file, { ...state, ownerMark: null });
  file.holdsOwnerMark = false;
  return bytes;
};

/**
 * End the call with `result`, writing `state` with the owner mark cleared. A call that holds no owner mark has no in-flight
 * keys, so it writes once: the ETag condition still refuses the write when another call wrote first.
 */
const exit = async (
  deps: ScopeRunDeps,
  file: ScopeFile,
  state: ScopeState,
  result: ScopeRunResult,
): Promise<Started> => {
  const stateBytes = file.holdsOwnerMark
    ? await releaseOwnerMark(deps, file, state)
    : await write(deps, file, { ...state, ownerMark: null });
  return { result, stateBytes };
};

/**
 * The listing failed after retries: keep everything, record `unreadable`, alarm ops. `listing` is the saved progress
 * to keep (default: the file's own).
 */
const unreadable = async (
  deps: ScopeRunDeps,
  file: ScopeFile,
  error: ListingUnavailable,
  listing: ScopeState['listing'] = file.state.listing,
): Promise<Started> => {
  const now = utcIso(deps.clock());
  const old = file.state.unreadable;
  const lastGoodSync = old ? old.lastGoodSync : await deps.lastGoodSync();
  deps.log.error(
    `${PROJECT_STALE_LOG_TERM} ${JSON.stringify({ source: deps.source, projectOrSpace: file.scope, reason: error.reason, lastGoodSync })}`,
  );
  const state: ScopeState = {
    ...file.state,
    listing,
    unreadable: { reason: error.reason, since: old ? old.since : now, lastGoodSync },
  };
  return exit(deps, file, state, { status: 'failed', error: 'ListingUnavailable' });
};

/**
 * The first part of 1 call: owner check, state read, listing, plan. Returns the call's result when the listing
 * paused, waits, failed, or left nothing to fetch or remove; otherwise the work for `runScope` (scope-run.ts), under the owner mark.
 * A call with in-flight keys takes the owner mark first, so the listing sees them in `refetch`; every other call
 * lists first and takes the owner mark only when it must write (for both sources).
 */
export const startScope = async (deps: ScopeRunDeps, request: ScopeRequest): Promise<Started> => {
  await deps.assertOwner();
  const file = await openScope(deps, request.scope);
  const run: Run = { id: request.owner, at: utcIso(deps.clock()) };
  if (file.state.inFlight.length > 0) await takeOwnerMark(deps, file);

  const saved = file.state.listing;
  if (saved?.stage === 'fetching') {
    if (!file.holdsOwnerMark) await takeOwnerMark(deps, file);
    return {
      work: { kind: saved.kind, target: saved.target, removals: [], pending: saved.pending },
      postRemovalState: file.state,
      file,
      run,
    };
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
    // A wait over the limit is not waited for: the scope counts as unreadable until the next import.
    if (outcome.wait > MAX_REQUESTED_WAIT_SECONDS) {
      const reason = `the source asked to wait ${outcome.wait} s, more than the limit of ${MAX_REQUESTED_WAIT_SECONDS} s`;
      return unreadable(deps, file, new ListingUnavailable(reason), outcome.saved);
    }
    return exit(
      deps,
      file,
      { ...file.state, listing: outcome.saved },
      { status: 'retry', retryAfterSeconds: outcome.wait },
    );
  }

  const planned = plan(file.state, outcome, run);
  const target = outcome.done.target;
  const retryRef = deps.adapter.retryRef?.bind(deps.adapter);
  const pending = [...planned.refs, ...(retryRef ? planned.retries.map((key) => retryRef(key)) : [])];
  if (planned.removals.length > 0 || pending.length > 0) {
    // Persist pre-removal `file.state` with the owner mark before constructing `postRemovalState`, so a crash
    // during removals keeps `docs`/`refetch` entries while `postRemovalState.ownerMark` stays current.
    if (!file.holdsOwnerMark) await takeOwnerMark(deps, file);
    const postRemovalState: ScopeState = { ...planned.state, ownerMark: file.state.ownerMark, unreadable: null };
    return {
      work: { kind: outcome.done.kind, target, removals: planned.removals, pending },
      postRemovalState,
      file,
      run,
    };
  }
  const nextState: ScopeState = { ...planned.state, unreadable: null };
  const finished = finish(nextState, target, []);
  if (!file.holdsOwnerMark && stableJson(finished.state) === stableJson(file.state)) {
    return { result: { status: 'complete', partial: finished.partial }, stateBytes: file.bytes };
  }
  return exit(deps, file, finished.state, { status: 'complete', partial: finished.partial });
};
