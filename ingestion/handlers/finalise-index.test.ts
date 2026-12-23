// D-265 finalisation: every final indexing outcome goes through `finalise`,
// the commit stays atomic and idempotent, and a metric failure never invalidates a committed
// result. Ownership records are written by the real writers: `acquireImport` then `takeOver`.
// The handler body and the start-error list.
import { beforeEach, describe, expect, it } from 'vitest';
import { ThrottlingException } from '@aws-sdk/client-bedrock-agent';
import { DynamoSourceLock } from '../aws/source-lock.js';
import { InspectionFailed, LockLost, type Execution } from '../core/source-record.js';
import {
  DEFINITIVE_START_ERRORS,
  finalise,
  handleFinalise,
  type FinaliseEvent,
  type IngestionJobResult,
} from './finalise-index.js';
import {
  FakeBedrock,
  FakeControlTable,
  FakeMetrics,
  SYNC_PROTOCOL,
  cancelled,
  quietLogs,
} from '../tests/support/fake-control.js';

const REQUEST = SYNC_PROTOCOL.indexRequest.example;
const START = new Date('2026-11-19T03:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const INDEX_RUN: Execution = {
  Name: 'gitlab-run-1',
  Id: 'arn:aws:states:eu-west-1:111111111111:execution:IndexSource:gitlab-run-1',
  StartTime: '2026-11-19T03:10:00.000Z',
};
const CLEAN: IngestionJobResult = {
  IngestionJobId: 'job-1',
  Status: 'COMPLETE',
  Statistics: { NumberOfDocumentsFailed: 0 },
};
const METRIC = { namespace: 'AskHiba/Ingestion/Sync', name: 'LastCompleteSyncUpdated' };

const noInspection = (): never => {
  throw new Error('this outcome needs no Bedrock inspection');
};

let table: FakeControlTable;
let lock: DynamoSourceLock;
let metrics: FakeMetrics;

const importRun = async (name: string, start: Date): Promise<void> => {
  const run: Execution = {
    Name: name,
    Id: `arn:aws:states:eu-west-1:111111111111:execution:ImportSource:${name}`,
    StartTime: `${start.toISOString().slice(0, 19)}.000Z`,
  };
  expect(
    await lock.acquireImport(
      'gitlab',
      run,
      () => 'SUCCEEDED',
      () => false,
      start,
    ),
  ).toBe(true);
};

const setUp = async (): Promise<void> => {
  table = new FakeControlTable();
  lock = new DynamoSourceLock(table, table.name, { importSeconds: 45000, indexSeconds: 86400, drainSeconds: 960 });
  await importRun('run-1', START);
  await lock.takeOver('gitlab', 'run-1', INDEX_RUN);
};

interface Outcome {
  job?: IngestionJobResult;
  startError?: string;
  statusError?: string;
}

const run = async (
  outcome: Outcome,
  {
    active = noInspection as (source: string) => boolean,
    metric = new FakeMetrics(),
    request = REQUEST as unknown,
  } = {},
): Promise<unknown> => {
  metrics = metric;
  const event: FinaliseEvent = { request, execution: INDEX_RUN, ...outcome };
  return finalise(event, lock, metrics, active, METRIC);
};

const assertReleased = (): void => {
  expect(table.get('lock#gitlab')).toBeUndefined();
  expect(table.get('source#gitlab')).toBeUndefined();
  expect(metrics.calls).toEqual([]);
};

const assertRetained = (): void => {
  expect(table.get('lock#gitlab')?.lockOwner).toBe('index#gitlab-run-1');
  expect(table.get('source#gitlab')).toBeUndefined();
  expect(metrics.calls).toEqual([]);
};

beforeEach(async () => {
  quietLogs();
  await setUp();
});

