// IndexSource: 1 JSONata definition with 10 states, after the AWS sample
// "automatic sync for Bedrock Knowledge Bases". Each eligible import sends 1 indexing request (`indexRequest`
// in contracts/sync-protocol.contract.json) to 1 standard SQS queue. 1 Lambda consumer (ingestion/handlers/index-consumer.ts)
// starts 1 execution per request, named `<source>-<import id>`, so a duplicate message starts nothing new.
//
// AcceptIndexRequest takes the import ownership over (index ownership, expiry fixed at this start + 24 h).
// Native states start the job once, save its id on the ownership record (SaveJobIdOnLock, so the next
// scheduled check can read that 1 job) and poll it. FinaliseResult handles every final outcome, the uncertain
// ones included: it commits and releases, releases, or retains ownership for the next scheduled inspection,
// and publishes the freshness metric after a commit, best effort. SaveJobIdOnLock is the machine's only write.
// Tests: infra/constructs/index-machine.test.ts (ASL simulator).
import { ArnFormat, Duration, Stack } from 'aws-cdk-lib';
import { ComparisonOperator, Metric, TreatMissingData } from 'aws-cdk-lib/aws-cloudwatch';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import { Policy, PolicyStatement } from 'aws-cdk-lib/aws-iam';
import type { Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import { SqsEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import {
  Choice,
  Condition,
  DefinitionBody,
  Fail,
  LogLevel,
  QueryLanguage,
  StateMachine,
  StateMachineType,
  Succeed,
  TaskInput,
  Timeout,
  Wait,
  WaitTime,
} from 'aws-cdk-lib/aws-stepfunctions';
import { CallAwsService, LambdaInvoke } from 'aws-cdk-lib/aws-stepfunctions-tasks';
import { Construct } from 'constructs';
import { ingestionFunction } from './ingestion-function.js';
import { opsLogGroup } from './log-retention.js';
import { executionAlarms, opsAlarm } from './ops-alarm.js';
import { scopedName } from '../deployment-name.js';
import { INGESTION_ENV } from '../../contracts/ingestion-env.js';
import { LAST_COMPLETE_SYNC_PK_PREFIX, LOCK_PK_PREFIX } from '../../contracts/runtime-constants.js';
import sourceRecord from '../../contracts/source-record.contract.json' with { type: 'json' };
import {
  ACCEPTANCE_ANSWERS,
  EXECUTION,
  EXECUTION_EXPR,
  INDEX_OUTCOME,
  LAST_COMPLETE_SYNC_METRIC_NAME,
  OWNERS,
  SYNC_METRIC_NAMESPACE,
  contractWord,
  jsonataState,
  notify,
  syncMachineIdentity,
} from './sync-steps.js';
import {
  CONTROL_RETRY,
  DYNAMO_LOCK_RETRY,
  FRESHNESS_ALARM_EVALUATION_PERIODS,
  FRESHNESS_ALARM_PERIOD,
  FRESHNESS_ALARM_WINDOW_HOURS,
  IMPORT_LOCK,
  INDEX_CAPACITY_RETRY,
  INDEX_LOCK,
  SYNC_TIMING,
  TRANSIENT_INDEX_READ_ERRORS,
} from './sync-timing.js';
import { leadingKeysCondition } from './leading-keys.js';

/** FinaliseResult outcomes that end the execution Succeeded (ADR-0022). */
const SUCCESSFUL =
  '(' +
  [
    ...INDEX_OUTCOME.successStatuses.map((s) => `status = '${contractWord(INDEX_OUTCOME.statuses, s)}'`),
    ...INDEX_OUTCOME.successReleasedReasons.map(
      (r) => `(status = '${contractWord(INDEX_OUTCOME.statuses, 'released')}' and reason = '${r}')`,
    ),
  ].join(' or ') +
  ')';

export interface IndexSourceProps {
  readonly knowledgeBaseId: string;
  /** Every configured source and its data source. */
  readonly sources: readonly { readonly name: string; readonly dataSourceId: string }[];
  /** The control table: ownership records and last complete syncs. */
  readonly systemStateTable: ITable;
  readonly opsTopic: ITopic;
}

// The 3 control Lambdas. Measured on dev: the Node.js bundles used 103 to 111 MB of 128 MB.
const CONTROL_MEMORY_MB = 256;

export class IndexSource extends Construct {
  readonly stateMachine: StateMachine;
  readonly queue: Queue;
  /** Acceptance and the scheduled ownership check (`acquireImport`), called by both machines. */
  readonly acceptFn: LambdaFunction;

  constructor(scope: Construct, id: string, props: IndexSourceProps) {
    super(scope, id);
    // Another dev copy in the same account publishes the same metric name; its own namespace keeps the alarms apart.
    const syncNamespace = scopedName(this, SYNC_METRIC_NAMESPACE);
    const { sources, opsTopic: topic, knowledgeBaseId: kbId, systemStateTable } = props;
    if (sources.length === 0) throw new Error('IndexSource needs at least one configured source');
    const kbArn = Stack.of(this).formatArn({ service: 'bedrock', resource: 'knowledge-base', resourceName: kbId });
    const dataSources = JSON.stringify(Object.fromEntries(sources.map((s) => [s.name, s.dataSourceId])));

    // Both Lambdas run 1 complete ListIngestionJobs inspection before a recovery or a release; the scheduled
    // check reads the recorded job (GetIngestionJob) instead when the ownership record names one.
    const listJobs = new PolicyStatement({ actions: ['bedrock:ListIngestionJobs'], resources: [kbArn] });

    const acceptFn = ingestionFunction(this, 'AcceptFn', {
      entryFile: 'accept-index-request.ts',
      memorySize: CONTROL_MEMORY_MB,
      timeout: SYNC_TIMING.shortTaskTimeout,
      environment: {
        [INGESTION_ENV.DATA_SOURCES]: dataSources,
        [INGESTION_ENV.SYSTEM_STATE_TABLE_NAME]: systemStateTable.tableName,
        [INGESTION_ENV.KNOWLEDGE_BASE_ID]: kbId,
        [INGESTION_ENV.IMPORT_OWNERSHIP_SECONDS]: String(IMPORT_LOCK.toSeconds()),
        [INGESTION_ENV.INDEX_OWNERSHIP_SECONDS]: String(INDEX_LOCK.toSeconds()),
        [INGESTION_ENV.DRAIN_SECONDS]: String(SYNC_TIMING.drainWait.toSeconds()),
      },
      logGroup: opsLogGroup(this, 'AcceptLogs'),
    });
    this.acceptFn = acceptFn;
    const finaliseFn = ingestionFunction(this, 'FinaliseFn', {
      entryFile: 'finalise-index.ts',
      memorySize: CONTROL_MEMORY_MB,
      timeout: SYNC_TIMING.shortTaskTimeout,
      environment: {
        [INGESTION_ENV.DATA_SOURCES]: dataSources,
        [INGESTION_ENV.SYSTEM_STATE_TABLE_NAME]: systemStateTable.tableName,
        [INGESTION_ENV.KNOWLEDGE_BASE_ID]: kbId,
        [INGESTION_ENV.METRIC_NAMESPACE]: syncNamespace,
        [INGESTION_ENV.METRIC_NAME]: LAST_COMPLETE_SYNC_METRIC_NAME,
      },
      logGroup: opsLogGroup(this, 'FinaliseLogs'),
    });
    acceptFn.addToRolePolicy(
      new PolicyStatement({
        actions: ['dynamodb:GetItem', 'dynamodb:PutItem'],
        resources: [systemStateTable.tableArn],
        conditions: leadingKeysCondition(sources.map((s) => `${LOCK_PK_PREFIX}${s.name}`)),
      }),
    );
    acceptFn.addToRolePolicy(
      new PolicyStatement({ actions: ['bedrock:ListIngestionJobs', 'bedrock:GetIngestionJob'], resources: [kbArn] }),
    );
    finaliseFn.addToRolePolicy(
      new PolicyStatement({
        actions: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:DeleteItem'],
        resources: [systemStateTable.tableArn],
        conditions: leadingKeysCondition(
          sources.flatMap((s) => [`${LOCK_PK_PREFIX}${s.name}`, `${LAST_COMPLETE_SYNC_PK_PREFIX}${s.name}`]),
        ),
      }),
    );
    finaliseFn.addToRolePolicy(listJobs);
    finaliseFn.addToRolePolicy(
      new PolicyStatement({
        actions: ['cloudwatch:PutMetricData'],
        resources: ['*'],
        conditions: { StringEquals: { 'cloudwatch:namespace': syncNamespace } },
      }),
    );

    // The 1 failure end: 1 email with the source, the error name and the execution.
    const failed = Fail.jsonata(this, 'IndexFailed', {
      error: 'IndexFailed',
      cause: 'See the email from NotifyIndexFailed',
    });
    const notifyFailure = notify(this, 'NotifyIndexFailed', {
      topic,
      subject: 'RAG sync: index failed',
      source: "{% $type($states.input.request.source) = 'string' ? $states.input.request.source : 'unknown' %}",
    });
    notifyFailure.addCatch(failed).next(failed);
    const done = Succeed.jsonata(this, 'Done');
    const assignError = { error: '{% $states.errorOutput.Error %}' };
    const keepInput = '{% $states.input %}';
    const carried = '"request": $states.input.request, "dataSourceId": $states.input.dataSourceId';

    // FinaliseResult: exactly 1 of job, startError or statusError, with the request and this execution.
    const finalise = LambdaInvoke.jsonata(this, 'FinaliseResult', {
      lambdaFunction: finaliseFn,
      payload: TaskInput.fromText(
        "{% $merge([$sift($states.input, function($v, $k) { $k in ['job', 'startError', 'statusError'] }), " +
          `{"request": $states.input.request, "execution": ${EXECUTION_EXPR}}]) %}`,
      ),
      retryOnServiceExceptions: false,
      taskTimeout: Timeout.duration(SYNC_TIMING.shortTaskTimeout),
      outputs: '{% $merge([$states.input, {"outcome": $states.result.Payload}]) %}',
    });
    finalise.addRetry(CONTROL_RETRY);
    finalise.addCatch(notifyFailure, { outputs: keepInput, assign: assignError });

    // The poll: no limit; the 24 h timeout is the bound. A transient read error is retried by the next poll.
    const waitJob = Wait.jsonata(this, 'WaitJob', { time: WaitTime.duration(SYNC_TIMING.pollInterval) });
    const getJob = CallAwsService.jsonata(this, 'GetJob', {
      service: 'bedrockagent',
      action: 'getIngestionJob',
      iamAction: 'bedrock:GetIngestionJob',
      iamResources: [kbArn],
      parameters: {
        KnowledgeBaseId: kbId,
        DataSourceId: '{% $states.input.dataSourceId %}',
        IngestionJobId: '{% $states.input.jobId %}',
      },
      outputs: `{% {${carried}, "jobId": $states.input.jobId, "job": $states.result.IngestionJob} %}`,
      taskTimeout: Timeout.duration(SYNC_TIMING.getJobTimeout),
    });
    getJob.addCatch(waitJob, { errors: TRANSIENT_INDEX_READ_ERRORS, outputs: keepInput });
    getJob.addCatch(finalise, {
      outputs: `{% {${carried}, "jobId": $states.input.jobId, "statusError": $states.errorOutput.Error} %}`,
    });
    waitJob.next(getJob);
    const f = '$states.input.outcome';
    const finished = Choice.jsonata(this, 'CheckJobAndOutcome')
      .when(Condition.jsonata(`{% $exists(${f}) and ${f}.${SUCCESSFUL} %}`), done)
      .when(Condition.jsonata(`{% $exists(${f}) %}`), notifyFailure, {
        assign: { error: `{% $type(${f}.reason) = 'string' ? ${f}.reason : $string(${f}.status) %}` },
      })
      .when(
        Condition.jsonata(
          "{% $exists($states.input.job) and $states.input.job.Status in ['COMPLETE', 'FAILED', 'STOPPED'] %}",
        ),
        finalise,
      )
      .otherwise(waitJob);
    getJob.next(finished);
    finalise.next(finished);

    // The 1 start: idempotent per execution (client token). Only refusals that prove no job started are
    // retried; any other error goes to FinaliseResult, which releases or retains (never starts again).
    const startJob = CallAwsService.jsonata(this, 'StartIngestionJob', {
      service: 'bedrockagent',
      action: 'startIngestionJob',
      iamAction: 'bedrock:StartIngestionJob',
      iamResources: [kbArn],
      parameters: {
        KnowledgeBaseId: kbId,
        DataSourceId: '{% $states.input.dataSourceId %}',
        ClientToken: "{% $hash($states.context.Execution.Name, 'SHA-256') %}",
        Description: '{% $states.context.Execution.Name %}',
      },
      outputs: `{% {${carried}, "jobId": $states.result.IngestionJob.IngestionJobId} %}`,
      taskTimeout: Timeout.duration(SYNC_TIMING.getJobTimeout),
    });
    startJob.addRetry(INDEX_CAPACITY_RETRY);
    startJob.addCatch(finalise, { outputs: `{% {${carried}, "startError": $states.errorOutput.Error} %}` });

    // SaveJobIdOnLock (owner decision): the job id on the ownership record, only while this execution
    // owns it. Any error but throttling ends in the email with ownership kept; the next schedule inspects.
    const recordJob = jsonataState(this, 'SaveJobIdOnLock', {
      Type: 'Task',
      Resource: 'arn:aws:states:::dynamodb:updateItem',
      Arguments: {
        TableName: systemStateTable.tableName,
        Key: { pk: { S: `{% '${LOCK_PK_PREFIX}' & $states.input.request.source %}` } },
        UpdateExpression: 'SET indexJobId = :job',
        ConditionExpression: sourceRecord.lock.conditions.release,
        ExpressionAttributeValues: {
          ':me': { S: `{% '${OWNERS.indexPrefix}' & $states.context.Execution.Name %}` },
          ':job': { S: '{% $states.input.jobId %}' },
        },
      },
      Output: keepInput,
      TimeoutSeconds: SYNC_TIMING.shortTaskTimeout.toSeconds(),
    });
    recordJob.addRetry(DYNAMO_LOCK_RETRY);
    recordJob.addCatch(notifyFailure, { outputs: keepInput, assign: assignError });
    startJob.next(recordJob);
    recordJob.next(waitJob);

    const accept = LambdaInvoke.jsonata(this, 'AcceptIndexRequest', {
      lambdaFunction: acceptFn,
      payload: TaskInput.fromObject({
        action: 'acceptIndexRequest',
        request: '{% $states.input.request %}',
        execution: EXECUTION,
      }),
      retryOnServiceExceptions: false,
      taskTimeout: Timeout.duration(SYNC_TIMING.shortTaskTimeout),
      outputs: `{% {"request": $states.input.request, "dataSourceId": $states.result.Payload.${contractWord(ACCEPTANCE_ANSWERS.acceptIndexRequest.keys, 'dataSourceId')}} %}`,
    });
    accept.addRetry(CONTROL_RETRY);
    accept.addCatch(notifyFailure, { outputs: keepInput, assign: assignError });
    accept.next(startJob);

    this.stateMachine = new StateMachine(this, 'Machine', {
      ...syncMachineIdentity(this, 'index-source'),
      stateMachineType: StateMachineType.STANDARD,
      queryLanguage: QueryLanguage.JSONATA,
      definitionBody: DefinitionBody.fromChainable(accept),
      timeout: SYNC_TIMING.indexTimeout, // a backstop only
      logs: { destination: opsLogGroup(this, 'Logs'), level: LogLevel.ERROR },
    });
    executionAlarms(this, this.stateMachine, topic, 'IndexSource');
    this.stateMachine.addToRolePolicy(
      new PolicyStatement({
        actions: ['dynamodb:UpdateItem'],
        resources: [systemStateTable.tableArn],
        conditions: leadingKeysCondition(sources.map((s) => `${LOCK_PK_PREFIX}${s.name}`)),
      }),
    );

    // The AWS sample's buffer: a standard SQS queue -> Lambda, with a DLQ after 5 receives.
    const deadLetterQueue = new Queue(this, 'Dlq', { retentionPeriod: Duration.days(14), enforceSSL: true });
    this.queue = new Queue(this, 'Requests', {
      retentionPeriod: Duration.days(14),
      enforceSSL: true,
      visibilityTimeout: SYNC_TIMING.queueVisibility,
      deadLetterQueue: { queue: deadLetterQueue, maxReceiveCount: SYNC_TIMING.maxReceiveCount },
    });
    const consumer = ingestionFunction(this, 'Consumer', {
      entryFile: 'index-consumer.ts',
      memorySize: CONTROL_MEMORY_MB,
      timeout: SYNC_TIMING.consumerTimeout,
      environment: { [INGESTION_ENV.STATE_MACHINE_ARN]: this.stateMachine.stateMachineArn },
      logGroup: opsLogGroup(this, 'ConsumerLogs'),
    });
    consumer.addEventSource(new SqsEventSource(this.queue, { batchSize: 1 }));
    this.stateMachine.grantStartExecution(consumer);
    this.stateMachine.grantExecution(consumer, 'states:DescribeExecution'); // compare a duplicate's input
    // The consumer runs on every message, so a message waiting over 1 h means it stopped working (not a DLQ case).
    opsAlarm(this, 'QueueAgeAlarm', {
      topic,
      metric: this.queue.metricApproximateAgeOfOldestMessage({ period: Duration.minutes(5), statistic: 'Maximum' }),
      threshold: Duration.hours(1).toSeconds(),
      alarmDescription:
        'An index request has waited over 1 h in the sync queue - the consumer is not starting IndexSource',
    });
    opsAlarm(this, 'DlqAlarm', {
      topic,
      metric: deadLetterQueue.metricApproximateNumberOfMessagesVisible({
        period: Duration.minutes(5),
        statistic: 'Maximum',
      }),
      threshold: 1,
      alarmDescription: 'An index request reached the sync DLQ - no indexing ran for that import (RUNBOOK: replay)',
    });

    // The freshness alarm per source watches the heartbeat's SILENCE. BREACHING is load-bearing:
    // the metric is published only after a commit.
    for (const { name } of sources) {
      opsAlarm(this, `SourceFreshnessAlarm-${name}`, {
        topic,
        metric: new Metric({
          namespace: syncNamespace,
          metricName: LAST_COMPLETE_SYNC_METRIC_NAME,
          dimensionsMap: { Source: name },
          statistic: 'Sum',
          period: FRESHNESS_ALARM_PERIOD,
        }),
        threshold: 1,
        comparisonOperator: ComparisonOperator.LESS_THAN_THRESHOLD,
        evaluationPeriods: FRESHNESS_ALARM_EVALUATION_PERIODS,
        treatMissingData: TreatMissingData.BREACHING,
        alarmDescription:
          `No verified ${name} last complete sync for ${FRESHNESS_ALARM_WINDOW_HOURS}h - /query still answers, and reports ` +
          'the index stale once it passes indexWarnAfterHours (D-75). Covers a failed, held, incomplete, interrupted or ' +
          'repeatedly skipped sync AND a schedule that never fired.',
      });
    }
  }

  /**
   * The scheduled ownership check reads the holder execution's status. A separate policy: both
   * machine roles invoke AcceptFn, so a grant in its default policy would make a dependency cycle.
   */
  grantOwnershipInspection(machines: readonly StateMachine[]): void {
    const stack = Stack.of(this);
    new Policy(this, 'OwnershipInspection', {
      roles: [this.acceptFn.role!],
      statements: [
        new PolicyStatement({
          actions: ['states:DescribeExecution'],
          resources: machines.map((m) =>
            stack.formatArn({
              service: 'states',
              resource: 'execution',
              resourceName: `${m.stateMachineName}:*`,
              arnFormat: ArnFormat.COLON_RESOURCE_NAME,
            }),
          ),
        }),
      ],
    });
  }
}
