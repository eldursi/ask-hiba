// The acceptance Lambda: the indexing request's validation and ownership
// boundary, and ImportSource's scheduled acquisition (D-265 reuses this Lambda for both), the handler
// body over fakes (env, wiring, a throttled AWS call is a named error) and the SDK error mapping.
import { beforeEach, describe, expect, it } from 'vitest';
import { ThrottlingException } from '@aws-sdk/client-bedrock-agent';
import { ProvisionedThroughputExceededException } from '@aws-sdk/client-dynamodb';
import { accept, acquire, handleAcceptance } from './accept-index-request.js';
import { bedrockHasActiveJob, executionStatus } from '../aws/inspection.js';
import { DynamoSourceLock } from '../aws/source-lock.js';
import { TRANSIENT_ERROR_NAME } from '../../contracts/runtime-constants.js';
import { parseIndexRequest, RequestRejected, REQUEST_KEYS, type IndexRequest } from '../core/index-request.js';
import { EXECUTION_MISSING, InspectionFailed, InvalidEvent, LockLost, type Execution } from '../core/source-record.js';
import {
  FakeBedrock,
  FakeControlTable,
  FakeSfn,
  SYNC_PROTOCOL,
  bedrockError,
  bedrockNotFound,
  executionMissing,
  quietLogs,
} from '../tests/support/fake-control.js';

const REQUEST: IndexRequest = SYNC_PROTOCOL.indexRequest.example;
const NOW = new Date('2026-11-19T03:05:00Z');
const DATA_SOURCES = { gitlab: 'DSGITLAB01' };
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const execution = (name: string, start = NOW, machine = 'IndexSource'): Execution => {
  return {
    Name: name,
    Id: `arn:aws:states:eu-west-1:111111111111:execution:${machine}:${name}`,
    StartTime: `${start.toISOString().slice(0, 19)}.000Z`,
  };
};

const lockOf = (table: FakeControlTable): DynamoSourceLock =>
  new DynamoSourceLock(table, table.name, { importSeconds: 45000, indexSeconds: 86400, drainSeconds: 960 });

const imported = async (
  table: FakeControlTable,
  name = REQUEST.importId,
  start = new Date(NOW.getTime() - 5 * MINUTE),
): Promise<void> => {
  const event = { source: 'gitlab', execution: execution(name, start, 'ImportSource') };
  expect(
    await acquire(
      event,
      DATA_SOURCES,
      lockOf(table),
      () => 'x',
      () => false,
      start,
    ),
  ).toEqual({ acquired: true });
};

beforeEach(() => {
  quietLogs();
});

describe('index request', () => {
  it('the contract example is a valid request, and its keys are the contract keys', () => {
    expect(parseIndexRequest(REQUEST)).toEqual(REQUEST);
    expect([...REQUEST_KEYS].sort()).toEqual([...SYNC_PROTOCOL.indexRequest.keys].sort());
  });

  it('every malformed request is rejected', () => {
    const { partial: _partial, ...withoutPartial } = REQUEST;
    const bad: unknown[] = [
      null,
      [],
      { ...REQUEST, version: 1 },
      withoutPartial,
      { ...REQUEST, source: '' },
      { ...REQUEST, importId: 7 },
      { ...REQUEST, importId: 'x'.repeat(81) },
      { ...REQUEST, importComplete: 'true' },
      { ...REQUEST, partial: 0 },
      { ...REQUEST, snapshotCapturedAt: '2026-11-19T03:00:04.123Z' },
      { ...REQUEST, snapshotCapturedAt: 'yesterday' },
      // The 5-key check counts keys, so a swapped key (5 keys, 1 wrong) and a non-object are refused too.
      { ...withoutPartial, other: false },
      'a string',
      7,
      { ...REQUEST, snapshotCapturedAt: 5 },
    ];
    for (const request of bad)
      expect(() => parseIndexRequest(request), JSON.stringify(request)).toThrow(RequestRejected);
  });

  // Each key alone, and the 80-character limit exactly.
  it('a request needs each of the 5 keys and an importId of 80 characters passes', () => {
    for (const key of REQUEST_KEYS) {
      const { [key]: _removed, ...rest } = REQUEST;
      expect(() => parseIndexRequest(rest), key).toThrow(RequestRejected);
    }
    expect(parseIndexRequest({ ...REQUEST, importId: 'x'.repeat(80) }).importId).toHaveLength(80);
  });
});

