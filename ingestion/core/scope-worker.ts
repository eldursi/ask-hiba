// The importer worker: 1 call of 1 ImportSource child. It checks the event,
// builds the `runScope` dependencies and returns the scope run's answer. Core code: no AWS SDK, no env; the
// handler (`ingestion/handlers/run-import.ts`) builds the stores, the lock and the adapter.
//
// - An unusable event (wrong source, no import owner, a scope outside the allowlist) throws
//   `ImportRequestInvalid` before any request.
// - The source lock is checked by `assertOwner`, which `runScope` calls at its start and before every state
//   write: the owner, the expiry, and no drain (`LockLost`).
// - The answer is `more`, `retry`, `complete` or `failed`. Every other outcome is a thrown error that keeps its
//   `name` (`LockLost`, `ScopeOwned`, `CorpusWriteRefused`, `StateCorruptError`): the child's Catch turns any
//   error into `unsafe` (`infra/constructs/import-batch-steps.ts`). This file maps nothing else.
import { ImportRequestInvalid } from './errors.js';
import {
  BATCH_SIZE, consoleLogger, runScope,
  type CallStats, type CorpusPort, type Logger, type ScopeRunResult, type StateStorePort,
} from './scope-run.js';
import type { ScopeAdapter } from './scope-adapter.js';
import { assertOwner, isImportOwner, type SourceLockPort } from './source-lock-port.js';
import type { SourceName } from './state.js';

// The worker stops once less than this is left of the Lambda call. The 2 constants below have 1 home here
// `tests/import-step-time.test.ts` and `tests/architecture/sync-alarms.architecture.test.ts` read them.
export const TIME_MARGIN_MS = 120_000;
/** Documents per batch: small, so 1 batch fits inside the time margin at the source rate. */
export const CHECKPOINT_EVERY = BATCH_SIZE;

/** The part of the Lambda context that the call reads. */
export interface LambdaCall {
  readonly awsRequestId: string;
  getRemainingTimeInMillis(): number;
}

/** The event of 1 ImportSource child. */
export interface ImportEvent {
  readonly source?: unknown;
  readonly projectOrSpace?: unknown;
  readonly owner?: unknown;
}

/** The answer to ImportSource (`contracts/sync-protocol.contract.json`, `worker`). */
export type WorkerResult = ScopeRunResult;

export interface ScopeCallDeps {
  /** This Lambda's `SOURCE_NAME`. */
  readonly source: SourceName;
  /** The configured scopes of the source (ADR-0010). */
  readonly allowlist: readonly string[];
  /** 1 adapter per call, for the scope of the event. */
  readonly adapterFor: (scope: string) => ScopeAdapter;
  readonly lock: SourceLockPort;
  readonly states: StateStorePort;
  readonly corpus: CorpusPort;
  /** The source client's request counters, for the log line. */
  readonly stats?: () => CallStats;
  /** A fixed clock, for tests. */
  readonly clock?: () => Date;
  readonly log?: Logger;
}

export async function scopeCall(event: ImportEvent, context: LambdaCall, deps: ScopeCallDeps): Promise<WorkerResult> {
  const { source, lock } = deps;
  const { projectOrSpace: scope, owner } = event;
  if (event.source !== source) {
    throw new ImportRequestInvalid(`event source ${JSON.stringify(event.source)} is not this Lambda's SOURCE_NAME ${JSON.stringify(source)}`);
  }
  if (!isImportOwner(owner)) throw new ImportRequestInvalid('a project or space call needs the import owner');
  if (typeof scope !== 'string' || !deps.allowlist.includes(scope)) {
    throw new ImportRequestInvalid(`project or space is not configured for import: ${JSON.stringify(scope)}`);
  }

  const clock = deps.clock ?? (() => new Date());
  return runScope({
    source,
    invocation: context.awsRequestId,
    states: deps.states,
    corpus: deps.corpus,
    adapter: deps.adapterFor(scope),
    assertOwner: () => assertOwner(lock, source, owner, clock),
    clock,
    remainingMs: () => context.getRemainingTimeInMillis(),
    shouldStop: () => context.getRemainingTimeInMillis() <= TIME_MARGIN_MS,
    // `""` means no complete sync yet.
    lastGoodSync: async () => (await lock.lastSnapshot(source)) || null,
    log: deps.log ?? consoleLogger,
    stats: deps.stats,
  }, { scope, owner });
}