describe('outcome table', () => {
  it('a definitive start rejection with no source job releases', async () => {
    for (const error of ['BedrockAgent.ValidationException', 'BedrockAgent.ConflictException']) {
      await setUp();
      const out = await run({ startError: error }, { active: (source) => source !== 'gitlab' });
      expect(out, error).toEqual({ status: 'released', reason: 'startRejected', freshnessUpdated: false });
      assertReleased();
    }
  });

  it('a start rejection after capacity retries keeps ownership while a source job is active', async () => {
    const out = await run({ startError: 'BedrockAgent.ConflictException' }, { active: () => true });
    expect(out).toEqual({ status: 'retained', reason: 'activeJob', freshnessUpdated: false });
    assertRetained();
  });

  it('a start rejection whose inspection fails keeps ownership', async () => {
    const unavailable = (): never => {
      throw new InspectionFailed('ListIngestionJobs failed');
    };
    const out = await run({ startError: 'BedrockAgent.ConflictException' }, { active: unavailable });
    expect(out).toEqual({ status: 'retained', reason: 'inspectionFailed', freshnessUpdated: false });
    assertRetained();
  });

  it('a failed or stopped job releases', async () => {
    for (const status of ['FAILED', 'STOPPED']) {
      await setUp();
      const out = await run({ job: { ...CLEAN, Status: status } });
      expect(out, status).toEqual({ status: 'released', reason: 'jobFailed', freshnessUpdated: false });
      assertReleased();
    }
  });

  it('a complete job with failed documents releases', async () => {
    for (const statistics of [{ NumberOfDocumentsFailed: 2 }, {}]) {
      await setUp();
      const out = await run({ job: { ...CLEAN, Statistics: statistics } });
      expect(out, JSON.stringify(statistics)).toEqual({
        status: 'released',
        reason: 'documentsFailed',
        freshnessUpdated: false,
      });
      assertReleased();
    }
    // A job without any statistics proves nothing about its documents.
    await setUp();
    const { Statistics: _statistics, ...noStatistics } = CLEAN;
    expect(await run({ job: noStatistics })).toEqual({
      status: 'released',
      reason: 'documentsFailed',
      freshnessUpdated: false,
    });
  });

  it('a clean job after a safe incomplete import releases', async () => {
    const out = await run({ job: CLEAN }, { request: { ...REQUEST, importComplete: false } });
    expect(out).toEqual({ status: 'released', reason: 'importIncomplete', freshnessUpdated: false });
    assertReleased();
  });

  it('a clean job after a complete import commits and releases atomically', async () => {
    const out = await run({ job: CLEAN });
    expect(out).toEqual({ status: 'indexed', freshnessUpdated: true, metricPublished: true });
    expect(table.transactions).toBe(1);
    expect(table.get('lock#gitlab')).toBeUndefined();
    expect(table.get('source#gitlab')?.jobId).toBe('job-1');
    expect(metrics.calls).toEqual([
      {
        Namespace: 'AskHiba/Ingestion/Sync',
        MetricData: [
          {
            MetricName: 'LastCompleteSyncUpdated',
            Dimensions: [{ Name: 'Source', Value: 'gitlab' }],
            Value: 1,
            Unit: 'Count',
          },
        ],
      },
    ]);
  });

  it('an uncertain start keeps ownership for the next schedule', async () => {
    for (const error of ['States.Timeout', 'BedrockAgent.InternalServerException', 'States.TaskFailed']) {
      await setUp();
      const out = await run({ startError: error });
      expect(out, error).toEqual({ status: 'retained', reason: 'uncertainStart', freshnessUpdated: false });
      assertRetained();
    }
  });

  it('every answer uses the statuses and keys of the contract (indexOutcome), and IndexSource succeeds only on its success statuses', async () => {
    const outcome = SYNC_PROTOCOL.indexOutcome;
    const seen = new Set<string>();
    for (const event of [
      { job: CLEAN },
      { job: { ...CLEAN, Status: 'FAILED' } },
      { statusError: 'BedrockAgent.AccessDeniedException' },
    ] as Outcome[]) {
      await setUp();
      const out = (await run(event)) as Record<string, unknown>;
      expect(outcome.statuses).toContain(out.status);
      for (const key of Object.keys(out)) expect(outcome.keys).toContain(key);
      seen.add(String(out.status));
    }
    expect([...seen].sort()).toEqual(['indexed', 'released', 'retained']);
    for (const status of outcome.successStatuses) expect(outcome.statuses).toContain(status);
  });

  it('an unreadable job status keeps ownership', async () => {
    const out = await run({ statusError: 'BedrockAgent.AccessDeniedException' });
    expect(out).toEqual({ status: 'retained', reason: 'unreadableStatus', freshnessUpdated: false });
    assertRetained();
  });

  it('an outcome must name exactly one result', async () => {
    for (const outcome of [
      {},
      { job: CLEAN, startError: 'States.Timeout' },
      { job: { ...CLEAN, Status: 'IN_PROGRESS' } },
    ]) {
      await expect(run(outcome), JSON.stringify(outcome)).rejects.toMatchObject({ name: 'InvalidEvent' });
    }
    assertRetained();
  });

  // Each of the 6 names proves no job started, and a
  // name next to it does not.
  it('each definitive start error releases and no other start error does', async () => {
    expect([...DEFINITIVE_START_ERRORS].sort()).toEqual([
      'BedrockAgent.AccessDeniedException',
      'BedrockAgent.ConflictException',
      'BedrockAgent.ResourceNotFoundException',
      'BedrockAgent.ServiceQuotaExceededException',
      'BedrockAgent.ThrottlingException',
      'BedrockAgent.ValidationException',
    ]);
    for (const error of DEFINITIVE_START_ERRORS) {
      await setUp();
      expect(await run({ startError: error }, { active: () => false }), error).toMatchObject({
        status: 'released',
        reason: 'startRejected',
      });
    }
    for (const error of [
      'BedrockAgent.InternalServerException',
      'BedrockAgent.ConflictExceptions',
      'ConflictException',
      '',
    ]) {
      await setUp();
      expect(await run({ startError: error }), error).toMatchObject({ status: 'retained', reason: 'uncertainStart' });
    }
  });

  // An event that is not an indexing request is refused before any write.
  it('an invalid request or execution is refused before any write', async () => {
    await expect(run({ job: CLEAN }, { request: { ...REQUEST, extra: 1 } })).rejects.toMatchObject({
      name: 'RequestRejected',
    });
    await expect(
      finalise({ request: REQUEST, execution: {}, job: CLEAN }, lock, metrics, noInspection, METRIC),
    ).rejects.toMatchObject({ name: 'InvalidEvent' });
    await expect(run({ job: null as unknown as IngestionJobResult })).rejects.toMatchObject({ name: 'InvalidEvent' });
    assertRetained();
  });
});