describe('accept', () => {
  it('valid request transfers only its import ownership', async () => {
    const table = new FakeControlTable();
    await imported(table);
    const run = execution('gitlab-run-1');
    const result = await accept({ request: REQUEST, execution: run }, DATA_SOURCES, lockOf(table), NOW);
    expect(result).toEqual({ source: 'gitlab', dataSourceId: 'DSGITLAB01' });
    expect(Object.keys(result)).toEqual(SYNC_PROTOCOL.acceptanceAnswers.acceptIndexRequest.keys); // the contract
    const held = table.get('lock#gitlab')!;
    expect([held.lockOwner, held.executionArn, held.lockExpiresAt]).toEqual([
      'index#gitlab-run-1',
      run.Id,
      '2026-11-20T03:05:00Z',
    ]);
  });

  it('stale request cannot take a newer import ownership', async () => {
    const table = new FakeControlTable();
    await imported(table, 'newer');
    const before = table.get('lock#gitlab');
    await expect(
      accept({ request: REQUEST, execution: execution('gitlab-run-1') }, DATA_SOURCES, lockOf(table), NOW),
    ).rejects.toThrow(LockLost);
    expect(table.get('lock#gitlab')).toEqual(before);
  });

  it('invalid request cannot take ownership', async () => {
    const table = new FakeControlTable();
    await imported(table);
    const before = table.get('lock#gitlab');
    for (const request of [
      { ...REQUEST, extra: 1 },
      { ...REQUEST, source: 'jira' },
    ]) {
      await expect(
        accept({ request, execution: execution('gitlab-run-1') }, DATA_SOURCES, lockOf(table), NOW),
        JSON.stringify(request),
      ).rejects.toThrow(RequestRejected);
    }
    expect(table.get('lock#gitlab')).toEqual(before);
  });

  // A source name that is a property of every object is not a configured source.
  it('a source named like an object property is not configured', async () => {
    const table = new FakeControlTable();
    for (const source of ['toString', '__proto__', 'constructor']) {
      await expect(
        accept(
          { request: { ...REQUEST, source }, execution: execution('gitlab-run-1') },
          DATA_SOURCES,
          lockOf(table),
          NOW,
        ),
      ).rejects.toThrow(RequestRejected);
      await expect(
        acquire(
          { source, execution: execution('run-2', NOW, 'ImportSource') },
          DATA_SOURCES,
          lockOf(table),
          () => 'x',
          () => false,
          NOW,
        ),
      ).rejects.toThrow(InvalidEvent);
    }
    expect(table.items.size).toBe(0);
  });

  // The error names Step Functions sees.
  it('the error names are explicit', async () => {
    const table = new FakeControlTable();
    await imported(table, 'newer');
    await expect(
      accept({ request: REQUEST, execution: execution('gitlab-run-1') }, DATA_SOURCES, lockOf(table), NOW),
    ).rejects.toMatchObject({ name: 'LockLost' });
    await expect(
      accept({ request: {}, execution: execution('x') }, DATA_SOURCES, lockOf(table), NOW),
    ).rejects.toMatchObject({ name: 'RequestRejected' });
    await expect(
      accept({ request: REQUEST, execution: { Name: 'x' } }, DATA_SOURCES, lockOf(table), NOW),
    ).rejects.toMatchObject({ name: 'InvalidEvent' });
  });
});

