// Execution limits, ownership handoff and bounded service retries of ImportSource and
// IndexSource. No state and no Lambda extends an ownership expiry: both are fixed from an execution start.
// Tests: tests/sync-timing.test.ts, tests/architecture/sync-cadence.architecture.test.ts.
import { Duration } from 'aws-cdk-lib';
import { JitterType, type RetryProps } from 'aws-cdk-lib/aws-stepfunctions';
// The error name the acceptance and finalisation Lambdas throw for a transient AWS failure. 1 home: the
// handlers wrap with it and this list retries it. The file imports nothing, so synth loads no AWS SDK.
import { TRANSIENT_ERROR_NAME } from '../../ingestion/aws/transient.js';

export const SYNC_TIMING = {
  /** The Lambda maximum. `addImportLambda` sets it on both importers. */
  importerLambdaTimeout: Duration.minutes(15),
  /** Above the Lambda timeout, so a Task timeout never leaves an importer call running. */
  importBatchTaskTimeout: Duration.seconds(960),
  /** The acceptance and finalisation Lambdas and the native ownership writes. */
  shortTaskTimeout: Duration.seconds(30),
  importTimeout: Duration.hours(12),
  indexTimeout: Duration.hours(24),
  /**
   * After a failed Map Run an importer call may still run (a failed Map stops no Lambda invocation). The
   * draining mark refuses every later owner check, and this wait outlasts 1 call: 900 s + 60 s.
   */
  drainWait: Duration.seconds(960),
  /** The SQS allowance between an import's request and its acceptance: 5 receives of 180 s, rounded up. */
  queueHandoff: Duration.minutes(30),
  pollInterval: Duration.seconds(60),
  consumerTimeout: Duration.seconds(30),
  /** 6 x the consumer timeout (AWS: Lambda with SQS). */
  queueVisibility: Duration.seconds(180),
  maxReceiveCount: 5,
  /** StartIngestionJob and GetIngestionJob. */
  getJobTimeout: Duration.seconds(30),
} as const;
/** Import ownership: execution start + the import timeout + the queue handoff (plan section 1). */
export const IMPORT_LOCK = Duration.seconds(SYNC_TIMING.importTimeout.toSeconds() + SYNC_TIMING.queueHandoff.toSeconds());
/** Index ownership: the IndexSource start + its timeout. */
export const INDEX_LOCK = SYNC_TIMING.indexTimeout;

/** A steady-state run is under 1 h. The freshness alarm window derives from this (section 6.3). */
export const HEALTHY_RUN_HOURS = 4;

// When each ImportSource schedule runs, UTC. 2 runs a day: 1 missed run never ages the index past
// 24 h. A run that finds its source owned skips that source. 12:00, not 15:00.
export const SYNC_SCHEDULE_HOURS_UTC = [3, 12] as const;
/** The EventBridge Scheduler expression of `SYNC_SCHEDULE_HOURS_UTC`. */
export const SYNC_SCHEDULE_EXPRESSION = `cron(0 ${SYNC_SCHEDULE_HOURS_UTC.join(',')} * * ? *)`;

function longestScheduleGapHours(hours: readonly number[]): number {
  const sorted = [...hours].sort((a, b) => a - b);
  return Math.max(...sorted.map((h, i) => (i === sorted.length - 1 ? sorted[0]! + 24 - h : sorted[i + 1]! - h)));
}

/**
 * The longest silence a healthy system can produce: the longest schedule gap plus 1 healthy run
 * (section 6.3). With [3, 12] the gaps are 9 h and 15 h, so 15 + 4 = 19 h.
 */
export const MAX_HEALTHY_LAST_COMPLETE_SYNC_SILENCE_HOURS = longestScheduleGapHours(SYNC_SCHEDULE_HOURS_UTC) + HEALTHY_RUN_HOURS;
// 2-hour periods: CloudWatch caps an alarm's evaluation range at 1 day when the period is under 1 h,
// and at 7 days otherwise (PutMetricAlarm, `Period`).
export const FRESHNESS_ALARM_PERIOD = Duration.hours(2);
const FRESHNESS_ALARM_MARGIN_HOURS = 2;
export const FRESHNESS_ALARM_EVALUATION_PERIODS = Math.ceil(
  (MAX_HEALTHY_LAST_COMPLETE_SYNC_SILENCE_HOURS + FRESHNESS_ALARM_MARGIN_HOURS) / FRESHNESS_ALARM_PERIOD.toHours(),
);
/** When ops is paged about a source with no new last complete sync: 22 h, inside the 48 h stale warning. */
export const FRESHNESS_ALARM_WINDOW_HOURS = FRESHNESS_ALARM_EVALUATION_PERIODS * FRESHNESS_ALARM_PERIOD.toHours();

