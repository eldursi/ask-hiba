// Cleanup by prefix: remove the scopes that left the allowlist. Core code: no
// AWS SDK, no env, no source module, no cursor shape. S3 is reached only through the 2 ports.
//
// Per call:
// 1. An empty allowlist stops the call before any list.
// 2. The removed scopes are the state files of this source whose scope is not in the allowlist. A state key
//    that no scope writes is logged and left alone.
// 3. A removed scope that overlaps a configured one (either is a `/`-prefix of the other) refuses the whole
//    call with `CleanupUnsafe` before anything is written.
// 4. Per removed scope: open its state file as invocation `cleanup:<import owner>` (`openScope`). A live owner mark
//    of anyone else defers the scope. Else take or renew the owner mark (`takeOwnerMark`, a conditional state write),
//    so the next cleanup call of the same import resumes it and a late importer fails with `ScopeOwned`.
// 5. Delete `<source>/<scope>/` in batches of 1,000 keys, with the owner check and the time check before
//    each batch. On a time stop the owner mark stays and the call returns `more`.
// 6. When the prefix is empty, delete the state file with `If-Match` (last, so a crash leaves the scope
//    visible to the next call). A refused delete defers the scope.
import { ConfigError } from './env.js';
import { ScopeOwned } from './errors.js';
import {
  openScope,
  takeOwnerMark,
  type OwnerMarkDeps,
  type Logger,
  type ScopeFile,
  type StateStorePort,
} from './scope-file.js';
import { scopePrefix } from './state.js';
import type { SyncSource } from '../../contracts/runtime-constants.js';

/** The most keys 1 batch delete takes (S3 `DeleteObjects`). */
const CLEANUP_BATCH = 1000;

/** A removed scope overlaps a configured one: deleting its prefix could delete configured content. */
export class CleanupUnsafe extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CleanupUnsafe';
  }
}

/** The state store as cleanup needs it (`ingestion/aws/state-store.ts` implements it). */
export interface CleanupStatePort extends StateStorePort {
  /** Every state file of the source: its decoded scope, or `{invalidKey}` for a key that no scope writes. */
  listStateFiles(source: SyncSource): AsyncIterable<{ scope: string } | { invalidKey: string }>;
  /** Delete the state file if it still has `etag`. `false` when the condition was refused. */
  deleteIfMatch(source: SyncSource, scope: string, etag: string): Promise<boolean>;
}

/** The corpus as cleanup needs it (`ingestion/aws/corpus-store.ts` implements it). */
export interface CorpusPrefixPort {
  listPrefix(prefix: string): Promise<{ keys: string[] }>;
  deleteMany(keys: string[]): Promise<void>;
}

export interface CleanupDeps {
  readonly source: SyncSource;
  /** The import owner (`import#<run id>`); the owner mark invocation is `cleanup:<owner>`. */
  readonly owner: string;
  /** The configured scopes of this source. */
  readonly allowlist: readonly string[];
  readonly states: CleanupStatePort;
  readonly corpus: CorpusPrefixPort;
  /** Throws `LockLost` when the source lock changed hands, expired or drains. */
  readonly assertOwner: () => Promise<void>;
  readonly clock: () => Date;
  /** The Lambda's `getRemainingTimeInMillis()`: sets the owner mark's `expiresAt`. */
  readonly remainingMs: () => number;
  /** The time margin, asked before each batch. */
  readonly shouldStop: () => boolean;
  readonly log: Logger;
}

/** `more`: a scope that is not deferred has work left. `deferred`: scopes skipped for another call's live owner mark. */
export interface CleanupResult {
  readonly status: 'done' | 'more';
  readonly deferred: number;
}

/** `a` is `b`, or a `/`-prefix of it. */
const within = (a: string, b: string): boolean => a === b || b.startsWith(`${a}/`);

export const cleanupByPrefix = async (deps: CleanupDeps): Promise<CleanupResult> => {
  if (deps.allowlist.length === 0)
    throw new ConfigError(`${deps.source} cleanup has an empty allowlist: no list, no cleanup`);
  const allowed = new Set(deps.allowlist);
  const removed: string[] = [];
  for await (const file of deps.states.listStateFiles(deps.source)) {
    if ('invalidKey' in file)
      deps.log.error(`${deps.source} cleanup ignores state key ${file.invalidKey}: no scope writes it`);
    else if (!allowed.has(file.scope)) removed.push(file.scope);
  }
  for (const scope of removed) {
    const configured = deps.allowlist.find((name) => within(name, scope) || within(scope, name));
    if (configured !== undefined) {
      throw new CleanupUnsafe(`${deps.source} removed scope ${scope} overlaps configured scope ${configured}`);
    }
  }

  const ownerMark: OwnerMarkDeps = { ...deps, invocation: `cleanup:${deps.owner}` };
  let deferred = 0;
  for (const scope of removed) {
    const outcome = await cleanScope(deps, ownerMark, scope);
    if (outcome === 'more') return { status: 'more', deferred };
    if (outcome === 'deferred') {
      deferred += 1;
      deps.log.info(`${deps.source} cleanup deferred scope ${scope}: another call holds it`);
    }
  }
  return { status: 'done', deferred };
};

const cleanScope = async (
  deps: CleanupDeps,
  ownerMark: OwnerMarkDeps,
  scope: string,
): Promise<'done' | 'more' | 'deferred'> => {
  let file: ScopeFile;
  try {
    file = await openScope(ownerMark, scope);
    await takeOwnerMark(ownerMark, file);
  } catch (error) {
    // A live owner mark of another call, or an owner mark write that was refused or whose answer was lost. An
    // `AccessDenied` or `NoSuchBucket` is not `ScopeOwned`: it ends the call (the other removed scopes wait for the next call).
    if (error instanceof ScopeOwned) return 'deferred';
    throw error;
  }
  // Without the ETag of the state file there is no `If-Match` for its delete: leave the scope for the next call.
  if (typeof file.etag !== 'string') return 'deferred';
  const prefix = scopePrefix(deps.source, scope);
  for (;;) {
    if (deps.shouldStop()) return 'more';
    const { keys } = await deps.corpus.listPrefix(prefix);
    if (keys.length === 0) break;
    await deps.assertOwner();
    await deps.corpus.deleteMany(keys.slice(0, CLEANUP_BATCH));
  }
  await deps.assertOwner();
  return (await deps.states.deleteIfMatch(deps.source, scope, file.etag)) ? 'done' : 'deferred';
};