describe('acquire', () => {
  it('an unconfigured source is refused before any write', async () => {
    const table = new FakeControlTable();
    await expect(
      acquire(
        { source: 'jira', execution: execution('run-2', NOW, 'ImportSource') },
        DATA_SOURCES,
        lockOf(table),
        () => 'x',
        () => false,
        NOW,
      ),
    ).rejects.toThrow(InvalidEvent);
    expect(table.items.size).toBe(0);
    await expect(
      acquire(
        { source: 7, execution: execution('run-2', NOW, 'ImportSource') },
        DATA_SOURCES,
        lockOf(table),
        () => 'x',
        () => false,
        NOW,
      ),
    ).rejects.toThrow(InvalidEvent);
  });

  it('a held source is inspected on its own data source', async () => {
    const table = new FakeControlTable();
    await imported(table);
    await accept({ request: REQUEST, execution: execution('gitlab-run-1') }, DATA_SOURCES, lockOf(table), NOW);
    const inspected: unknown[] = [];
    const later = new Date(NOW.getTime() + HOUR);
    const out = await acquire(
      { source: 'gitlab', execution: execution('run-2', later, 'ImportSource') },
      DATA_SOURCES,
      lockOf(table),
      (arn) => {
        inspected.push(arn);
        return 'SUCCEEDED';
      },
      (dataSource, job) => {
        inspected.push([dataSource, job]);
        return false;
      },
      later,
    );
    expect(out).toEqual({ acquired: true });
    expect(Object.keys(out)).toEqual(SYNC_PROTOCOL.acceptanceAnswers.acquireImport.keys); // the contract
    expect(inspected).toEqual([execution('gitlab-run-1').Id, ['DSGITLAB01', undefined]]);
  });

  it('a just started index execution that describe cannot find yet is not taken over', async () => {
    // DescribeExecution is eventually consistent (API reference), so a running IndexSource that has just
    // accepted may read as ExecutionDoesNotExist; no job is started or recorded yet.
    const table = new FakeControlTable();
    await imported(table);
    await accept({ request: REQUEST, execution: execution('gitlab-run-1') }, DATA_SOURCES, lockOf(table), NOW);
    const sfn = new FakeSfn(() => executionMissing());
    const bedrock = new FakeBedrock([['COMPLETE']]);
    const later = new Date(NOW.getTime() + MINUTE);
    const out = await acquire(
      { source: 'gitlab', execution: execution('run-2', later, 'ImportSource') },
      DATA_SOURCES,
      lockOf(table),
      (arn) => executionStatus(sfn, arn),
      (dataSource, job) => bedrockHasActiveJob(bedrock, 'KB1', dataSource, job),
      later,
    );
    expect(out).toEqual({ acquired: false });
    expect(table.get('lock#gitlab')?.lockOwner).toBe('index#gitlab-run-1');
  });
});

const ACTIVE = ['IN_PROGRESS', 'STARTING', 'STOPPING'];

describe('inspections', () => {
  // The inspections read every page and turn only service and connection errors into InspectionFailed.
  it('an active job on any page is found', async () => {
    let client = new FakeBedrock();
    for (const status of ['STARTING', 'IN_PROGRESS', 'STOPPING']) {
      client = new FakeBedrock([
        ['COMPLETE', 'FAILED'],
        ['STOPPED', status],
      ]);
      expect(await bedrockHasActiveJob(client, 'KB1', 'DS1')).toBe(true);
    }
    client = new FakeBedrock([['COMPLETE'], ['FAILED', 'STOPPED']]);
    expect(await bedrockHasActiveJob(client, 'KB1', 'DS1')).toBe(false);
    // Only the active jobs are requested (the filter's values are OR-ed; checked live on dev), and every
    // page is read: 2 calls with the same request.
    const request = {
      knowledgeBaseId: 'KB1',
      dataSourceId: 'DS1',
      filters: [{ attribute: 'STATUS', operator: 'EQ', values: ACTIVE }],
    };
    expect(client.calls).toEqual([
      { op: 'list', input: request },
      { op: 'list', input: request },
    ]);
  });

  it('a recorded job is read by its id and only a terminal status is finished', async () => {
    let client = new FakeBedrock();
    for (const [status, active] of [
      ['STARTING', true],
      ['IN_PROGRESS', true],
      ['STOPPING', true],
      ['COMPLETE', false],
      ['FAILED', false],
      ['STOPPED', false],
      ['SOMETHING_NEW', true],
    ] as const) {
      client = new FakeBedrock([], status);
      expect(await bedrockHasActiveJob(client, 'KB1', 'DS1', 'JOB0000001'), status).toBe(active);
    }
    expect(client.calls).toEqual([
      { op: 'get', input: { knowledgeBaseId: 'KB1', dataSourceId: 'DS1', ingestionJobId: 'JOB0000001' } },
    ]);
  });

  it('an unreadable recorded job is a failed inspection', async () => {
    const throttled = new ThrottlingException({ message: 'slow', $metadata: {} });
    const timeout = Object.assign(new Error('timeout'), { name: 'TimeoutError' });
    for (const error of [throttled, bedrockError('AccessDeniedException'), timeout]) {
      await expect(
        bedrockHasActiveJob(new FakeBedrock([], error), 'KB1', 'DS1', 'JOB0000001'),
        error.name,
      ).rejects.toThrow(InspectionFailed);
    }
  });

  it('a recorded job that is not found falls back to the active job listing', async () => {
    for (const [pages, active] of [
      [[['COMPLETE']], false],
      [[['IN_PROGRESS']], true],
    ] as const) {
      expect(
        await bedrockHasActiveJob(new FakeBedrock([...pages], bedrockNotFound()), 'KB1', 'DS1', 'JOB0000001'),
        JSON.stringify(pages),
      ).toBe(active);
    }
    const throttled = new ThrottlingException({ message: 'slow', $metadata: {} });
    await expect(
      bedrockHasActiveJob(new FakeBedrock([['COMPLETE'], throttled], bedrockNotFound()), 'KB1', 'DS1', 'JOB0000001'),
    ).rejects.toThrow(InspectionFailed);
  });

  it('an incomplete listing is a failed inspection', async () => {
    const throttled = new ThrottlingException({ message: 'slow', $metadata: {} });
    const readTimeout = Object.assign(new Error('read timeout'), { code: 'ECONNRESET' });
    for (const error of [throttled, readTimeout]) {
      await expect(
        bedrockHasActiveJob(new FakeBedrock([['COMPLETE'], error]), 'KB1', 'DS1'),
        error.message,
      ).rejects.toThrow(InspectionFailed);
    }
  });

  it('a coding error is not a failed inspection', async () => {
    await expect(
      bedrockHasActiveJob(
        new FakeBedrock([new TypeError("Cannot read properties of undefined (reading 'ingestionJobSummaries')")]),
        'KB1',
        'DS1',
      ),
    ).rejects.toThrow(TypeError);
    // An answer without the job list is not "no active job".
    const broken = { send: async () => ({ $metadata: {} }) };
    await expect(bedrockHasActiveJob(broken, 'KB1', 'DS1')).rejects.toThrow(TypeError);
  });

  it('execution status reads describe execution', async () => {
    expect(await executionStatus(new FakeSfn(() => 'TIMED_OUT'), 'arn:1')).toBe('TIMED_OUT');
  });

  it('a missing execution is reported as missing not as ended', async () => {
    // Missing: deleted 90 days after it closed, or just started (eventual consistency). The lock decides.
    expect(await executionStatus(new FakeSfn(() => executionMissing()), 'arn:1')).toBe(EXECUTION_MISSING);
  });

  it('other describe execution errors are failed inspections', async () => {
    const throttled = new ThrottlingException({ message: 'slow', $metadata: {} });
    for (const error of [
      bedrockError('AccessDeniedException'),
      throttled,
      Object.assign(new Error('read timeout'), { name: 'TimeoutError' }),
    ]) {
      await expect(executionStatus(new FakeSfn(() => error), 'arn:1'), error.name).rejects.toThrow(InspectionFailed);
    }
    // A coding error is not a failed inspection here either.
    await expect(executionStatus(new FakeSfn(() => new TypeError('x')), 'arn:1')).rejects.toThrow(TypeError);
  });
});