/**
 * The importer `Duration` alarm (D-266), the only early warning before a timeout. A busy call stops at a
 * checkpoint once `TIME_MARGIN_MS` (120 s, ingestion/core/scope-worker.ts) is left, so every busy call runs
 * to about 900 - 120 = 780 s. The alarm must sit above that point (or every busy call trips it) and below the
 * timeout: 840 s, 60 s before the timeout. tests/architecture/sync-alarms imports the TypeScript constant.
 */
export const IMPORT_DURATION_ALARM = Duration.seconds(SYNC_TIMING.importerLambdaTimeout.toSeconds() - 60);
/** `TIME_MARGIN_MS` and `CHECKPOINT_EVERY` of ingestion/core/scope-worker.ts; tests/import-step-time.test.ts imports both. */
export const IMPORT_TIME_MARGIN = Duration.seconds(120);
export const IMPORT_STEP_DOCUMENTS = 25;
/**
 * The worker checks its deadline only after a whole step, so a busy call ends between the stop point and the
 * stop point + 1 step. The alarm stays quiet, and the call never times out, only while 1 step fits in the room between
 * the stop point and the alarm threshold: 840 - 780 = 60 s (which also keeps it inside `IMPORT_TIME_MARGIN`).
 */
export const IMPORT_STEP_HEADROOM_SECONDS =
  IMPORT_DURATION_ALARM.toSeconds() - (SYNC_TIMING.importerLambdaTimeout.toSeconds() - IMPORT_TIME_MARGIN.toSeconds());

// Native retriers. A retry repeats a refused or idempotent call, never a call that may have written documents.
/** A refused call never ran (reserved concurrency). No jitter: the total wait outlasts 1 importer call. */
export const IMPORT_THROTTLE_RETRY: RetryProps = {
  errors: ['Lambda.TooManyRequestsException'], maxAttempts: 6,
  interval: Duration.seconds(30), backoffRate: 2, maxDelay: Duration.seconds(300), jitterStrategy: JitterType.NONE,
};
/** The acceptance and finalisation Lambdas: each call is idempotent (the same item, the same commit). `TransientAwsError` is the name the handlers give a transient SDK failure. */
export const CONTROL_RETRY: RetryProps = {
  errors: ['Lambda.ServiceException', 'Lambda.AWSLambdaException', 'Lambda.SdkClientException',
    'Lambda.TooManyRequestsException', 'States.Timeout', 'Sandbox.Timedout', TRANSIENT_ERROR_NAME],
  maxAttempts: 3, interval: Duration.seconds(2), backoffRate: 2, jitterStrategy: JitterType.FULL,
};
/** The native ownership writes. `ConditionalCheckFailed` is an answer, never retried. */
export const DYNAMO_LOCK_RETRY: RetryProps = {
  errors: ['DynamoDB.ProvisionedThroughputExceededException', 'DynamoDB.RequestLimitExceeded',
    'DynamoDB.ThrottlingException', 'DynamoDB.InternalServerErrorException', 'States.Timeout'],
  maxAttempts: 4, interval: Duration.seconds(2), backoffRate: 2, jitterStrategy: JitterType.FULL,
};
/** SQS and SNS sends. A repeated indexing request has the same body; the consumer's fixed run name absorbs it. */
export const SEND_RETRY: RetryProps = {
  errors: ['States.TaskFailed'], maxAttempts: 3, interval: Duration.seconds(5), backoffRate: 2, jitterStrategy: JitterType.FULL,
};
/** StartIngestionJob refusals that prove no job started (the AWS sample waits 300 s). */
export const INDEX_CAPACITY_RETRY: RetryProps = {
  errors: ['BedrockAgent.ConflictException', 'BedrockAgent.ServiceQuotaExceededException', 'BedrockAgent.ThrottlingException'],
  maxAttempts: 3, interval: Duration.seconds(300), backoffRate: 1,
};
/** GetIngestionJob errors that the next 60 s poll retries (plan section 5): no immediate retry. */
export const TRANSIENT_INDEX_READ_ERRORS = [
  'States.Timeout', 'BedrockAgent.InternalServerException', 'BedrockAgent.ServiceUnavailableException',
  'BedrockAgent.ThrottlingException',
];

