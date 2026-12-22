// The acceptance Lambda (D-265): ImportSource's scheduled acquisition and IndexSource's acceptance.
//
// `{"action": "acquireImport", "source", "execution"}` acquires a source for 1 ImportSource execution or
// answers `{"acquired": false}` (skip). `{"action": "acceptIndexRequest", "request", "execution"}` checks the
// indexing request and moves the import's ownership record to the IndexSource execution. `execution` is the
// Step Functions context object `$$.Execution` (`Id`, `Name`, `StartTime`).
//
// A transient AWS error leaves the handler as `TransientAwsError`, which CONTROL_RETRY retries.
import { required, requiredInt, type Env } from '../core/env.js';
import { bedrockAgentClient, dynamoDocumentClient, stepFunctionsClient } from '../aws/clients.js';
import { bedrockHasActiveJob, executionStatus } from '../aws/inspection.js';
import type { SendClient } from '../aws/send-client.js';
import { DynamoSourceLock } from '../aws/source-lock.js';
import { retryableAsTransient } from '../aws/transient.js';
import { RequestRejected, parseIndexRequest } from '../core/index-request.js';
import { InvalidEvent, LockLost, SourceLocked, parseExecution } from '../core/source-record.js';
import { INGESTION_ENV } from '../../contracts/ingestion-env.js';

type Awaitable<T> = T | Promise<T>;

interface AcceptClients {
  readonly dynamo: SendClient;
  readonly sfn: SendClient;
  readonly bedrock: SendClient;
}

/** Move the import's ownership record to the IndexSource execution; the request is checked first. */
export const accept = async (
  event: { request: unknown; execution: unknown },
  dataSources: Readonly<Record<string, string>>,
  lock: DynamoSourceLock,
  now?: Date,
): Promise<{ source: string; dataSourceId: string }> => {
  const request = parseIndexRequest(event.request);
  const { source } = request;
  if (!Object.hasOwn(dataSources, source))
    throw new RequestRejected(`source ${JSON.stringify(source)} is not configured`);
  try {
    await lock.takeOver(source, request.importId, parseExecution(event.execution), now);
  } catch (error) {
    if (error instanceof SourceLocked) throw new LockLost(error.message, { cause: error });
    throw error;
  }
  return { source, dataSourceId: dataSources[source] as string };
};

/**
 * `previousExecution(arn)` returns a DescribeExecution status; `activeJob(dataSourceId, jobId)` returns whether
 * that recorded job (or, for `undefined`, any job of that data source) is active. Both throw `InspectionFailed`
 * when they cannot complete (`executionStatus`, `bedrockHasActiveJob`).
 */
export const acquire = async (
  event: { source: unknown; execution: unknown },
  dataSources: Readonly<Record<string, string>>,
  lock: DynamoSourceLock,
  previousExecution: (arn: string) => Awaitable<string>,
  activeJob: (dataSourceId: string, jobId: string | undefined) => Awaitable<boolean>,
  now?: Date,
): Promise<{ acquired: boolean }> => {
  const { source } = event;
  if (typeof source !== 'string' || !Object.hasOwn(dataSources, source)) {
    throw new InvalidEvent(`source ${JSON.stringify(source)} is not configured`);
  }
  const dataSourceId = dataSources[source] as string;
  const acquired = await lock.acquireImport(
    source,
    parseExecution(event.execution),
    previousExecution,
    (jobId) => activeJob(dataSourceId, jobId),
    now,
  );
  return { acquired };
};

/** The handler body over given clients, for tests; `handler` passes the real ones. */
export const handleAcceptance = async (
  event: Record<string, unknown>,
  env: Env,
  clients: AcceptClients,
): Promise<unknown> => {
  const dataSources = JSON.parse(required(INGESTION_ENV.DATA_SOURCES, env)) as Record<string, string>;
  const lock = new DynamoSourceLock(clients.dynamo, required(INGESTION_ENV.SYSTEM_STATE_TABLE_NAME, env), {
    importSeconds: requiredInt(INGESTION_ENV.IMPORT_OWNERSHIP_SECONDS, env),
    indexSeconds: requiredInt(INGESTION_ENV.INDEX_OWNERSHIP_SECONDS, env),
    drainSeconds: requiredInt(INGESTION_ENV.DRAIN_SECONDS, env),
  });
  if (event.action === 'acceptIndexRequest') {
    return retryableAsTransient(() =>
      accept({ request: event.request, execution: event.execution }, dataSources, lock),
    );
  }
  if (event.action === 'acquireImport') {
    const knowledgeBaseId = required(INGESTION_ENV.KNOWLEDGE_BASE_ID, env);
    return retryableAsTransient(() =>
      acquire(
        { source: event.source, execution: event.execution },
        dataSources,
        lock,
        (arn) => executionStatus(clients.sfn, arn),
        (dataSource, jobId) => bedrockHasActiveJob(clients.bedrock, knowledgeBaseId, dataSource, jobId),
      ),
    );
  }
  throw new InvalidEvent(`unknown action ${JSON.stringify(event.action)}`);
};

let clients: AcceptClients | undefined;

export const handler = (event: Record<string, unknown>): Promise<unknown> => {
  clients ??= { dynamo: dynamoDocumentClient(), sfn: stepFunctionsClient(), bedrock: bedrockAgentClient() };
  return handleAcceptance(event, process.env, clients);
};
