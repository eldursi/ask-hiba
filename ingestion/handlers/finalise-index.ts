// Finalise 1 IndexSource execution (D-265): every final indexing outcome comes here.
//
// The event names exactly 1 result: `job` (GetIngestionJob's `IngestionJob` after it reached COMPLETE, FAILED
// or STOPPED), `startError` (the error name StartIngestionJob ended with), or `statusError` (the error name
// GetIngestionJob ended with). Ownership is released only when that is safe; an uncertain result keeps it for
// the next scheduled inspection. A clean job after a complete import commits the Last complete sync and
// releases in 1 transaction; the freshness metric follows, best effort.
//
// A transient AWS error of the lock leaves the handler as `TransientAwsError`. A throttled Bedrock
// inspection is not one: it keeps ownership (`retained`, `inspectionFailed`) for the next schedule.
import { required, type Env } from '../core/env.js';
import { bedrockAgentClient, cloudWatchClient, dynamoDocumentClient } from '../aws/clients.js';
import { publishFreshness } from '../aws/freshness-metric.js';
import { ENDED_JOB_STATUSES, bedrockHasActiveJob } from '../aws/inspection.js';
import type { SendClient } from '../aws/send-client.js';
import { DynamoSourceLock, NO_ACQUIRE_TIMES } from '../aws/source-lock.js';
import { retryableAsTransient } from '../aws/transient.js';
import { parseIndexRequest } from '../core/index-request.js';
import {
  CommitSuperseded,
  INDEX_PREFIX,
  InspectionFailed,
  InvalidEvent,
  parseExecution,
} from '../core/source-record.js';
import { INGESTION_ENV } from '../../contracts/ingestion-env.js';

type Awaitable<T> = T | Promise<T>;

// StartIngestionJob answers that prove no job was started. The capacity errors arrive here only after
// IndexSource's native retries ran out. Any other start error (a timeout, a 5xx) is uncertain.
export const DEFINITIVE_START_ERRORS: ReadonlySet<string> = new Set(
  [
    'ValidationException',
    'AccessDeniedException',
    'ResourceNotFoundException',
    'ConflictException',
    'ServiceQuotaExceededException',
    'ThrottlingException',
  ].map((name) => `BedrockAgent.${name}`),
);

export interface IngestionJobResult {
  readonly IngestionJobId: string;
  readonly Status: string;
  readonly Statistics?: { readonly NumberOfDocumentsFailed?: number };
}

export interface FinaliseEvent {
  readonly request: unknown;
  readonly execution: unknown;
  readonly job?: IngestionJobResult;
  readonly startError?: string;
  readonly statusError?: string;
}

type FinaliseResult =
  | { status: 'released' | 'retained'; reason: string; freshnessUpdated: false }
  | { status: 'superseded'; freshnessUpdated: false }
  | { status: 'indexed'; freshnessUpdated: true; metricPublished: boolean };

/**
 * `activeJob(source)` returns whether the source's data source has an active ingestion job, or throws
 * `InspectionFailed`. Throws `LockLost` when a commit finds another owner (nothing written).
 */
export const finalise = async (
  event: FinaliseEvent,
  lock: DynamoSourceLock,
  cloudwatch: SendClient,
  activeJob: (source: string) => Awaitable<boolean>,
  metric: { namespace: string; name: string },
): Promise<FinaliseResult> => {
  const request = parseIndexRequest(event.request);
  const { source } = request;
  const owner = `${INDEX_PREFIX}${parseExecution(event.execution).Name}`;
  const results = (['job', 'startError', 'statusError'] as const).filter((key) => Object.hasOwn(event, key));
  if (results.length !== 1) {
    throw new InvalidEvent(
      `a finalisation names exactly 1 of job, startError, statusError; got ${JSON.stringify(results)}`,
    );
  }

  const outcome = async (status: 'released' | 'retained', reason: string): Promise<FinaliseResult> => {
    if (status === 'released') await lock.release(source, owner);
    console.info(`${owner} ${status} ${source}: ${reason}`);
    return { status, reason, freshnessUpdated: false };
  };

  if (results[0] === 'statusError') return outcome('retained', 'unreadableStatus');
  if (results[0] === 'startError') {
    if (!DEFINITIVE_START_ERRORS.has(event.startError as string)) return outcome('retained', 'uncertainStart');
    try {
      if (await activeJob(source)) return outcome('retained', 'activeJob');
    } catch (error) {
      if (!(error instanceof InspectionFailed)) throw error;
      console.error(`cannot inspect the ${source} data source; keeping ownership for the next schedule`, error);
      return outcome('retained', 'inspectionFailed');
    }
    return outcome('released', 'startRejected');
  }

  const job = event.job;
  if (typeof job !== 'object' || job === null || !ENDED_JOB_STATUSES.has(job.Status)) {
    throw new InvalidEvent(`job ${job?.IngestionJobId} has not ended: ${JSON.stringify(job?.Status)}`);
  }
  if (job.Status !== 'COMPLETE') return outcome('released', 'jobFailed');
  if (job.Statistics?.NumberOfDocumentsFailed !== 0) return outcome('released', 'documentsFailed');
  if (!request.importComplete) return outcome('released', 'importIncomplete');
  try {
    await lock.commit(source, owner, request, job.IngestionJobId);
  } catch (error) {
    if (!(error instanceof CommitSuperseded)) throw error;
    await lock.release(source, owner);
    console.info(`${owner}: a newer ${source} import is already recorded; released`);
    return { status: 'superseded', freshnessUpdated: false };
  }
  return {
    status: 'indexed',
    freshnessUpdated: true,
    metricPublished: await publishFreshness(cloudwatch, metric.namespace, metric.name, source),
  };
};

interface FinaliseClients {
  readonly dynamo: SendClient;
  readonly bedrock: SendClient;
  readonly cloudwatch: SendClient;
}

/** The handler body over given clients, for tests; `handler` passes the real ones. */
export const handleFinalise = async (
  event: FinaliseEvent,
  env: Env,
  clients: FinaliseClients,
): Promise<FinaliseResult> => {
  const dataSources = JSON.parse(required(INGESTION_ENV.DATA_SOURCES, env)) as Record<string, string>;
  const knowledgeBaseId = required(INGESTION_ENV.KNOWLEDGE_BASE_ID, env);
  const lock = new DynamoSourceLock(
    clients.dynamo,
    required(INGESTION_ENV.SYSTEM_STATE_TABLE_NAME, env),
    NO_ACQUIRE_TIMES,
  );
  const metric = {
    namespace: required(INGESTION_ENV.METRIC_NAMESPACE, env),
    name: required(INGESTION_ENV.METRIC_NAME, env),
  };
  return retryableAsTransient(() =>
    finalise(
      event,
      lock,
      clients.cloudwatch,
      (source) => {
        if (!Object.hasOwn(dataSources, source))
          throw new InvalidEvent(`source ${JSON.stringify(source)} is not configured`);
        return bedrockHasActiveJob(clients.bedrock, knowledgeBaseId, dataSources[source] as string);
      },
      metric,
    ),
  );
};

let clients: FinaliseClients | undefined;

export const handler = (event: FinaliseEvent): Promise<FinaliseResult> => {
  clients ??= { dynamo: dynamoDocumentClient(), bedrock: bedrockAgentClient(), cloudwatch: cloudWatchClient() };
  return handleFinalise(event, process.env, clients);
};
