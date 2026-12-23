// ImporterLambda: 1 importer Lambda for 1 text source (the `ingestion/` package, the source's
// implementation on the shared importer code). It writes employee-readable pages to the corpus
// bucket with SHA-gated writes and marks removals. The ImportSource machine invokes it with 1 call
// `{source, projectOrSpace, owner}` per Map item; it has no schedule of its own and starts no KB job.
// The allowlist ships as a bundled file; `loadAllowlist` (ingestion/aws/allowlist.ts) refuses a missing or
// empty list at cold start, so an importer with no configured project or space refuses the request.
// `importerFunction` builds the Lambda (on `ingestionFunction`): its `concurrency` setting (default 1),
// a bounded-retention log group, and ops alarms on its `Errors`, its `Duration` (IMPORT_DURATION_ALARM,
// 840 s), and 2 logged events (held-back document, unreadable project or space). The sync machines invoke it
// synchronously; it starts no KB job and has no DLQ.
import { Duration } from 'aws-cdk-lib';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import type { IBucket } from 'aws-cdk-lib/aws-s3';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import type { ISecret } from 'aws-cdk-lib/aws-secretsmanager';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import type { Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import { Construct } from 'constructs';
import { CleanupLambda } from './cleanup-lambda.js';
import {
  ALLOWED_PROJECTS_FILE,
  ALLOWED_SPACES_FILE,
  CONFLUENCE_PREFIX,
  GITLAB_PREFIX,
  HELD_BACK_LOG_TERM,
  LAST_COMPLETE_SYNC_PK_PREFIX,
  LOCK_PK_PREFIX,
  PROJECT_STALE_LOG_TERM,
  STATE_ROOT,
} from '../../contracts/runtime-constants.js';
import { INGESTION_ENV } from '../../contracts/ingestion-env.js';
import { allowlistJson, IMPORT_MEMORY_MB, ingestionFunction } from './ingestion-function.js';
import { opsLogGroup } from './log-retention.js';
import { INGESTION_METRIC_NAMESPACE, logEventAlarm, opsAlarm } from './ops-alarm.js';
import { scopedName } from '../deployment-name.js';
import { leadingKeysCondition } from './leading-keys.js';
import { IMPORT_DURATION_ALARM, SYNC_TIMING } from './sync-timing.js';
import type { SourceImportSettings } from '../source-import-settings.js';
import type { SyncSource } from '../../contracts/runtime-constants.js';

// The fixed facts of each source.
interface SourceImport {
  // Used in alarm descriptions.
  readonly label: string;
  // The entry file in `ingestion/handlers/`.
  readonly entryFile: string;
  // The allowlist file name the implementation reads (projects or spaces).
  readonly allowlistFile: string;
  // S3 keys this importer may read and write: its corpus prefix and its own sync state.
  // Never the whole bucket and never the other source's state.
  readonly objectKeyPatterns: readonly string[];
}

export const SOURCE_IMPORTS: Readonly<Record<SyncSource, SourceImport>> = {
  gitlab: {
    label: 'GitLab',
    entryFile: 'gitlab-import.ts',
    allowlistFile: ALLOWED_PROJECTS_FILE,
    // The state folder; `stateKey` in ingestion/core/state.ts builds the key inside it.
    objectKeyPatterns: [`${GITLAB_PREFIX}*`, `${STATE_ROOT}gitlab/*`],
  },
  confluence: {
    label: 'Confluence',
    entryFile: 'confluence-import.ts',
    allowlistFile: ALLOWED_SPACES_FILE,
    // The state folder; `stateKey` in ingestion/core/state.ts builds the key inside it.
    objectKeyPatterns: [`${CONFLUENCE_PREFIX}*`, `${STATE_ROOT}confluence/*`],
  },
};

interface ImporterLambdaProps {
  readonly source: SyncSource;
  // Source-specific env vars (base URL, secret ARN). The construct adds the shared ones.
  readonly environment: Readonly<Record<string, string>>;
  // The projects or spaces configured for import.
  readonly allowlist: readonly string[];
  readonly corpusBucket: IBucket;
  readonly secret: ISecret;
  readonly opsTopic: ITopic;
  // Holds the ownership record. ImportSource acquires it before the first importer call; the importer only
  // reads it, before its first write and at every checkpoint (`LockLost`).
  readonly systemStateTable: ITable;
  // Rate and concurrency settings.
  readonly settings: SourceImportSettings;
}

export class ImporterLambda extends Construct {
  readonly fn: LambdaFunction;
  readonly cleanupFn: LambdaFunction;

  constructor(scope: Construct, id: string, props: ImporterLambdaProps) {
    super(scope, id);
    const spec = SOURCE_IMPORTS[props.source];

    const fn = importerFunction(this, {
      fnId: 'Fn', // with the construct id: GitLabImportFn, ConfluenceImportFn
      entryFile: spec.entryFile,
      environment: {
        [INGESTION_ENV.S3_BUCKET]: props.corpusBucket.bucketName,
        ...props.environment,
        [INGESTION_ENV.SOURCE_NAME]: props.source,
        [INGESTION_ENV.SYSTEM_STATE_TABLE_NAME]: props.systemStateTable.tableName,
        [INGESTION_ENV.REQUESTS_PER_MINUTE]: String(props.settings.requestsPerMinute),
        [INGESTION_ENV.CONCURRENCY]: String(props.settings.concurrency),
      },
      reservedConcurrency: props.settings.concurrency,
      bundledFiles: { [spec.allowlistFile]: allowlistJson(props.allowlist) },
      opsTopic: props.opsTopic,
      alarmDescription: `${spec.label} import failed`,
    });
    this.fn = fn;
    this.cleanupFn = new CleanupLambda(this, 'Cleanup', {
      source: props.source,
      allowlist: props.allowlist,
      corpusBucket: props.corpusBucket,
      systemStateTable: props.systemStateTable,
    }).fn;

    // Only the S3 actions the importer calls: GetObject and HeadObject (s3:GetObject), PutObject and DeleteObject.
    // ListBucket has no s3:prefix condition: with it, S3 answers a GET or HEAD of a missing key with 404, not 403,
    // and a HEAD request carries no prefix to match.
    fn.addToRolePolicy(new PolicyStatement({ actions: ['s3:ListBucket'], resources: [props.corpusBucket.bucketArn] }));
    fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'],
        resources: spec.objectKeyPatterns.map((pattern) => props.corpusBucket.arnForObjects(pattern)),
      }),
    );
    props.secret.grantRead(fn);
    grantSourceLock(fn, props.systemStateTable, props.source);
    addImporterLogAlarms(this, fn, props.opsTopic, props.source);
  }
}

