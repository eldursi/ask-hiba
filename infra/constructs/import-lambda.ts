// The ingestion Lambdas (ADR-0025): `ingestionFunction` builds all 6 as Node.js 24 `NodejsFunction`s from the
// entry files in `ingestion/handlers/`. `addImportLambda` is the shared importer Lambda behind
// SourceImportConstruct (source-import-construct.ts): its `concurrency` setting (default 1, limited by D-267), a
// bounded-retention log group, and ops alarms on its `Errors`, its `Duration` (IMPORT_DURATION_ALARM, 840 s),
// and 2 logged events (held-back document, unreadable project or space). The sync machines invoke it
// synchronously; it starts no KB job and has no DLQ.
// These are helper functions, not an L3 construct: a child construct would add a construct-path
// segment, change every nested logical ID and replace the stateful log group. Callers pass their own
// `this` as `scope`.
import { Duration } from 'aws-cdk-lib';
import { Runtime, type Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction, type NodejsFunctionProps } from 'aws-cdk-lib/aws-lambda-nodejs';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import type { Construct } from 'constructs';
import { opsLogGroup } from './log-retention.js';
import { logEventAlarm, opsAlarm } from './ops-alarm.js';
import { IMPORT_DURATION_ALARM, SYNC_TIMING, type SyncSource } from './sync-timing.js';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HANDLERS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'ingestion', 'handlers');

export interface IngestionFunctionProps
  extends Pick<NodejsFunctionProps, 'timeout' | 'memorySize' | 'reservedConcurrentExecutions' | 'logGroup' | 'environment'> {
  // The entry file in `ingestion/handlers/` (it exports `handler`), e.g. `gitlab-import.ts`.
  readonly entryFile: string;
  // Files written into the bundle root at synth time, as { file name: text }. Lambda env vars hold 4 KB in
  // total, so a long allowlist ships here, not in `environment` (D-121). The asset hash is the hash of the
  // bundle (`AssetHashType.OUTPUT`): a changed list changes the code and redeploys.
  readonly bundledFiles?: Readonly<Record<string, string>>;
}