describe('release never touches another owner', () => {
  it('a release after another import recovered leaves that import alone', async () => {
    table.items.delete('lock#gitlab');
    await importRun('run-2', new Date(START.getTime() + DAY));
    const before = table.get('lock#gitlab');
    const out = (await run({ job: { ...CLEAN, Status: 'FAILED' } })) as { status: string };
    expect(out.status).toBe('released');
    expect(table.get('lock#gitlab')).toEqual(before);
  });
});

describe('commit', () => {
  it('metric failure does not invalidate the committed indexing result', async () => {
    const out = await run(
      { job: CLEAN },
      { metric: new FakeMetrics(Object.assign(new Error('metric unavailable'), { code: 'ECONNRESET' })) },
    );
    expect(out).toEqual({ status: 'indexed', freshnessUpdated: true, metricPublished: false });
    expect(table.get('source#gitlab')?.jobId).toBe('job-1');
    expect(table.get('lock#gitlab')).toBeUndefined();
  });

  it('commit and lost answer retry', async () => {
    await run({ job: CLEAN });
    expect(table.get('lock#gitlab')).toBeUndefined();
    expect(table.get('source#gitlab')?.jobId).toBe('job-1');
    const out = await run({ job: CLEAN }); // the retry finds its own job id and no record
    expect(out).toEqual({ status: 'indexed', freshnessUpdated: true, metricPublished: true });
    expect(table.get('source#gitlab')?.jobId).toBe('job-1');
  });

  it('new owner blocks a delayed retry', async () => {
    await run({ job: CLEAN });
    await importRun('newer', new Date(START.getTime() + DAY));
    await expect(run({ job: CLEAN })).rejects.toThrow(LockLost);
    expect(table.get('lock#gitlab')?.lockOwner).toBe('import#newer');
  });

  it('an older import than the recorded one is superseded and released', async () => {
    table.items.set('source#gitlab', {
      pk: 'source#gitlab',
      snapshotCapturedAt: '2026-11-20T03:00:00Z',
      jobId: 'job-newer',
      indexedAt: 'x',
      partial: false,
    });
    const out = await run({ job: CLEAN });
    expect(out).toEqual({ status: 'superseded', freshnessUpdated: false });
    expect(table.get('lock#gitlab')).toBeUndefined();
    expect(table.get('source#gitlab')?.jobId).toBe('job-newer');
    expect(metrics.calls).toEqual([]);
  });
});