interface ImporterFunctionProps {
  // Reserved concurrency: the source's `concurrency` setting, a cost cap only.
  readonly reservedConcurrency: number;
  // The construct ID of the function; it fixes the logical IDs of the function and its log group.
  readonly fnId: string;
  // The entry file in `ingestion/handlers/`.
  readonly entryFile: string;
  readonly environment: Record<string, string>;
  // The allowlist file, as { file name: text } (see `IngestionFunctionProps`).
  readonly bundledFiles: Readonly<Record<string, string>>;
  readonly opsTopic: ITopic;
  // What stopped working, e.g. "GitLab import failed". The helper appends how the alarm fires.
  readonly alarmDescription: string;
}

// The Lambda maximum. No in-Lambda time budget: a call stops at a checkpoint when TIME_MARGIN_MS is left,
// and the Duration alarm warns at IMPORT_DURATION_ALARM. The source lock stays at least 10 times this
// (tests/architecture/stack-ownership.architecture.test.ts).
const IMPORT_TIMEOUT = SYNC_TIMING.importerLambdaTimeout;

const importerFunction = (scope: Construct, props: ImporterFunctionProps): LambdaFunction => {
  const fn = ingestionFunction(scope, props.fnId, {
    entryFile: props.entryFile,
    bundledFiles: props.bundledFiles,
    timeout: IMPORT_TIMEOUT,
    memorySize: IMPORT_MEMORY_MB,
    // A 2nd call while 1 runs is refused (Lambda.TooManyRequestsException) and never runs, so the
    // machines can retry it safely and a release waits for a running batch.
    reservedConcurrentExecutions: props.reservedConcurrency,
    logGroup: opsLogGroup(scope, `${props.fnId}Logs`), // bounded retention
    environment: props.environment,
  });

  // A failed import call means the corpus stopped updating. `Errors` counts every failed invocation
  // of the synchronous Step Functions `LambdaInvoke`. `Duration` Maximum at IMPORT_DURATION_ALARM is
  // the only warning before a batch times out.
  // The ids sit under the ImporterLambda id: GitLabImportErrorsAlarm, ConfluenceImportDurationAlarm.
  opsAlarm(scope, 'ErrorsAlarm', {
    topic: props.opsTopic,
    metric: fn.metricErrors({ period: Duration.minutes(5), statistic: 'Sum' }),
    threshold: 1,
    alarmDescription: `${props.alarmDescription} - the importer Lambda reported invocation errors`,
  });
  opsAlarm(scope, 'DurationAlarm', {
    topic: props.opsTopic,
    metric: fn.metricDuration({ period: Duration.minutes(5), statistic: 'Maximum' }),
    threshold: IMPORT_DURATION_ALARM.toMilliseconds(),
    alarmDescription: `${props.alarmDescription.replace(' failed', '')} call ran over ${IMPORT_DURATION_ALARM.toSeconds()} s of its ${SYNC_TIMING.importerLambdaTimeout.toSeconds()} s timeout, past the worker stop point - the batch may time out next`,
  });

  return fn;
};

