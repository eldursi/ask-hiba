// Wire 1 source's cleanup by prefix to its state files, corpus and source lock. The Lambda event
// is `{source, owner}`; the source name and the bucket come from the environment. The answer is
// `{status: "done" | "more", deferred}` (ImportSource reads it).
import { DynamoSourceLock, NO_ACQUIRE_TIMES } from '../aws/source-lock.js';
import { dynamoDocumentClient, s3Client } from '../aws/clients.js';
import { bundleDir, loadAllowlist } from '../aws/allowlist.js';
import { CorpusStore } from '../aws/corpus-store.js';
import { StateStore } from '../aws/state-store.js';
import { cleanupByPrefix } from '../core/cleanup-by-prefix.js';
import { required, type Env } from '../core/env.js';
import { INGESTION_ENV } from '../../contracts/ingestion-env.js';
import { consoleLogger } from '../core/scope-file.js';
import { assertOwner, isImportOwner } from '../core/source-lock-port.js';
import type { LambdaCall } from '../core/scope-worker.js';
import { ALLOWLIST_FILES, SYNC_SOURCES, type SyncSource } from '../../contracts/runtime-constants.js';

// Cleanup stops between batches once less than this is left of the Lambda call (not the importer's margin).
const CLEANUP_TIME_MARGIN_MS = 60_000;

interface CleanupEvent {
  readonly source?: unknown;
  readonly owner?: unknown;
}

/** The Lambda body: the allowlist of the configured source reaches the cleanup. */
const run = async (event: CleanupEvent, context: LambdaCall, env: Env) => {
  const source = required(INGESTION_ENV.SOURCE_NAME, env) as SyncSource;
  if (!SYNC_SOURCES.includes(source)) throw new Error(`cleanup source ${source} is not a source`);
  const allowlist = loadAllowlist(ALLOWLIST_FILES[source], bundleDir(env));
  if (event.source !== source) {
    throw new Error('cleanup source must match the configured source');
  }
  const owner = event.owner;
  if (!isImportOwner(owner)) {
    throw new Error('cleanup requires an import owner');
  }
  const clock = (): Date => new Date();
  const bucket = required(INGESTION_ENV.S3_BUCKET, env);
  const s3 = s3Client();
  const lock = new DynamoSourceLock(
    dynamoDocumentClient(),
    required(INGESTION_ENV.SYSTEM_STATE_TABLE_NAME, env),
    NO_ACQUIRE_TIMES,
  );

  const ownerCheck = (): Promise<void> => assertOwner(lock, source, owner, clock);

  await ownerCheck();
  return cleanupByPrefix({
    source,
    owner,
    allowlist,
    states: new StateStore(s3, bucket),
    corpus: new CorpusStore(s3, bucket),
    assertOwner: ownerCheck,
    clock,
    remainingMs: () => context.getRemainingTimeInMillis(),
    shouldStop: () => context.getRemainingTimeInMillis() <= CLEANUP_TIME_MARGIN_MS,
    log: consoleLogger,
  });
};

export const handler = (event: CleanupEvent, context: LambdaCall) => run(event, context, process.env);
