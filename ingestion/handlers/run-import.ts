// The importer body shared by both sources: 1 call of 1 project or space. Each source's handler
// file only says how to build its adapter. The event is `{source, projectOrSpace, owner}` from 1 ImportSource
// child. Each worker paces its requests at requests per minute / concurrency: no shared limiter.
// This file reads no `process.env`: the handler file passes the environment in.
import { dynamoDocumentClient, s3Client, secretsClient } from '../aws/clients.js';
import { CorpusStore } from '../aws/corpus-store.js';
import { DynamoSourceLock, NO_ACQUIRE_TIMES } from '../aws/source-lock.js';
import type { SecretsSender } from '../aws/secrets.js';
import { StateStore } from '../aws/state-store.js';
import { required, requiredInt, type Env } from '../core/env.js';
import { INGESTION_ENV } from '../../contracts/ingestion-env.js';
import { RetryPolicy } from '../core/retry.js';
import type { ScopeAdapter } from '../core/scope-adapter.js';
import type { ScopeRunResult } from '../core/scope-file.js';
import { scopeCall, type ImportEvent, type LambdaCall } from '../core/scope-worker.js';
import { TIME_MARGIN_MS, type SyncSource } from '../../contracts/runtime-constants.js';

/** What a source's handler file builds: its allowlist and 1 adapter per scope. */
interface SourceWiring {
  readonly allowlist: readonly string[];
  readonly adapterFor: (scope: string) => ScopeAdapter;
}

export type BuildWiring = (input: { env: Env; secrets: SecretsSender; retry: RetryPolicy }) => Promise<SourceWiring>;

/**
 * The rate-limited policy of 1 call. A `Retry-After` longer than the call can sleep before its time margin
 * becomes `WaitRequired`.
 */
const workerRetry = (env: Env, context: Pick<LambdaCall, 'getRemainingTimeInMillis'>): RetryPolicy => {
  const rate =
    requiredInt(INGESTION_ENV.REQUESTS_PER_MINUTE, env) /
    (env[INGESTION_ENV.CONCURRENCY] ? requiredInt(INGESTION_ENV.CONCURRENCY, env) : 1);
  return new RetryPolicy({
    callsPerMinute: rate,
    sleepBudget: () => (context.getRemainingTimeInMillis() - TIME_MARGIN_MS) / 1000,
  });
};

export const runImport = async (
  event: ImportEvent,
  context: LambdaCall,
  env: Env,
  build: BuildWiring,
): Promise<ScopeRunResult> => {
  const source = required(INGESTION_ENV.SOURCE_NAME, env);
  const bucket = required(INGESTION_ENV.S3_BUCKET, env);
  const table = required(INGESTION_ENV.SYSTEM_STATE_TABLE_NAME, env);
  const retry = workerRetry(env, context);
  const s3 = s3Client();
  const dynamo = dynamoDocumentClient();
  const wiring = await build({ env, secrets: secretsClient(), retry });
  return scopeCall(event, context, {
    source: source as SyncSource,
    allowlist: wiring.allowlist,
    adapterFor: wiring.adapterFor,
    lock: new DynamoSourceLock(dynamo, table, NO_ACQUIRE_TIMES),
    states: new StateStore(s3, bucket),
    corpus: new CorpusStore(s3, bucket),
    stats: () => ({ calls: retry.calls, http429: retry.http429, rateRemaining: retry.rateRemaining }),
  });
};
