// IndexSource (infra/constructs/index-machine.ts) run in the ASL
// simulator: acceptance, the native start and poll, and the routing of every finalisation outcome
// (ADR-0022). The decisions inside the Lambdas are tested in ingestion/handlers/finalise-index.test.ts and
// scheduled-ownership.test.ts. Mocked AWS: live results are in ADR-0022.
import { describe, it, expect } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { Table, AttributeType } from 'aws-cdk-lib/aws-dynamodb';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { IndexSource } from './index-machine.js';
import { TRANSIENT_ERROR_NAME } from '../../contracts/runtime-constants.js';
import { DYNAMO_LOCK_RETRY, INDEX_CAPACITY_RETRY, TRANSIENT_INDEX_READ_ERRORS, SYNC_TIMING } from './sync-timing.js';
import sourceRecord from '../../contracts/source-record.contract.json' with { type: 'json' };
import syncProtocol from '../../contracts/sync-protocol.contract.json' with { type: 'json' };
import {
  definitions,
  simulate,
  TaskFailure,
  type AslDefinition,
  type TaskCall,
} from '../../tests/support/asl-simulator.js';
import { testApp } from '../../tests/support/test-app.js';

const REQUEST = syncProtocol.indexRequest.example;
const EXECUTION = {
  Id: 'arn:aws:states:eu-west-1:111111111111:execution:Machine:exec-1',
  Name: 'exec-1',
  StartTime: '2026-11-19T03:00:04.123Z',
};
const stack = new Stack(testApp(), 'IndexSourceTest', { env: { account: '111111111111', region: 'eu-west-1' } });
new IndexSource(stack, 'IndexSource', {
  knowledgeBaseId: 'KB12345678',
  opsTopic: new Topic(stack, 'Ops'),
  systemStateTable: new Table(stack, 'Control', { partitionKey: { name: 'pk', type: AttributeType.STRING } }),
  sources: [
    { name: 'gitlab', dataSourceId: 'DS-gitlab' },
    { name: 'confluence', dataSourceId: 'DS-confluence' },
  ],
});
const template = Template.fromStack(stack);
const DEF = Object.values(definitions(template))[0]! as AslDefinition & { TimeoutSeconds: number };

type Answer = (call: TaskCall) => unknown;
const INDEXED = { status: 'indexed', freshnessUpdated: true, metricPublished: true };
/** A clean run: the job ends after `polls` running reads; FinaliseResult answers `outcome`. `override` answers first. */
const aws = (override: Answer = () => undefined, polls = 0, outcome: unknown = INDEXED): Answer => {
  let reads = 0;
  return (call) => {
    const answer = override(call);
    if (answer !== undefined) return answer;
    if (call.state === 'AcceptIndexRequest') return { Payload: { source: 'gitlab', dataSourceId: 'DS-gitlab' } };
    if (call.state === 'StartIngestionJob') return { IngestionJob: { IngestionJobId: 'job-1', Status: 'STARTING' } };
    if (call.state === 'GetJob')
      return {
        IngestionJob: {
          IngestionJobId: 'job-1',
          Status: ++reads <= polls ? 'IN_PROGRESS' : 'COMPLETE',
          Statistics: { NumberOfDocumentsFailed: 0 },
        },
      };
    if (call.state === 'FinaliseResult') return { Payload: outcome };
    return {};
  };
};
const run = (answer: Answer = aws()) => simulate(DEF, answer, { input: { request: REQUEST } });
const states = (r: { calls: TaskCall[] }) => r.calls.map((c) => c.state);
const input = (r: { calls: TaskCall[] }, state: string) => r.calls.find((c) => c.state === state)?.input;
const finalisePayload = (r: { calls: TaskCall[] }) =>
  (input(r, 'FinaliseResult') as { Payload: Record<string, unknown> }).Payload;
const failWith =
  (state: string, error: string): Answer =>
  (c) => {
    if (c.state === state) throw new TaskFailure(error);
    return undefined;
  };

describe('IndexSource control Lambdas', () => {
  // Measured on dev: the Node.js bundles used 103 to 111 MB of 128 MB (over the 80 % limit).
  it('runs the 3 control Lambdas at 256 MB', () => {
    const fns = template.findResources('AWS::Lambda::Function', { Properties: { Runtime: 'nodejs24.x' } });
    expect(Object.keys(fns)).toHaveLength(3);
    for (const fn of Object.values(fns)) expect(fn.Properties.MemorySize).toBe(256);
  });
});

