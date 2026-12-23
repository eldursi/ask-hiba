// Execution limits, ownership handoff and bounded service retries of ImportSource and
// IndexSource. No state and no Lambda extends an ownership expiry: both are fixed from an execution start.
// Tests: infra/constructs/sync-timing.test.ts, tests/architecture/sync-cadence.architecture.test.ts.
import { IMPORT_DURATION_ALARM_HEADROOM_SECONDS } from '../source-import-settings.js';
import { Duration } from 'aws-cdk-lib';
import { JitterType, type RetryProps } from 'aws-cdk-lib/aws-stepfunctions';
import { TIME_MARGIN_MS, TRANSIENT_ERROR_NAME, type SyncSource } from '../../contracts/runtime-constants.js';

export const SYNC_TIMING = {
  /** The Lambda maximum. `importerFunction` sets it on both importers. */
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
/** Import ownership: execution start + the import timeout + the queue handoff (ADR-0022). */
export const IMPORT_LOCK = Duration.seconds(
  SYNC_TIMING.importTimeout.toSeconds() + SYNC_TIMING.queueHandoff.toSeconds(),
);
/** Index ownership: the IndexSource start + its timeout. */
export const INDEX_LOCK = SYNC_TIMING.indexTimeout;

/** The time allowed for 1 healthy run; the freshness alarm window adds it to the longest schedule gap. */
export const HEALTHY_RUN_HOURS = 4;

// When each ImportSource schedule runs, UTC. 2 runs a day: 1 missed run never ages the index past
// 24 h. A run that finds its source owned skips that source. 12:00, not 15:00.
export const SYNC_SCHEDULE_HOURS_UTC = [3, 12] as const;
/** The EventBridge Scheduler expression of `SYNC_SCHEDULE_HOURS_UTC`. */
export const SYNC_SCHEDULE_EXPRESSION = `cron(0 ${SYNC_SCHEDULE_HOURS_UTC.join(',')} * * ? *)`;

const longestScheduleGapHours = (hours: readonly number[]): number => {
  const sorted = [...hours].sort((a, b) => a - b);
  return Math.max(...sorted.map((h, i) => (i === sorted.length - 1 ? sorted[0]! + 24 - h : sorted[i + 1]! - h)));
};

/**
 * The longest silence a healthy system can produce: the longest schedule gap plus 1 healthy run.
 * With [3, 12] the gaps are 9 h and 15 h, so 15 + 4 = 19 h.
 */
export const MAX_HEALTHY_LAST_COMPLETE_SYNC_SILENCE_HOURS =
  longestScheduleGapHours(SYNC_SCHEDULE_HOURS_UTC) + HEALTHY_RUN_HOURS;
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
 * The importer `Duration` alarm, the only early warning before a timeout. A busy call stops at a
 * checkpoint once `TIME_MARGIN_MS` (120 s, contracts/runtime-constants.ts) is left, so every busy call runs
 * to about 900 - 120 = 780 s. The alarm must sit above that point (or every busy call trips it) and below the
 * timeout: 840 s, 60 s before the timeout. tests/architecture/sync-alarms imports the TypeScript constant.
 */
export const IMPORT_DURATION_ALARM = Duration.seconds(
  SYNC_TIMING.importerLambdaTimeout.toSeconds() - IMPORT_DURATION_ALARM_HEADROOM_SECONDS,
);
/** The worker stop margin (`TIME_MARGIN_MS`, contracts/runtime-constants.ts) as a Duration. */
export const IMPORT_TIME_MARGIN = Duration.millis(TIME_MARGIN_MS);
// Native retriers. A retry repeats a refused or idempotent call, never a call that may have written documents.
/** A refused call never ran (reserved concurrency). No jitter: the total wait outlasts 1 importer call. */
export const IMPORT_THROTTLE_RETRY: RetryProps = {
  errors: ['Lambda.TooManyRequestsException'],
  maxAttempts: 6,
  interval: Duration.seconds(30),
  backoffRate: 2,
  maxDelay: Duration.seconds(300),
  jitterStrategy: JitterType.NONE,
};
/** The acceptance and finalisation Lambdas: each call is idempotent (the same item, the same commit). `TransientAwsError` is the name the handlers give a transient SDK failure. */
export const CONTROL_RETRY: RetryProps = {
  errors: [
    'Lambda.ServiceException',
    'Lambda.AWSLambdaException',
    'Lambda.SdkClientException',
    'Lambda.TooManyRequestsException',
    'States.Timeout',
    'Sandbox.Timedout',
    TRANSIENT_ERROR_NAME,
  ],
  maxAttempts: 3,
  interval: Duration.seconds(2),
  backoffRate: 2,
  jitterStrategy: JitterType.FULL,
};
/** The native ownership writes. `ConditionalCheckFailed` is an answer, never retried. */
export const DYNAMO_LOCK_RETRY: RetryProps = {
  errors: [
    'DynamoDB.ProvisionedThroughputExceededException',
    'DynamoDB.RequestLimitExceeded',
    'DynamoDB.ThrottlingException',
    'DynamoDB.InternalServerErrorException',
    'States.Timeout',
  ],
  maxAttempts: 4,
  interval: Duration.seconds(2),
  backoffRate: 2,
  jitterStrategy: JitterType.FULL,
};
/** SQS and SNS sends. A repeated indexing request has the same body; the consumer's fixed run name absorbs it. */
export const SEND_RETRY: RetryProps = {
  errors: ['States.TaskFailed'],
  maxAttempts: 3,
  interval: Duration.seconds(5),
  backoffRate: 2,
  jitterStrategy: JitterType.FULL,
};
/**
 * StartIngestionJob refusals that prove no job started. A Knowledge Base runs 1 ingestion job at a time, so the
 * retry waits for the other source's job: 10 retries, waits of 60 s doubling to at most 30 min (60, 120, 240,
 * 480, 960, then 1,800 s 5 times), 10,860 s in total, inside the 24 h IndexSource timeout.
 */
export const INDEX_CAPACITY_RETRY: RetryProps = {
  errors: [
    'BedrockAgent.ConflictException',
    'BedrockAgent.ServiceQuotaExceededException',
    'BedrockAgent.ThrottlingException',
  ],
  maxAttempts: 10,
  interval: Duration.seconds(60),
  backoffRate: 2,
  maxDelay: Duration.minutes(30),
};
/** GetIngestionJob errors that the next 60 s poll retries (ADR-0022): no immediate retry. */
export const TRANSIENT_INDEX_READ_ERRORS = [
  'States.Timeout',
  'BedrockAgent.InternalServerException',
  'BedrockAgent.ServiceUnavailableException',
  'BedrockAgent.ThrottlingException',
];

// The list and the per-item results share the 256 KiB state-data quota, a hard Step Functions quota.
// The Map output drops the list, so the state data holds the names once. Keep headroom for service outputs.
export const STATE_DATA_LIMIT_BYTES = 200_000;
export const checkImportPayload = (source: SyncSource, projectsOrSpaces: readonly string[]): void => {
  const bytes = 4096 + Buffer.byteLength(JSON.stringify(projectsOrSpaces)) + projectsOrSpaces.length * 120;
  if (bytes > STATE_DATA_LIMIT_BYTES)
    throw new Error(`${source}: import state data needs about ${bytes} bytes, over ${STATE_DATA_LIMIT_BYTES}`);
};