// The importer logs 1 line per event (ingestion/core/scope-run.ts) without failing the run, so neither
// the Errors alarm nor the freshness alarm moves: these filters count the lines and page ops.
// HELD_BACK_LOG_TERM: a document was skipped (not UTF-8, metadata over the budget, malformed metadata or 3 unread runs).
// PROJECT_STALE_LOG_TERM: a GitLab project or Confluence space could not be listed after retries; its documents are kept.
const addImporterLogAlarms = (scope: Construct, fn: LambdaFunction, opsTopic: ITopic, source: SyncSource): void => {
  const common = {
    topic: opsTopic,
    logGroup: fn.logGroup,
    metricNamespace: scopedName(scope, INGESTION_METRIC_NAMESPACE),
    period: Duration.minutes(5),
  };
  logEventAlarm(scope, 'HeldBack', {
    ...common,
    event: HELD_BACK_LOG_TERM,
    metricName: `HeldBackDocuments-${source}`,
    alarmDescription: `${source} import held back a document - see ${HELD_BACK_LOG_TERM} in its log`,
  });
  logEventAlarm(scope, 'StaleProject', {
    ...common,
    event: PROJECT_STALE_LOG_TERM,
    metricName: `StaleProjects-${source}`,
    alarmDescription: `${source} import could not read a project or space - see ${PROJECT_STALE_LOG_TERM} in its log for which`,
  });
};

// grantSourceLock: each importer may only READ its OWN ownership record, `lock#<source>` (the owner check before
// each write; the acceptance Lambda and ImportSource write it), and its own last complete sync, `source#<source>`.
// It cannot write the last complete sync: only FinaliseResult commits. Never a `lock#*` wildcard, never the whole control
// table: it also holds the Spend stop and the other source's record.
const grantSourceLock = (fn: LambdaFunction, systemStateTable: ITable, source: SyncSource): void => {
  fn.addToRolePolicy(
    new PolicyStatement({
      actions: ['dynamodb:GetItem'],
      resources: [systemStateTable.tableArn],
      conditions: leadingKeysCondition([`${LOCK_PK_PREFIX}${source}`, `${LAST_COMPLETE_SYNC_PK_PREFIX}${source}`]),
    }),
  );
};
