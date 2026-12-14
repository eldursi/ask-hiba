// The importer body shared by both sources: 1 call of 1 project or space (spec 2.3). Each source's handler
// file only says how to build its adapter. The event is `{source, projectOrSpace, owner}` from 1 ImportSource
// child. Each worker paces its requests at requests per minute / concurrency (spec 3.4): no shared limiter.
// This file reads no `process.env`: the handler file passes the environment in.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { CorpusStore } from '../aws/corpus-store.js';
import { DynamoSourceLock, NO_ACQUIRE_TIMES } from '../aws/source-lock.js';
import type { SendClient } from '../aws/send-client.js';
import type { S3Sender } from '../aws/s3-conditional.js';
import type { SecretsSender } from '../aws/secrets.js';
import { StateStore } from '../aws/state-store.js';
import { required, type Env } from '../core/config.js';
import { INGESTION_ENV } from '../../contracts/ingestion-env.js';
import { RetryPolicy, type RetryOptions } from '../core/retry.js';
import type { ScopeAdapter } from '../core/scope-adapter.js';
import type { Logger } from '../core/scope-run.js';
import { TIME_MARGIN_MS, scopeCall, type ImportEvent, type LambdaCall, type WorkerResult } from '../core/scope-worker.js';
import type { SourceName } from '../core/state.js';

/** The AWS clients of 1 call. */
export interface Clients {
  readonly s3: S3Sender;
  readonly dynamo: SendClient;
  readonly secrets: SecretsSender;
}

/** What a source's handler file builds: its allowlist and 1 adapter per scope. */
export interface SourceWiring {
  readonly allowlist: readonly string[];
  readonly adapterFor: (scope: string) => ScopeAdapter;
}

export type BuildWiring = (input: { env: Env; secrets: SecretsSender; retry: RetryPolicy; fetch?: typeof fetch }) => Promise<SourceWiring>;

/** Replaced in tests. */
export interface RunImportDeps {
  readonly createClients?: (region: string) => Clients;
  readonly fetch?: typeof fetch;
  /** The pacing clock and sleep of the retry policy (`jitter`, `sleep`, `clock`). */
  readonly retryOptions?: Pick<RetryOptions, 'sleep' | 'jitter' | 'clock'>;
  readonly clock?: () => Date;
  readonly log?: Logger;
}

/** AGENTS.md rule 1: EU only. The region is overridable, never silently another one. */
export const DEFAULT_REGION = 'eu-west-1';

function createClients(region: string): Clients {
  return {
    s3: new S3Client({ region }),
    dynamo: DynamoDBDocumentClient.from(new DynamoDBClient({ region })),
    secrets: new SecretsManagerClient({ region }),
  };
}

/**
 * The rate-limited policy of 1 call. A `Retry-After` longer than the call can sleep before its time margin
 * becomes `WaitRequired`.
 */
export function workerRetry(env: Env, context: Pick<LambdaCall, 'getRemainingTimeInMillis'>, options: RunImportDeps['retryOptions'] = {}): RetryPolicy {
  const rate = Number(required(INGESTION_ENV.REQUESTS_PER_MINUTE, env)) / Number(env[INGESTION_ENV.CONCURRENCY] || '1');
  return new RetryPolicy({
    ...options,
    callsPerMinute: rate,
    sleepBudget: () => (context.getRemainingTimeInMillis() - TIME_MARGIN_MS) / 1000,
  });
}

export async function runImport(
  event: ImportEvent, context: LambdaCall, env: Env, build: BuildWiring, deps: RunImportDeps = {},
): Promise<WorkerResult> {
  const source = required(INGESTION_ENV.SOURCE_NAME, env);
  const bucket = required(INGESTION_ENV.S3_BUCKET, env);
  const table = required(INGESTION_ENV.SYSTEM_STATE_TABLE_NAME, env);
  const retry = workerRetry(env, context, deps.retryOptions);
  const clients = (deps.createClients ?? createClients)(env.AWS_REGION || DEFAULT_REGION);
  const wiring = await build({ env, secrets: clients.secrets, retry, fetch: deps.fetch });
  return scopeCall(event, context, {
    source: source as SourceName,
    allowlist: wiring.allowlist,
    adapterFor: wiring.adapterFor,
    lock: new DynamoSourceLock(clients.dynamo, table, NO_ACQUIRE_TIMES),
    states: new StateStore(clients.s3, bucket),
    corpus: new CorpusStore(clients.s3, bucket),
    stats: () => ({ calls: retry.calls, http429: retry.http429, rateRemaining: retry.rateRemaining }),
    clock: deps.clock,
    log: deps.log,
  });
}
