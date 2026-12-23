// ImportSource (ADR-0022): 1 JSONata definition with 15 top-level states; 1 EventBridge
// Scheduler schedule per source starts 1 execution with input `{"source": "<name>"}`. No execution waits for
// another source. An eligible import sends 1 indexing request to IndexSource's SQS queue.
// Tests: tests/architecture/sync-machines.architecture.test.ts (paths, in the ASL simulator),
// tests/architecture/sync-cadence.architecture.test.ts (schedules), tests/architecture/sync-alarms.architecture.test.ts.
//
// Path rules:
// - SelectSource reads the source's configuration from the definition; an unknown source fails there,
//   before any call.
// - AcquireSourceLock is the scheduled ownership check: the acceptance Lambda acquires ownership for this
//   execution (expiry fixed at the execution start + 12 h + 30 min) or answers false, and the run skips.
// - Cleanup runs only after a clean Map: ImportSafe? sends any `unsafe` child to the failure path first.
//   A cleanup that ends `done` with deferred scopes (`deferred > 0`) also fails, as CleanupDeferred, so no
//   indexing request goes while a removed scope is still in the corpus.
// - ReleaseSourceLock happens at once only where no importer call can still run. After an unsafe item, deferred
//   cleanup or a failed Map Run, MarkLockDraining refuses every later owner check and the path waits `drainWait`.
//   If MarkLockDraining fails, the path keeps ownership and emails; the next schedule recovers after expiry + drain.
// - A successful request keeps ownership for IndexSource's acceptance (the queue handoff allowance).
// - A request whose send result is unknown is followed by a release. A request that did arrive is then
//   refused by IndexSource's acceptance (owner condition), so no indexing runs on a released record.
import { Duration, Stack, TimeZone } from 'aws-cdk-lib';
import { Policy, PolicyStatement, Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import type { IFunction } from 'aws-cdk-lib/aws-lambda';
import { Schedule, ScheduleExpression, ScheduleTargetInput, TimeWindow } from 'aws-cdk-lib/aws-scheduler';
import { StepFunctionsStartExecution } from 'aws-cdk-lib/aws-scheduler-targets';
import { Queue, type IQueue } from 'aws-cdk-lib/aws-sqs';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import {
  Choice,
  Condition,
  DefinitionBody,
  DistributedMap,
  Fail,
  LogLevel,
  Pass,
  ProvideItems,
  QueryLanguage,
  StateMachine,
  StateMachineType,
  Succeed,
  Wait,
  WaitTime,
} from 'aws-cdk-lib/aws-stepfunctions';
import { LambdaInvoke, SqsSendMessage } from 'aws-cdk-lib/aws-stepfunctions-tasks';
import { TaskInput, Timeout } from 'aws-cdk-lib/aws-stepfunctions';
import { Construct } from 'constructs';
import sourceRecord from '../../contracts/source-record.contract.json' with { type: 'json' };
import { opsLogGroup } from './log-retention.js';
import { executionAlarms, opsAlarm } from './ops-alarm.js';
import { buildImportProcessor } from './import-batch-steps.js';
import {
  ACCEPTANCE_ANSWERS,
  CLEANUP_ANSWER,
  contractWord,
  EXECUTION,
  IMPORT_OWNER,
  INDEX_REQUEST,
  ISO_SECONDS,
  jsonataState,
  notify,
  syncMachineIdentity,
} from './sync-steps.js';
import {
  checkImportPayload,
  CONTROL_RETRY,
  DYNAMO_LOCK_RETRY,
  IMPORT_THROTTLE_RETRY,
  SEND_RETRY,
  SYNC_SCHEDULE_EXPRESSION,
  SYNC_TIMING,
} from './sync-timing.js';
import type { SourceImportSettings } from '../source-import-settings.js';
import { LOCK_PK_PREFIX, type SyncSource } from '../../contracts/runtime-constants.js';
import { leadingKeysCondition } from './leading-keys.js';

interface ImportSourceProps {
  /** 1 entry per configured source. */
  readonly sources: readonly {
    readonly source: SyncSource;
    readonly importFn: IFunction;
    readonly cleanupFn: IFunction;
    /** The allowlist: 1 Map item (1 child execution) per GitLab project or Confluence space. */
    readonly projectsOrSpaces: readonly string[];
    readonly settings: SourceImportSettings;
  }[];
  readonly topic: ITopic;
  /** IndexSource's request queue. */
  readonly requestQueue: IQueue;
  /** Holds the `lock#<source>` ownership records. */
  readonly systemStateTable: ITable;
  /** IndexSource's acceptance Lambda: its `acquireImport` action is the scheduled ownership check. */
  readonly acceptFn: IFunction;
  /** Off while dev uses the source mock or the credentials are not real (context `syncSchedulesEnabled`). */
  readonly schedulesEnabled: boolean;
}

const RELEASE_CONDITION = sourceRecord.lock.conditions.release;
const LOCK_KEY = { pk: { S: `{% '${LOCK_PK_PREFIX}' & $states.input.source %}` } };
const RESULTS = '$states.input.results';
const CLEANUP = '$states.input.cleanup';
const [MORE, DONE] = ['more', 'done'].map((w) => contractWord(CLEANUP_ANSWER.statuses, w));
const ACQUIRED = contractWord(ACCEPTANCE_ANSWERS.acquireImport.keys, 'acquired');
const isCount = (v: string) => `($type(${v}) = 'number' and ${v} >= 0 and ${v} = $floor(${v}))`;
/** Every child answered (complete or failed, ADR-0022 child contract) and cleanup finished with nothing deferred. */
const VALID =
  `$type(${RESULTS}) = 'array' and $count(${RESULTS}) > 0 and ${CLEANUP}.status = '${DONE}' and ${isCount(`${CLEANUP}.deferred`)}` +
  ` and ${CLEANUP}.deferred = 0` +
  ` and $count(${RESULTS}[status != 'complete' and status != 'failed']) = 0`;
const LISTING = "(status = 'failed' and error = 'ListingUnavailable')";
/** Unreadable projects or spaces are excluded, so the import stays complete but becomes partial. */
const IMPORT_COMPLETE = `$count(${RESULTS}[status = 'complete' or ${LISTING}]) = $count(${RESULTS})`;
const PARTIAL = `$count(${RESULTS}[(status = 'complete' and partial = true) or ${LISTING}]) > 0`;
/** Every item unreadable is a source outage, not a partial import. */
const ALL_UNREADABLE = `$count(${RESULTS}[${LISTING}]) = $count(${RESULTS})`;

export class ImportSource extends Construct {
  readonly stateMachine: StateMachine;

  constructor(scope: Construct, id: string, props: ImportSourceProps) {
    super(scope, id);
    const { sources, topic, requestQueue, systemStateTable, acceptFn } = props;

    // Ends and the 1 failure email.
    const importFailed = Fail.jsonata(this, 'ImportFailed', { error: 'ImportFailed' });
    const skipped = Succeed.jsonata(this, 'Skipped');
    const requestSent = Succeed.jsonata(this, 'RequestSent');
    const notifyFailure = notify(this, 'NotifyImportFailed', {
      topic,
      subject: 'ask-hiba sync: import failed',
      source: '{% $states.input.source %}',
    });
    notifyFailure.addCatch(importFailed).next(importFailed);
    const keepInput = '{% $states.input %}';
    const assignError = { error: '{% $states.errorOutput.Error %}' };

    // Native release on the owner condition. A record that another owner holds is left alone; the email still goes.
    const release = jsonataState(this, 'ReleaseSourceLock', {
      Type: 'Task',
      Resource: 'arn:aws:states:::dynamodb:deleteItem',
      Arguments: {
        TableName: systemStateTable.tableName,
        Key: LOCK_KEY,
        ConditionExpression: RELEASE_CONDITION,
        ExpressionAttributeValues: { ':me': { S: IMPORT_OWNER } },
      },
      Output: keepInput,
      TimeoutSeconds: SYNC_TIMING.shortTaskTimeout.toSeconds(),
    });
    release.addRetry(DYNAMO_LOCK_RETRY);
    release.addCatch(notifyFailure, { errors: ['DynamoDB.ConditionalCheckFailedException'], outputs: keepInput });
    // Every route here has set `$error`: the email keeps it and adds that ReleaseSourceLock failed (ADR-0022).
    release.addCatch(notifyFailure, {
      outputs: keepInput,
      assign: {
        error:
          "{% $error & ' (ReleaseSourceLock failed with ' & $states.errorOutput.Error & ': the source lock may still be held)' %}",
      },
    });
    release.next(notifyFailure);

    // A call that may still write: refuse every later owner check, then outlast 1 importer call.
    const drain = Wait.jsonata(this, 'WaitForDrain', { time: WaitTime.duration(SYNC_TIMING.drainWait) });
    drain.next(release);
    const markDraining = jsonataState(this, 'MarkLockDraining', {
      Type: 'Task',
      Resource: 'arn:aws:states:::dynamodb:updateItem',
      Arguments: {
        TableName: systemStateTable.tableName,
        Key: LOCK_KEY,
        UpdateExpression: 'SET draining = :true, drainUntil = :until',
        ConditionExpression: RELEASE_CONDITION,
        ExpressionAttributeValues: {
          ':me': { S: IMPORT_OWNER },
          ':true': { BOOL: true },
          ':until': {
            S: `{% $fromMillis($toMillis($now()) + ${SYNC_TIMING.drainWait.toMilliseconds()}, ${ISO_SECONDS}) %}`,
          },
        },
      },
      Output: keepInput,
      TimeoutSeconds: SYNC_TIMING.shortTaskTimeout.toSeconds(),
    });
    markDraining.addRetry(DYNAMO_LOCK_RETRY);
    // Not marked: a wait would fence no importer call that starts late, so keep ownership and email; the next
    // schedule recovers it after its expiry and the drain allowance (owner decision).
    // The email keeps the original error and adds that MarkLockDraining failed (`opsAlertMessage` has no extra key).
    markDraining.addCatch(notifyFailure, {
      outputs: keepInput,
      assign: {
        error: `{% $error & ' (MarkLockDraining failed with ' & $states.errorOutput.Error & ': the source lock stays held until its expiry plus ${SYNC_TIMING.drainWait.toSeconds()} s)' %}`,
      },
    });
    markDraining.next(drain);

    // The indexing request (`indexRequest`, 5 keys): sent once, after every item and cleanup. A retry sends
    // the same body; the consumer's fixed run name makes a duplicate harmless.
    const body: Record<string, string> = {
      source: '{% $states.input.source %}',
      importId: '{% $states.context.Execution.Name %}',
      snapshotCapturedAt: `{% $fromMillis($toMillis($states.context.Execution.StartTime), ${ISO_SECONDS}) %}`,
      importComplete: `{% ${IMPORT_COMPLETE} %}`,
      partial: `{% ${PARTIAL} %}`,
    };
    if (Object.keys(body).join() !== INDEX_REQUEST.keys.join())
      throw new Error('the indexing request does not match the contract keys');
    const sendRequest = SqsSendMessage.jsonata(this, 'SendIndexRequest', {
      queue: requestQueue,
      messageBody: TaskInput.fromObject(body),
      outputs: keepInput,
    });
    sendRequest.addRetry(SEND_RETRY);
    sendRequest.addCatch(release, { outputs: keepInput, assign: assignError }); // every call has returned: no drain
    sendRequest.next(requestSent);

    // Cleanup of removed projects or spaces, after the Map, under ownership, before the request. It continues on
    // `more` with no round cap: the execution-history quota is the backstop, and saved progress survives.
    const cleanup = jsonataState(this, 'CleanupRemovedContent', {
      Type: 'Task',
      Resource: 'arn:aws:states:::lambda:invoke',
      Arguments: {
        FunctionName: '{% $states.input.cleanupArn %}',
        Payload: { source: '{% $states.input.source %}', owner: IMPORT_OWNER },
      },
      TimeoutSeconds: SYNC_TIMING.importBatchTaskTimeout.toSeconds(),
      Output: '{% $merge([$states.input, {"cleanup": $states.result.Payload}]) %}',
    });
    cleanup.addRetry(IMPORT_THROTTLE_RETRY);
    cleanup.addCatch(markDraining, { outputs: keepInput, assign: assignError });
    // CheckCleanupAndResults asks 4 things in order: does cleanup have more to do (call it again); did cleanup
    // finish with a removed scope deferred (CleanupDeferred, drain); are the results valid (VALID: a non-empty array,
    // every child `complete` or `failed`, cleanup `done` with 0 deferred) and not all unreadable (send the request);
    // otherwise release with ListingUnavailable (valid, all unreadable) or InvalidImportResult (anything else).
    const result = Choice.jsonata(this, 'CheckCleanupAndResults', {
      // The Default path: a malformed result, or every project or space unreadable.
      assign: { error: `{% ${VALID} and ${ALL_UNREADABLE} ? 'ListingUnavailable' : 'InvalidImportResult' %}` },
    })
      .when(Condition.jsonata(`{% ${CLEANUP}.status = '${MORE}' %}`), cleanup)
      // Done, but a removed scope is deferred: it is still in the corpus, so no indexing request.
      .when(
        Condition.jsonata(
          `{% ${CLEANUP}.status = '${DONE}' and ${isCount(`${CLEANUP}.deferred`)} and ${CLEANUP}.deferred > 0 %}`,
        ),
        markDraining,
        {
          assign: { error: 'CleanupDeferred' },
        },
      )
      .when(Condition.jsonata(`{% ${VALID} and $not(${ALL_UNREADABLE}) %}`), sendRequest)
      .otherwise(release);
    cleanup.next(result);

    // 1 Distributed Map item per project or space: each runs as its own Standard child execution with its own
    // history. MaxConcurrency comes from the source configuration. A child never fails on an importer error; a
    // failed Map Run may leave children running, so that path marks draining and drains first.
    const importItems = DistributedMap.jsonata(this, 'ImportProjectsOrSpaces', {
      items: ProvideItems.jsonata('{% $states.input.projectsOrSpaces %}'),
      itemSelector: {
        functionArn: '{% $states.input.functionArn %}',
        source: '{% $states.input.source %}',
        projectOrSpace: '{% $states.context.Map.Item.Value %}',
        owner: IMPORT_OWNER,
      },
      mapExecutionType: StateMachineType.STANDARD,
      jsonataMaxConcurrency: '{% $states.input.concurrency %}',
      label: 'ImportProjectsOrSpaces',
      // Drop the list: each result names its item, so the state data carries the names once (STATE_DATA_LIMIT_BYTES).
      outputs:
        '{% $merge([$sift($states.input, function($v, $k) { $k != "projectsOrSpaces" }), {"results": $states.result}]) %}',
    }).itemProcessor(buildImportProcessor(this));
    importItems.addCatch(markDraining, { outputs: keepInput, assign: assignError });
    // Cleanup runs only after a clean Map: any `unsafe` child (a write that may still run, or a scope or lock error)
    // goes to the failure path and cleanup does not run. Any other result shape is validated after cleanup.
    const mapClean = Choice.jsonata(this, 'ImportSafe?')
      .when(
        Condition.jsonata(`{% $type(${RESULTS}) = 'array' and $count(${RESULTS}[status = 'unsafe']) > 0 %}`),
        markDraining,
        {
          assign: { error: `{% ${RESULTS}[status = 'unsafe'][0].error %}` },
        },
      )
      .otherwise(cleanup);
    importItems.next(mapClean);

    // The scheduled ownership check (ADR-0022): acquire, or skip this schedule without an email.
    const acquire = LambdaInvoke.jsonata(this, 'AcquireSourceLock', {
      lambdaFunction: acceptFn,
      payload: TaskInput.fromObject({
        action: 'acquireImport',
        source: '{% $states.input.source %}',
        execution: EXECUTION,
      }),
      retryOnServiceExceptions: false,
      taskTimeout: Timeout.duration(SYNC_TIMING.shortTaskTimeout),
      outputs: `{% $merge([$states.input, {"${ACQUIRED}": $states.result.Payload.${ACQUIRED}}]) %}`,
    });
    acquire.addRetry(CONTROL_RETRY);
    // An earlier attempt may have written the record: release (owner condition), no drain, email.
    acquire.addCatch(release, { outputs: keepInput, assign: assignError });
    acquire.next(
      Choice.jsonata(this, 'SourceLockAcquired?')
        .when(Condition.jsonata(`{% $states.input.${ACQUIRED} = true %}`), importItems)
        .otherwise(skipped),
    );

    // SelectSource: the configuration of each source is fixed at synth. An unknown source has no entry,
    // so the lookup is undefined and the state fails with States.QueryEvaluationError before any call.
    const config: Record<string, unknown> = {};
    for (const { source: name, importFn, cleanupFn, projectsOrSpaces, settings } of sources) {
      checkImportPayload(name, projectsOrSpaces);
      config[name] = {
        source: name,
        functionArn: importFn.functionArn,
        cleanupArn: cleanupFn.functionArn,
        projectsOrSpaces: [...projectsOrSpaces],
        concurrency: settings.concurrency,
      };
    }
    const select = Pass.jsonata(this, 'SelectSource', {
      outputs: `{% $lookup(${JSON.stringify(config)}, $states.input.source) %}`,
    });
    select.next(acquire);

    this.stateMachine = new StateMachine(this, 'Machine', {
      ...syncMachineIdentity(this, 'import-source'),
      queryLanguage: QueryLanguage.JSONATA,
      definitionBody: DefinitionBody.fromChainable(select),
      timeout: SYNC_TIMING.importTimeout,
      logs: { destination: opsLogGroup(this, 'Logs'), level: LogLevel.ERROR },
    });
    // Owner decision: redrive is denied. CDK adds an Allow for states:RedriveExecution to the Distributed Map
    // policy and has no option to skip it, so drop that 1 statement (the Start, Describe and Stop grants stay).
    const mapPolicy = this.stateMachine.node.findChild('DistributedMapPolicy') as Policy;
    const mapStatements = (mapPolicy.document as unknown as { statements: PolicyStatement[] }).statements;
    mapStatements.splice(
      0,
      mapStatements.length,
      ...mapStatements.filter((s) => !s.actions.includes('states:RedriveExecution')),
    );
    // Each execution calls its own importer and cleanup by ARN, so the grant names every one.
    this.stateMachine.addToRolePolicy(
      new PolicyStatement({
        actions: ['lambda:InvokeFunction'],
        resources: sources.flatMap((s) => [s.importFn.functionArn, s.cleanupFn.functionArn]),
      }),
    );
    // The ownership records only.
    this.stateMachine.addToRolePolicy(
      new PolicyStatement({
        actions: ['dynamodb:UpdateItem', 'dynamodb:DeleteItem'],
        resources: [systemStateTable.tableArn],
        conditions: leadingKeysCondition(sources.map((s) => `${LOCK_PK_PREFIX}${s.source}`)),
      }),
    );
    executionAlarms(this, this.stateMachine, topic, 'ImportSource');

    // 1 EventBridge Scheduler schedule per source, UTC, flexible window off, 2 retries inside 1 h,
    // then the DLQ. Scheduler sends to the DLQ with the schedule's execution role. If Scheduler cannot
    // start the machine, no execution exists to fail: the DLQ alarm is the only signal.
    const dlq = new Queue(this, 'ScheduleDlq', { retentionPeriod: Duration.days(14), enforceSSL: true });
    const role = new Role(this, 'ScheduleRole', {
      // Confused-deputy guard: only schedules of this account may assume the role.
      assumedBy: new ServicePrincipal('scheduler.amazonaws.com', {
        conditions: { StringEquals: { 'aws:SourceAccount': Stack.of(this).account } },
      }),
    });
    for (const { source: name } of sources) {
      // The target grants the role states:StartExecution on the machine and sqs:SendMessage on the DLQ.
      const schedule = new Schedule(this, `Schedule-${name}`, {
        schedule: ScheduleExpression.expression(SYNC_SCHEDULE_EXPRESSION, TimeZone.of('UTC')),
        timeWindow: TimeWindow.off(),
        enabled: props.schedulesEnabled,
        target: new StepFunctionsStartExecution(this.stateMachine, {
          role,
          input: ScheduleTargetInput.fromObject({ source: name }),
          retryAttempts: 2,
          maxEventAge: Duration.hours(1),
          deadLetterQueue: dlq,
        }),
      });
      schedule.node.addDependency(role); // the role's policy exists before the first run
    }
    opsAlarm(this, 'ScheduleDlqAlarm', {
      topic,
      metric: dlq.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5), statistic: 'Maximum' }),
      threshold: 1,
      alarmDescription: 'EventBridge Scheduler could not start ImportSource - events in the sync schedule DLQ',
    });
  }
}