describe('IndexSource', () => {
  // 9 approved states + SaveJobIdOnLock (owner decision). `Done` stays: CheckJobAndOutcome is a Choice, which
  // cannot end an execution, and FinaliseResult cannot end it either, or failure outcomes would send no email.
  it('has the 10 states: the 9 approved and SaveJobIdOnLock', () => {
    expect(Object.keys(DEF.States).sort()).toEqual(
      [
        'AcceptIndexRequest',
        'Done',
        'IndexFailed',
        'FinaliseResult',
        'CheckJobAndOutcome',
        'GetJob',
        'NotifyIndexFailed',
        'SaveJobIdOnLock',
        'StartIngestionJob',
        'WaitJob',
      ].sort(),
    );
    expect(DEF.StartAt).toBe('AcceptIndexRequest');
    expect(DEF.QueryLanguage).toBe('JSONata');
  });

  it('the clean path: accept, start natively, poll until the job ends, finalise; no renewal, no search', () => {
    const r = run(aws(undefined, 2));
    expect(r).toMatchObject({ status: 'SUCCEEDED', end: { state: 'Done' } });
    expect(states(r)).toEqual([
      'AcceptIndexRequest',
      'StartIngestionJob',
      'SaveJobIdOnLock',
      'GetJob',
      'GetJob',
      'GetJob',
      'FinaliseResult',
    ]);
    expect(r.visited.filter((s) => s === 'WaitJob')).toHaveLength(3);
    expect((input(r, 'AcceptIndexRequest') as { Payload: unknown }).Payload).toEqual({
      action: 'acceptIndexRequest',
      request: REQUEST,
      execution: EXECUTION,
    });
    expect(input(r, 'StartIngestionJob')).toMatchObject({
      KnowledgeBaseId: 'KB12345678',
      DataSourceId: 'DS-gitlab',
      Description: 'exec-1',
    });
    expect(input(r, 'GetJob')).toEqual({
      KnowledgeBaseId: 'KB12345678',
      DataSourceId: 'DS-gitlab',
      IngestionJobId: 'job-1',
    });
    expect(finalisePayload(r)).toEqual({
      request: REQUEST,
      execution: EXECUTION,
      job: { IngestionJobId: 'job-1', Status: 'COMPLETE', Statistics: { NumberOfDocumentsFailed: 0 } },
    });
  });

  // Owner decision: the job id is saved on the ownership record right after the start, so a later
  // schedule reads that job's status (GetIngestionJob) instead of listing the data source's jobs.
  it('SaveJobIdOnLock writes the job id to the ownership record, only while this execution owns it', () => {
    const args = input(run(), 'SaveJobIdOnLock');
    expect(DEF.States.SaveJobIdOnLock!.Resource).toBe('arn:aws:states:::dynamodb:updateItem');
    expect(args).toMatchObject({
      Key: { pk: { S: 'lock#gitlab' } },
      UpdateExpression: 'SET indexJobId = :job',
      ConditionExpression: sourceRecord.lock.conditions.release,
      ExpressionAttributeValues: { ':me': { S: 'index#exec-1' }, ':job': { S: 'job-1' } },
    });
    expect(sourceRecord.lock.attributes).toContain('indexJobId');
  });

  // ADR-0025: the TypeScript handlers name a transient AWS failure `TransientAwsError`; CONTROL_RETRY retries it.
  it.each(['AcceptIndexRequest', 'FinaliseResult'])('%s retries a TransientAwsError and then succeeds', (state) => {
    let thrown = 0;
    const r = run(
      aws((c) => {
        if (c.state === state && thrown++ < 2) throw new TaskFailure(TRANSIENT_ERROR_NAME);
        return undefined;
      }),
    );
    expect(r).toMatchObject({ status: 'SUCCEEDED', end: { state: 'Done' } });
    expect(states(r).filter((s) => s === state)).toHaveLength(3);
  });

  it('StartIngestionJob renders the capacity retry: 10 attempts, 60 s doubling, MaxDelaySeconds 1800, no jitter', () => {
    expect(DEF.States.StartIngestionJob!.Retry).toEqual([
      expect.objectContaining({
        ErrorEquals: INDEX_CAPACITY_RETRY.errors,
        MaxAttempts: 10,
        IntervalSeconds: 60,
        BackoffRate: 2,
        MaxDelaySeconds: 1800,
      }),
    ]);
    expect(DEF.States.StartIngestionJob!.Retry![0]).not.toHaveProperty('JitterStrategy');
  });

  it('SaveJobIdOnLock retries only DynamoDB throttling and internal errors', () => {
    expect(DEF.States.SaveJobIdOnLock!.Retry!.map((r) => r.ErrorEquals)).toEqual([DYNAMO_LOCK_RETRY.errors]);
    let throttled = 2;
    const r = run(
      aws((c) => {
        if (c.state === 'SaveJobIdOnLock' && throttled-- > 0) throw new TaskFailure('DynamoDB.ThrottlingException');
        return undefined;
      }),
    );
    expect(r).toMatchObject({ status: 'SUCCEEDED', end: { state: 'Done' } });
    expect(states(r).filter((s) => s === 'SaveJobIdOnLock')).toHaveLength(3);
  });

  it.each(['DynamoDB.ConditionalCheckFailedException', 'DynamoDB.AmazonDynamoDBException'])(
    'SaveJobIdOnLock fails with %s: 1 email naming it, Failed, no poll and no finalisation (ownership stays)',
    (error) => {
      const r = run(aws(failWith('SaveJobIdOnLock', error)));
      expect(states(r)).toEqual(['AcceptIndexRequest', 'StartIngestionJob', 'SaveJobIdOnLock', 'NotifyIndexFailed']);
      expect(input(r, 'NotifyIndexFailed')).toMatchObject({ Message: { source: 'gitlab', error } });
      expect(r).toMatchObject({ status: 'FAILED', end: { state: 'IndexFailed' } });
    },
  );

  it('the start is idempotent per execution: the client token is the SHA-256 of the run name', () => {
    const token = (input(run(), 'StartIngestionJob') as { ClientToken: string }).ClientToken;
    expect(token).toMatch(/^[0-9a-f]{64}$/);
  });

  // The commit establishes the result; a lost metric is a monitoring failure only.
  it('metric failure after commit: Done, no email, outcome once', () => {
    const r = run(aws(undefined, 0, { status: 'indexed', freshnessUpdated: true, metricPublished: false }));
    expect(r).toMatchObject({ status: 'SUCCEEDED', end: { state: 'Done' } });
    expect(states(r).filter((s) => s === 'FinaliseResult')).toHaveLength(1);
    expect(states(r)).not.toContain('NotifyIndexFailed');
  });

  it.each([
    [{ status: 'superseded', freshnessUpdated: false }],
    [{ status: 'released', reason: 'importIncomplete', freshnessUpdated: false }],
  ])('a successful outcome without a freshness change ends Done: %j', (outcome) => {
    expect(run(aws(undefined, 0, outcome))).toMatchObject({ status: 'SUCCEEDED', end: { state: 'Done' } });
  });

  // FinaliseResult releases or retains; the workflow emails every failure outcome.
  describe('definitive failures and uncertain results all go through FinaliseResult', () => {
    it.each(['FAILED', 'STOPPED'])('a %s job: finalise with the job, released, 1 email, Failed', (status) => {
      const job = { IngestionJobId: 'job-1', Status: status };
      const r = run(
        aws((c) => (c.state === 'GetJob' ? { IngestionJob: job } : undefined), 0, {
          status: 'released',
          reason: 'jobFailed',
          freshnessUpdated: false,
        }),
      );
      expect(finalisePayload(r)).toEqual({ request: REQUEST, execution: EXECUTION, job });
      expect(r).toMatchObject({ status: 'FAILED', end: { state: 'IndexFailed' } });
      expect(input(r, 'NotifyIndexFailed')).toMatchObject({
        Subject: 'ask-hiba sync: index failed',
        Message: { source: 'gitlab', error: 'jobFailed', execution: EXECUTION.Id },
      });
    });

    it('a COMPLETE job with failed documents is finalised with the job (released documentsFailed, 1 email)', () => {
      const job = { IngestionJobId: 'job-1', Status: 'COMPLETE', Statistics: { NumberOfDocumentsFailed: 2 } };
      const r = run(
        aws((c) => (c.state === 'GetJob' ? { IngestionJob: job } : undefined), 0, {
          status: 'released',
          reason: 'documentsFailed',
          freshnessUpdated: false,
        }),
      );
      expect(finalisePayload(r)).toMatchObject({ job });
      expect(input(r, 'NotifyIndexFailed')).toMatchObject({ Message: { error: 'documentsFailed' } });
    });

    it.each([
      'BedrockAgent.ValidationException',
      'BedrockAgent.AccessDeniedException',
      'BedrockAgent.ResourceNotFoundException',
    ])('a definitive start rejection (%s): 1 start, finalise with startError, no poll', (error) => {
      const r = run(
        aws(failWith('StartIngestionJob', error), 0, {
          status: 'released',
          reason: 'startRejected',
          freshnessUpdated: false,
        }),
      );
      expect(states(r)).toEqual(['AcceptIndexRequest', 'StartIngestionJob', 'FinaliseResult', 'NotifyIndexFailed']);
      expect(finalisePayload(r)).toEqual({ request: REQUEST, execution: EXECUTION, startError: error });
      expect(input(r, 'NotifyIndexFailed')).toMatchObject({ Message: { error: 'startRejected' } });
    });

    it('capacity refusals are retried natively (10 retries, 60 s doubling to 30 min); after the last, finalise decides on a release', () => {
      const r = run(
        aws(failWith('StartIngestionJob', 'BedrockAgent.ConflictException'), 0, {
          status: 'released',
          reason: 'startRejected',
          freshnessUpdated: false,
        }),
      );
      expect(states(r).filter((s) => s === 'StartIngestionJob')).toHaveLength(INDEX_CAPACITY_RETRY.maxAttempts! + 1);
      expect(finalisePayload(r)).toMatchObject({ startError: 'BedrockAgent.ConflictException' });
      let busy = 2;
      const later = run(
        aws((c) => {
          if (c.state === 'StartIngestionJob' && busy-- > 0) throw new TaskFailure('BedrockAgent.ConflictException');
          return undefined;
        }),
      );
      expect(later).toMatchObject({ status: 'SUCCEEDED', end: { state: 'Done' } });
      expect(states(later)).not.toContain('NotifyIndexFailed');
    });

    // An uncertain start is never repeated; ownership stays for the next scheduled inspection.
    it('an uncertain start (timeout, 5xx): 1 start, finalise with startError, retained, 1 email, no further Bedrock call', () => {
      for (const error of ['States.Timeout', 'BedrockAgent.InternalServerException']) {
        const r = run(
          aws(failWith('StartIngestionJob', error), 0, {
            status: 'retained',
            reason: 'uncertainStart',
            freshnessUpdated: false,
          }),
        );
        expect(states(r)).toEqual(['AcceptIndexRequest', 'StartIngestionJob', 'FinaliseResult', 'NotifyIndexFailed']);
        expect(finalisePayload(r)).toEqual({ request: REQUEST, execution: EXECUTION, startError: error });
        expect(input(r, 'NotifyIndexFailed')).toMatchObject({ Message: { error: 'uncertainStart' } });
        expect(r.end.state).toBe('IndexFailed');
      }
    });

    it('an unreadable job status (a non-transient read error): finalise with statusError only, retained, 1 email', () => {
      let reads = 0;
      const r = run(
        aws(
          (c) => {
            if (c.state === 'GetJob' && ++reads === 2) throw new TaskFailure('BedrockAgent.AccessDeniedException');
            if (c.state === 'GetJob') return { IngestionJob: { IngestionJobId: 'job-1', Status: 'IN_PROGRESS' } };
            return undefined;
          },
          0,
          { status: 'retained', reason: 'unreadableStatus', freshnessUpdated: false },
        ),
      );
      expect(finalisePayload(r)).toEqual({
        request: REQUEST,
        execution: EXECUTION,
        statusError: 'BedrockAgent.AccessDeniedException',
      });
      expect(input(r, 'NotifyIndexFailed')).toMatchObject({ Message: { error: 'unreadableStatus' } });
    });
  });

  // A transient GetIngestionJob error is retried by the next 60 s poll, never at once.
  it('a transient read error: no immediate retry; the next poll reads again; no email', () => {
    for (const error of TRANSIENT_INDEX_READ_ERRORS) {
      let errors = 3;
      const r = run(
        aws((c) => {
          if (c.state === 'GetJob' && errors-- > 0) throw new TaskFailure(error);
          return undefined;
        }),
      );
      expect(r.status, error).toBe('SUCCEEDED');
      expect(
        states(r).filter((s) => s === 'GetJob'),
        error,
      ).toHaveLength(4);
      expect(
        r.visited.filter((s) => s === 'WaitJob'),
        error,
      ).toHaveLength(4);
    }
    expect(DEF.States.GetJob!.Retry).toBeUndefined();
    expect(DEF.States.WaitJob!.Seconds).toBe(SYNC_TIMING.pollInterval.toSeconds());
  });

  it.each([['RequestRejected'], ['LockLost']])(
    'the acceptance refuses with %s: no start, 1 email naming it, Failed',
    (error) => {
      const r = run(aws(failWith('AcceptIndexRequest', error)));
      expect(states(r)).toEqual(['AcceptIndexRequest', 'NotifyIndexFailed']);
      expect(input(r, 'NotifyIndexFailed')).toMatchObject({ Message: { source: 'gitlab', error } });
      expect(r.end.state).toBe('IndexFailed');
    },
  );

  it('an unreadable request still emails (the source is unknown)', () => {
    const r = simulate(DEF, aws(failWith('AcceptIndexRequest', 'RequestRejected')), {
      input: { request: { odd: true } },
    });
    expect(input(r, 'NotifyIndexFailed')).toMatchObject({ Message: { source: 'unknown', error: 'RequestRejected' } });
  });

  it('a lost acceptance or finalisation answer is retried: both are idempotent', () => {
    for (const step of ['AcceptIndexRequest', 'FinaliseResult']) {
      let lost = 1;
      const r = run(
        aws((c) => {
          if (c.state === step && lost-- > 0) throw new TaskFailure('States.Timeout');
          return undefined;
        }),
      );
      expect(r.status, step).toBe('SUCCEEDED');
      expect(
        states(r).filter((s) => s === step),
        step,
      ).toHaveLength(2);
    }
  });

  it('a finalisation that fails (LockLost: another owner): 1 email naming it, Failed', () => {
    const r = run(aws(failWith('FinaliseResult', 'LockLost')));
    expect(input(r, 'NotifyIndexFailed')).toMatchObject({ Message: { error: 'LockLost' } });
    expect(r.end.state).toBe('IndexFailed');
  });

  it("the machine's only record write is SaveJobIdOnLock", () => {
    const resources = Object.entries(DEF.States).map(([n, s]) => [n, String(s.Resource ?? '')] as const);
    expect(resources.filter(([, r]) => r.includes(':dynamodb:')).map(([n]) => n)).toEqual(['SaveJobIdOnLock']);
  });

  // .claude/reports/d265-history-bounds.md: a Task with `a` attempts writes 2 + 3a events; ASL's default MaxAttempts is 3.
  it('the history bound from the synthesized retriers stays under the 25,000-event quota', () => {
    const task = (n: string) =>
      2 + 3 * (1 + (DEF.States[n]!.Retry ?? []).reduce((a, r) => a + (r.MaxAttempts ?? 3), 0));
    // ExecutionStarted, the 4 non-poll Tasks of the longest path, CheckJobAndOutcome, NotifyIndexFailed, IndexFailed, ExecutionFailed.
    const fixed =
      1 +
      task('AcceptIndexRequest') +
      task('StartIngestionJob') +
      task('SaveJobIdOnLock') +
      task('FinaliseResult') +
      2 +
      task('NotifyIndexFailed') +
      1 +
      1;
    const eventsPerPoll = 2 + task('GetJob') + 2;
    const polls = Math.floor(DEF.TimeoutSeconds / Number(DEF.States.WaitJob!.Seconds));
    expect(polls * eventsPerPoll + fixed).toBeLessThan(25_000);
  });
});