export const SYNC_SOURCES = ['gitlab', 'confluence'] as const;
export type SyncSource = (typeof SYNC_SOURCES)[number];
export interface SourceImportSettings {
  readonly requestsPerMinute: number;
  readonly concurrency: number;
}
export const SOURCE_IMPORT_DEFAULTS: Readonly<Record<SyncSource, SourceImportSettings>> = {
  gitlab: { requestsPerMinute: 200, concurrency: 1 },
  confluence: { requestsPerMinute: 300, concurrency: 1 },
};
/**
 * Source requests per document in a healthy step, at worst. GitLab: `readFile` plus `commitDate` (the commit read
 * for `modified_at`, D-282). The commit cache is per Lambda call (`GitLabScopeAdapter`), so files of
 * 1 commit share 1 read only inside 1 call. Confluence: `readPage` (confluence-client.ts).
 */
export const IMPORT_REQUESTS_PER_DOCUMENT: Readonly<Record<SyncSource, number>> = { gitlab: 2, confluence: 1 };
/** Worst-case seconds of 1 step: each call is paced at requestsPerMinute / concurrency (`workerRetry` in ingestion/handlers/run-import.ts). */
export function importStepSeconds(source: SyncSource, settings: SourceImportSettings): number {
  return (IMPORT_STEP_DOCUMENTS * IMPORT_REQUESTS_PER_DOCUMENT[source] * 60 * settings.concurrency) / settings.requestsPerMinute;
}
export const MAX_IMPORT_CONCURRENCY = 40; // Application cost cap, not the Distributed Map service limit.
export function sourceImportSettings(raw: unknown, source: SyncSource): SourceImportSettings {
  const parsed: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const given = (parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>)[source] : undefined) ?? {};
  if (typeof given !== 'object' || given === null || Array.isArray(given)) throw new Error(`context sourceImport.${source} must be an object`);
  const merged = { ...SOURCE_IMPORT_DEFAULTS[source], ...given } as Record<string, unknown>;
  for (const [key, value] of Object.entries(merged)) {
    if (!(key in SOURCE_IMPORT_DEFAULTS[source])) throw new Error(`context sourceImport.${source}.${key} is not a setting`);
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) throw new Error(`context sourceImport.${source}.${key} must be a positive integer`);
  }
  const settings = merged as unknown as SourceImportSettings;
  if (settings.concurrency > MAX_IMPORT_CONCURRENCY) throw new Error(`context sourceImport.${source}.concurrency exceeds the application cap ${MAX_IMPORT_CONCURRENCY}`);
  const step = importStepSeconds(source, settings);
  if (step > IMPORT_STEP_HEADROOM_SECONDS) {
    const maxConcurrency = Math.floor((IMPORT_STEP_HEADROOM_SECONDS * settings.requestsPerMinute) / (IMPORT_STEP_DOCUMENTS * IMPORT_REQUESTS_PER_DOCUMENT[source] * 60));
    throw new Error(`context sourceImport.${source}.concurrency ${settings.concurrency} at requestsPerMinute ${settings.requestsPerMinute} makes 1 step of ` +
      `${IMPORT_STEP_DOCUMENTS} documents take ${step} s, over the ${IMPORT_STEP_HEADROOM_SECONDS} s left below the importer Duration alarm; ` +
      (maxConcurrency >= 1 ? `use concurrency ${maxConcurrency} or less, or raise requestsPerMinute` : 'raise requestsPerMinute'));
  }
  return settings;
}
// The list and the per-item results share the 256 KiB state-data quota. Keep headroom for service outputs.
export const STATE_DATA_LIMIT_BYTES = 200_000;
export function checkImportPayload(source: SyncSource, projectsOrSpaces: readonly string[]): void {
  const bytes = 4096 + 2 * Buffer.byteLength(JSON.stringify(projectsOrSpaces)) + projectsOrSpaces.length * 120;
  if (bytes > STATE_DATA_LIMIT_BYTES) throw new Error(`${source}: import state data needs about ${bytes} bytes, over ${STATE_DATA_LIMIT_BYTES}`);
}

/**
 * IndexSource's execution-history bound (.claude/reports/d265-history-bounds.md). Every poll holds a
 * 60 s wait, so the 24 h timeout allows at most 1,440 polls of 9 events (Wait 2, GetJob 5, Choice 2); a
 * transient read error is a 7-event poll. The rest of a run: at most 78 events (RecordIndexJob adds 17).
 */
export const INDEX_HISTORY = { eventsPerPoll: 9, fixedEvents: 78 } as const;
export function indexHistoryBound(): number {
  const polls = Math.floor(SYNC_TIMING.indexTimeout.toSeconds() / SYNC_TIMING.pollInterval.toSeconds());
  return polls * INDEX_HISTORY.eventsPerPoll + INDEX_HISTORY.fixedEvents;
}