// 1 Node.js 24 function: esbuild bundles the entry with the AWS SDK (`externalModules: []`, so the code runs
// with the SDK version this repository tests), and `keepNames` keeps class names such as `LockLost` and
// `TransientAwsError` in the bundle (Step Functions retries and the ops email read the error name).
// The files go to a temp folder first and `afterBundling` copies them, so a long list never sits in a
// shell command. CDK bundles inside the constructor below, so the folder is dead right after it.
export function ingestionFunction(scope: Construct, id: string, props: IngestionFunctionProps): NodejsFunction {
  const { entryFile, bundledFiles = {}, ...functionProps } = props;
  const dir = mkdtempSync(join(tmpdir(), 'rag-ingestion-bundle-'));
  try {
    for (const [name, text] of Object.entries(bundledFiles)) writeFileSync(join(dir, name), text, 'utf8');
    return new NodejsFunction(scope, id, {
      ...functionProps,
      runtime: Runtime.NODEJS_24_X,
      entry: join(HANDLERS_DIR, entryFile),
      handler: 'handler',
      bundling: {
        externalModules: [],
        keepNames: true,
        commandHooks: {
          beforeBundling: () => [],
          beforeInstall: () => [],
          afterBundling: (_inputDir: string, outputDir: string) => Object.keys(bundledFiles)
            .map((name) => `cp "${join(dir, name)}" "${outputDir}/"`),
        },
      },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export interface ImportLambdaProps {
  // Reserved concurrency: the source's `concurrency` setting, a cost cap only. Default 1.
  readonly reservedConcurrency?: number;
  // The construct ID of the function; it fixes the logical IDs of the function and its log group.
  readonly fnId: string;
  // The entry file in `ingestion/handlers/`.
  readonly entryFile: string;
  readonly environment: Record<string, string>;
  // The allowlist file, as { file name: text } (see `IngestionFunctionProps`).
  readonly bundledFiles?: Readonly<Record<string, string>>;
  readonly opsTopic: ITopic;
  // What stopped working, e.g. "GitLab import failed". The helper appends how the alarm fires.
  readonly alarmDescription: string;
}

export interface ImportLambdaResult {
  readonly fn: LambdaFunction;
}

const IMPORT_MEMORY_MB = 512;
// The Lambda maximum. No in-Lambda time budget: a call stops at a checkpoint when TIME_MARGIN_MS is left,
// and the Duration alarm warns at IMPORT_DURATION_ALARM. The source lock stays at least 10 times this
// (tests/architecture/stack-ownership.architecture.test.ts).
const IMPORT_TIMEOUT = SYNC_TIMING.importerLambdaTimeout;

// The JSON text of an allowlist file. Blank and repeated entries are dropped (first position wins).
// Always an array: the loader (`loadAllowlist` in ingestion/aws/allowlist.ts) is the trust boundary that
// refuses an empty or malformed file at cold start.
export function allowlistJson(entries: readonly string[]): string {
  return JSON.stringify([...new Set(entries.map((e) => e.trim()).filter((e) => e.length > 0))]);
}

export function addImportLambda(scope: Construct, props: ImportLambdaProps): ImportLambdaResult {
  const fn = ingestionFunction(scope, props.fnId, {
    entryFile: props.entryFile,
    ...(props.bundledFiles ? { bundledFiles: props.bundledFiles } : {}),
    timeout: IMPORT_TIMEOUT,
    memorySize: IMPORT_MEMORY_MB,
    // A 2nd call while 1 runs is refused (Lambda.TooManyRequestsException) and never runs, so the
    // machines can retry it safely and a release waits for a running batch.
    reservedConcurrentExecutions: props.reservedConcurrency ?? 1,
    logGroup: opsLogGroup(scope, `${props.fnId}Logs`), // bounded retention
    environment: props.environment,
  });

  // A failed import call means the corpus stopped updating. `Errors` counts every failed invocation
  // of the synchronous Step Functions `LambdaInvoke`. `Duration` Maximum at IMPORT_DURATION_ALARM is
  // the only warning before a batch times out.
  // The ids sit under the SourceImportConstruct id: GitLabImportErrorsAlarm, ConfluenceImportDurationAlarm.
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
    alarmDescription: `${props.alarmDescription.replace(' failed', '')} call ran over ${IMPORT_DURATION_ALARM.toSeconds()} s of its ${SYNC_TIMING.importerLambdaTimeout.toSeconds()} s timeout, past the worker stop point - the batch may time out next (D-266)`,
  });

  return { fn };
}


// The engine logs 1 line per event (ingestion/core/scope-run.ts) without failing the run, so neither
// the Errors alarm nor the freshness alarm moves: these filters count the lines and page ops.
// RAG_INGEST_HELD_BACK: a document was skipped (not UTF-8, or metadata over the budget). RAG_INGEST_PROJECT_STALE: a
// GitLab project or Confluence space could not be listed after retries; its documents are kept.
export function addLogEventAlarms(scope: Construct, fn: LambdaFunction, opsTopic: ITopic, source: SyncSource): void {
  const common = { topic: opsTopic, logGroup: fn.logGroup, metricNamespace: 'RagIngestion', period: Duration.minutes(5) };
  logEventAlarm(scope, 'HeldBack', {
    ...common,
    event: 'RAG_INGEST_HELD_BACK',
    metricName: `HeldBackDocuments-${source}`,
    alarmDescription: `${source} import held back a document - see RAG_INGEST_HELD_BACK in its log`,
  });
  logEventAlarm(scope, 'StaleProject', {
    ...common,
    event: 'RAG_INGEST_PROJECT_STALE',
    metricName: `StaleProjects-${source}`,
    alarmDescription: `${source} import could not read a project or space - see RAG_INGEST_PROJECT_STALE in its log for which`,
  });
}

// grantSourceLock: each importer may only READ its OWN ownership record, `lock#<source>` (the owner check before
// each write; the acceptance Lambda and ImportSource write it), and its own last complete sync, `source#<source>`.
// It cannot write the last complete sync: only FinaliseResult commits. Never a `lock#*` wildcard, never the whole control
// table: it also holds the Owner's removal `pause` item and the other source's record.
export function grantSourceLock(
  fn: LambdaFunction,
  controlTable: ITable,
  source: SyncSource,
): void {
  // ForAllValues is TRUE for a request with no LeadingKeys at all. The actions always carry keys; the
  // Null condition keeps the grant closed if a key-less action (Scan, PartiQL) is ever added.
  const keys = (leading: string[]) => ({
    'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': leading },
    Null: { 'dynamodb:LeadingKeys': 'false' },
  });
  fn.addToRolePolicy(new PolicyStatement({
    actions: ['dynamodb:GetItem'], resources: [controlTable.tableArn], conditions: keys([`lock#${source}`, `source#${source}`]),
  }));
}