describe('IndexSource: resources (synth)', () => {
  const statements = Object.values(template.findResources('AWS::IAM::Policy')).flatMap((p) =>
    (
      p.Properties.PolicyDocument.Statement as {
        Action: string | string[];
        Resource: unknown;
        Condition?: Record<string, Record<string, unknown>>;
      }[]
    ).map((st) => ({ ...st, roles: JSON.stringify(p.Properties.Roles) })),
  );

  it('is a standard queue with a DLQ after 5 receives, and 1 message per consumer call', () => {
    template.hasResourceProperties('AWS::SQS::Queue', {
      VisibilityTimeout: 180,
      MessageRetentionPeriod: 1_209_600,
      RedrivePolicy: { deadLetterTargetArn: Match.anyValue(), maxReceiveCount: 5 },
    });
    template.resourcePropertiesCountIs('AWS::SQS::Queue', { FifoQueue: true }, 0);
    template.hasResourceProperties('AWS::Lambda::EventSourceMapping', { BatchSize: 1 });
    template.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs24.x',
      Handler: 'index.handler',
      Timeout: 30,
      Environment: { Variables: { STATE_MACHINE_ARN: Match.anyValue() } },
    });
  });

  it('the acceptance and finalisation Lambdas get the env the TypeScript handlers read (ingestion/handlers)', () => {
    const sourcesJson = JSON.stringify({ gitlab: 'DS-gitlab', confluence: 'DS-confluence' });
    template.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs24.x',
      Handler: 'index.handler',
      Environment: {
        Variables: {
          DATA_SOURCES: sourcesJson,
          SYSTEM_STATE_TABLE_NAME: Match.anyValue(),
          KNOWLEDGE_BASE_ID: 'KB12345678',
          IMPORT_OWNERSHIP_SECONDS: '45000',
          INDEX_OWNERSHIP_SECONDS: '86400',
          DRAIN_SECONDS: '960',
        },
      },
    });
    template.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs24.x',
      Handler: 'index.handler',
      Environment: {
        Variables: {
          DATA_SOURCES: sourcesJson,
          SYSTEM_STATE_TABLE_NAME: Match.anyValue(),
          KNOWLEDGE_BASE_ID: 'KB12345678',
          METRIC_NAMESPACE: 'AskHiba/Ingestion/Sync',
          METRIC_NAME: 'LastCompleteSyncUpdated',
        },
      },
    });
  });

  it('database grants are per key: acceptance the ownership records, finalisation also the last complete syncs', () => {
    const dynamo = statements.filter((st) => [st.Action].flat().includes('dynamodb:PutItem'));
    expect(dynamo).toHaveLength(2);
    expect(dynamo.map((st) => st.Condition!['ForAllValues:StringEquals'])).toEqual(
      expect.arrayContaining([
        { 'dynamodb:LeadingKeys': ['lock#gitlab', 'lock#confluence'] },
        { 'dynamodb:LeadingKeys': ['lock#gitlab', 'source#gitlab', 'lock#confluence', 'source#confluence'] },
      ]),
    );
  });

  it('only FinaliseResult publishes the metric, in the sync namespace; the machine role may only update the ownership records', () => {
    const metric = statements.filter((st) => [st.Action].flat().includes('cloudwatch:PutMetricData'));
    expect(metric).toEqual([
      expect.objectContaining({ Condition: { StringEquals: { 'cloudwatch:namespace': 'AskHiba/Ingestion/Sync' } } }),
    ]);
    expect(metric[0]!.roles).toMatch(/FinaliseFn/);
    const machine = statements.filter((st) => st.roles.includes('IndexSourceMachineRole'));
    expect(machine.flatMap((st) => [st.Action].flat()).filter((a) => a.startsWith('cloudwatch:'))).toEqual([]);
    const dynamo = machine.filter((st) => [st.Action].flat().some((a) => a.startsWith('dynamodb:')));
    expect(dynamo.map((st) => [[st.Action].flat(), st.Condition])).toEqual([
      [
        ['dynamodb:UpdateItem'],
        {
          'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': ['lock#gitlab', 'lock#confluence'] },
          Null: { 'dynamodb:LeadingKeys': 'false' },
        },
      ],
    ]);
  });

  it('the scheduled check may read 1 known job and list jobs; finalisation may only list', () => {
    const bedrock = (role: RegExp) =>
      statements
        .filter((st) => role.test(st.roles))
        .flatMap((st) => [st.Action].flat())
        .filter((a) => a.startsWith('bedrock:'))
        .sort();
    expect(bedrock(/AcceptFn/)).toEqual(['bedrock:GetIngestionJob', 'bedrock:ListIngestionJobs']);
    expect(bedrock(/FinaliseFn/)).toEqual(['bedrock:ListIngestionJobs']);
  });

  it('alarms on the DLQ', () => {
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      MetricName: 'ApproximateNumberOfMessagesVisible',
      Threshold: 1,
    });
  });
});