// The handler body over fakes. The environment names are the ones the construct sets.
const ENV = {
  DATA_SOURCES: JSON.stringify({ gitlab: 'DSGITLAB01' }),
  SYSTEM_STATE_TABLE_NAME: 'control',
  KNOWLEDGE_BASE_ID: 'KB1',
  METRIC_NAMESPACE: METRIC.namespace,
  METRIC_NAME: METRIC.name,
};

describe('handler', () => {
  const event = (outcome: Outcome): FinaliseEvent => ({ request: REQUEST, execution: INDEX_RUN, ...outcome });

  it('a clean job commits through the handler body', async () => {
    metrics = new FakeMetrics();
    const out = await handleFinalise(event({ job: CLEAN }), ENV, {
      dynamo: table,
      bedrock: new FakeBedrock(),
      cloudwatch: metrics,
    });
    expect(out).toEqual({ status: 'indexed', freshnessUpdated: true, metricPublished: true });
  });

  it('a start rejection is inspected on the data source of its source', async () => {
    const bedrock = new FakeBedrock([['IN_PROGRESS']]);
    const out = await handleFinalise(event({ startError: 'BedrockAgent.ConflictException' }), ENV, {
      dynamo: table,
      bedrock,
      cloudwatch: new FakeMetrics(),
    });
    expect(out).toEqual({ status: 'retained', reason: 'activeJob', freshnessUpdated: false });
    expect(bedrock.calls[0]?.input).toMatchObject({ knowledgeBaseId: 'KB1', dataSourceId: 'DSGITLAB01' });
  });

  it('a source that is not configured is refused', async () => {
    const other = { ...REQUEST, source: 'jira' };
    await expect(
      handleFinalise({ ...event({ startError: 'BedrockAgent.ConflictException' }), request: other }, ENV, {
        dynamo: table,
        bedrock: new FakeBedrock(),
        cloudwatch: new FakeMetrics(),
      }),
    ).rejects.toMatchObject({ name: 'InvalidEvent' });
  });

  it('a throttled dynamodb call in finalisation is a transient named error', async () => {
    table.failNext(new ThrottlingException({ message: 'slow', $metadata: {} }), 'TransactWrite');
    const clients = { dynamo: table, bedrock: new FakeBedrock(), cloudwatch: new FakeMetrics() };
    const error = await handleFinalise(event({ job: CLEAN }), ENV, clients).catch((e: unknown) => e);
    expect(error).toMatchObject({ name: 'TransientAwsError' });
    expect(table.get('lock#gitlab')?.lockOwner).toBe('index#gitlab-run-1'); // nothing was written
    // The Step Functions retry commits.
    expect(await handleFinalise(event({ job: CLEAN }), ENV, clients)).toMatchObject({ status: 'indexed' });
  });

  it('a cancelled commit for a conflict is transient and for a lost lock is not', async () => {
    const clients = { dynamo: table, bedrock: new FakeBedrock(), cloudwatch: new FakeMetrics() };
    table.failNext(cancelled(['TransactionConflict', 'None']), 'TransactWrite');
    await expect(handleFinalise(event({ job: CLEAN }), ENV, clients)).rejects.toMatchObject({
      name: 'TransientAwsError',
    });
    table.failNext(cancelled(['None', 'ConditionalCheckFailed']), 'TransactWrite');
    await expect(handleFinalise(event({ job: CLEAN }), ENV, clients)).rejects.toMatchObject({ name: 'LockLost' });
  });

  // A throttled Bedrock inspection keeps ownership (D-265); it is not a failure of the run.
  it('a throttled bedrock inspection keeps ownership', async () => {
    const bedrock = new FakeBedrock([new ThrottlingException({ message: 'slow', $metadata: {} })]);
    metrics = new FakeMetrics();
    const out = await handleFinalise(event({ startError: 'BedrockAgent.ConflictException' }), ENV, {
      dynamo: table,
      bedrock,
      cloudwatch: metrics,
    });
    expect(out).toEqual({ status: 'retained', reason: 'inspectionFailed', freshnessUpdated: false });
    assertRetained();
  });

  it('a missing environment variable fails with its name', async () => {
    const { METRIC_NAME: _name, ...rest } = ENV;
    await expect(
      handleFinalise(event({ job: CLEAN }), rest, {
        dynamo: table,
        bedrock: new FakeBedrock(),
        cloudwatch: new FakeMetrics(),
      }),
    ).rejects.toThrow('missing required env var: METRIC_NAME');
  });
});