// The handler body. A transient AWS error is 1 named error, TransientAwsError, which
// CONTROL_RETRY retries; Step Functions matches the error NAME.
const ENV = {
  DATA_SOURCES: JSON.stringify(DATA_SOURCES),
  SYSTEM_STATE_TABLE_NAME: 'control',
  KNOWLEDGE_BASE_ID: 'KB1',
  IMPORT_OWNERSHIP_SECONDS: '45000',
  INDEX_OWNERSHIP_SECONDS: '86400',
  DRAIN_SECONDS: '960',
};

describe('handler', () => {
  const clients = (table = new FakeControlTable(), sfn = new FakeSfn(), bedrock = new FakeBedrock()) => {
    return { dynamo: table, sfn, bedrock };
  };

  it('an acquireImport event acquires a free source', async () => {
    const table = new FakeControlTable();
    const out = await handleAcceptance(
      { action: 'acquireImport', source: 'gitlab', execution: execution('run-2', NOW, 'ImportSource') },
      ENV,
      clients(table),
    );
    expect(out).toEqual({ acquired: true });
    expect(table.get('lock#gitlab')?.lockOwner).toBe('import#run-2');
  });

  it('an acceptIndexRequest event takes over the import record', async () => {
    const table = new FakeControlTable();
    await imported(table);
    const out = await handleAcceptance(
      { action: 'acceptIndexRequest', request: REQUEST, execution: execution('gitlab-run-1') },
      ENV,
      clients(table),
    );
    expect(out).toEqual({ source: 'gitlab', dataSourceId: 'DSGITLAB01' });
  });

  it('an acquireImport event inspects the holder through step functions and bedrock', async () => {
    const table = new FakeControlTable();
    await imported(table);
    await accept({ request: REQUEST, execution: execution('gitlab-run-1') }, DATA_SOURCES, lockOf(table), NOW);
    const sfn = new FakeSfn(() => 'FAILED');
    const bedrock = new FakeBedrock([['COMPLETE']]);
    const out = await handleAcceptance(
      { action: 'acquireImport', source: 'gitlab', execution: execution('run-2', NOW, 'ImportSource') },
      ENV,
      clients(table, sfn, bedrock),
    );
    expect(out).toEqual({ acquired: true });
    expect(sfn.describes).toEqual([execution('gitlab-run-1').Id]);
    expect(bedrock.calls.map((c) => [c.op, c.input.dataSourceId, c.input.knowledgeBaseId])).toEqual([
      ['list', 'DSGITLAB01', 'KB1'],
    ]);
  });

  it('an unknown action is refused', async () => {
    await expect(handleAcceptance({ action: 'other' }, ENV, clients())).rejects.toMatchObject({ name: 'InvalidEvent' });
    await expect(handleAcceptance({}, ENV, clients())).rejects.toMatchObject({ name: 'InvalidEvent' });
  });

  it('a missing environment variable fails with its name', async () => {
    const { DRAIN_SECONDS: _drain, ...rest } = ENV;
    await expect(handleAcceptance({ action: 'acquireImport' }, rest, clients())).rejects.toThrow(
      'missing required env var: DRAIN_SECONDS',
    );
    await expect(
      handleAcceptance({ action: 'acquireImport' }, { ...ENV, DRAIN_SECONDS: 'soon' }, clients()),
    ).rejects.toThrow('DRAIN_SECONDS');
    await expect(
      handleAcceptance({ action: 'acquireImport' }, { ...ENV, KNOWLEDGE_BASE_ID: '' }, clients()),
    ).rejects.toThrow('KNOWLEDGE_BASE_ID');
  });

  it('a throttled dynamodb call in acquisition is a transient named error', async () => {
    const table = new FakeControlTable();
    table.failNext(new ProvisionedThroughputExceededException({ message: 'Throughput exceeded', $metadata: {} }));
    const event = { action: 'acquireImport', source: 'gitlab', execution: execution('run-2', NOW, 'ImportSource') };
    const error = await handleAcceptance(event, ENV, clients(table)).catch((e: unknown) => e);
    expect(error).toMatchObject({ name: TRANSIENT_ERROR_NAME });
    expect((error as Error).cause).toBeInstanceOf(ProvisionedThroughputExceededException);
    expect(table.items.size).toBe(0);
    // The retry (the same event, the call no longer throttled) acquires the source.
    expect(await handleAcceptance(event, ENV, clients(table))).toEqual({ acquired: true });
  });

  it('a throttled dynamodb call in acceptance is a transient named error', async () => {
    const table = new FakeControlTable();
    await imported(table);
    table.failNext(new ThrottlingException({ message: 'slow', $metadata: {} }), 'Put');
    await expect(
      handleAcceptance(
        { action: 'acceptIndexRequest', request: REQUEST, execution: execution('gitlab-run-1') },
        ENV,
        clients(table),
      ),
    ).rejects.toMatchObject({ name: 'TransientAwsError' });
    expect(table.get('lock#gitlab')?.lockOwner).toBe('import#run-1');
  });

  // A throttled Bedrock or Step Functions inspection is a failed inspection: the schedule skips (D-265). It is not a failure of the run, so there is nothing to retry.
  it('a throttled inspection skips the schedule', async () => {
    const table = new FakeControlTable();
    await imported(table);
    await accept({ request: REQUEST, execution: execution('gitlab-run-1') }, DATA_SOURCES, lockOf(table), NOW);
    const throttled = new ThrottlingException({ message: 'slow', $metadata: {} });
    const event = { action: 'acquireImport', source: 'gitlab', execution: execution('run-2', NOW, 'ImportSource') };
    expect(await handleAcceptance(event, ENV, clients(table, new FakeSfn(() => throttled)))).toEqual({
      acquired: false,
    });
    expect(
      await handleAcceptance(event, ENV, clients(table, new FakeSfn(() => 'FAILED'), new FakeBedrock([throttled]))),
    ).toEqual({ acquired: false });
    expect(table.get('lock#gitlab')?.lockOwner).toBe('index#gitlab-run-1');
  });

  it('a coding error is not made retryable', async () => {
    const table = new FakeControlTable();
    table.failNext(new TypeError('x'));
    await expect(
      handleAcceptance(
        { action: 'acquireImport', source: 'gitlab', execution: execution('run-2', NOW, 'ImportSource') },
        ENV,
        clients(table),
      ),
    ).rejects.toBeInstanceOf(TypeError);
  });
});
