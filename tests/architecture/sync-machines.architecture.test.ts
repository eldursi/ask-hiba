// Architecture test: the ImportSource machine and its wiring into
// AskHibaIngestionStack, run in the ASL simulator. 1 execution per source; this is the 1 home for its paths.
// The project-or-space child: import-batch-steps.test.ts. IndexSource: index-machine.test.ts.
// The schedules: architecture/sync-cadence.
import { describe, it, expect } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { Table, AttributeType } from 'aws-cdk-lib/aws-dynamodb';
import { Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { ImportSource } from '../../infra/constructs/import-machine.js';
import { IMPORT_LOCK, INDEX_LOCK, SYNC_TIMING } from '../../infra/constructs/sync-timing.js';
import { SOURCE_IMPORT_DEFAULTS } from '../../infra/source-import-settings.js';
import { synthIngestion } from '../support/synth.js';
import {
  definitions,
  simulate,
  TaskFailure,
  type AslDefinition,
  type AslState,
  type TaskCall,
} from '../support/asl-simulator.js';
import { testApp } from '../support/test-app.js';
import syncProtocol from '../../contracts/sync-protocol.contract.json' with { type: 'json' };
import sourceRecord from '../../contracts/source-record.contract.json' with { type: 'json' };

const SOURCES = ['gitlab', 'confluence'] as const;
const FN = (s: string) => `arn:aws:lambda:eu-west-1:111111111111:function:${s}`;
const CL = (s: string) => `arn:aws:lambda:eu-west-1:111111111111:function:cleanup-${s}`;
const ACCEPT = 'arn:aws:lambda:eu-west-1:111111111111:function:accept';
const ITEMS = { gitlab: ['group/a', 'group/b', 'group/c'], confluence: ['SPACE'] } as const;
const EXECUTION = 'arn:aws:states:eu-west-1:111111111111:execution:Machine:exec-1';
const STARTED = '2026-11-19T03:00:04.123Z';
const OWNER = 'import#exec-1';
// The simulator's execution start, in whole seconds (`utc_iso`).
const CAPTURED = '2026-11-19T03:00:04Z';

const stack = new Stack(testApp(), 'SyncMachinesTest', { env: { account: '111111111111', region: 'eu-west-1' } });
new ImportSource(stack, 'ImportSource', {
  topic: new Topic(stack, 'Ops'),
  requestQueue: new Queue(stack, 'Requests'),
  systemStateTable: new Table(stack, 'Control', { partitionKey: { name: 'pk', type: AttributeType.STRING } }),
  acceptFn: LambdaFunction.fromFunctionArn(stack, 'Accept', ACCEPT),
  sources: SOURCES.map((source) => ({
    source,
    importFn: LambdaFunction.fromFunctionArn(stack, `Fn-${source}`, FN(source)),
    cleanupFn: LambdaFunction.fromFunctionArn(stack, `Cl-${source}`, CL(source)),
    projectsOrSpaces: ITEMS[source],
    settings: SOURCE_IMPORT_DEFAULTS[source],
  })),
  schedulesEnabled: false,
});
const template = Template.fromStack(stack);
const DEF: AslDefinition = Object.values(definitions(template))[0]!;
const CHILD = DEF.States.ImportProjectsOrSpaces!.ItemProcessor!;

const payloadOf = (c: TaskCall) => (c.input as { Payload: Record<string, unknown> }).Payload;
const COMPLETE = { status: 'complete', partial: false };
// A green acceptance Lambda, importer, cleanup and table; `override` answers 1 call first (throw a TaskFailure to fail it).
const handler = (override: (call: TaskCall) => unknown = () => undefined) => {
  return (call: TaskCall): unknown => {
    const answer = override(call);
    if (answer !== undefined) return answer;
    if (call.state === 'AcquireSourceLock') return { Payload: { acquired: true } };
    if (call.state === 'CallImporter') return { Payload: COMPLETE };
    if (call.state === 'CleanupRemovedContent') return { Payload: { status: 'done', deferred: 0 } };
    return {};
  };
};
const run = (source: string, override?: (call: TaskCall) => unknown, input: Record<string, unknown> = {}) =>
  simulate(DEF, handler(override), { input: { source, ...input } });
const calls = (r: { calls: TaskCall[] }, state: string) => r.calls.filter((c) => c.state === state);
const states = (r: { calls: TaskCall[] }) => r.calls.map((c) => c.state);
const request = (r: { calls: TaskCall[] }) =>
  (calls(r, 'SendIndexRequest')[0]?.input as { MessageBody: Record<string, unknown> } | undefined)?.MessageBody;
const email = (r: { calls: TaskCall[] }) =>
  (
    calls(r, 'NotifyImportFailed')[0]?.input as
      | { Message: { source: string; error: string; execution: string } }
      | undefined
  )?.Message;
const itemOf = (c: TaskCall) => payloadOf(c).projectOrSpace;
// Answers `item`'s worker calls with `answer`.
const answerFor = (item: string, answer: Record<string, unknown>) => (c: TaskCall) =>
  c.state === 'CallImporter' && itemOf(c) === item ? { Payload: answer } : undefined;
const failItem = (item: string, error: string) => (c: TaskCall) => {
  if (c.state === 'CallImporter' && itemOf(c) === item) throw new TaskFailure(error);
  return undefined;
};
const cleanupAnswers = (...answers: Record<string, unknown>[]) => {
  let n = 0;
  return (c: TaskCall) =>
    c.state === 'CleanupRemovedContent' ? { Payload: answers[Math.min(n++, answers.length - 1)] } : undefined;
};
const both =
  (...fs: ((c: TaskCall) => unknown)[]) =>
  (c: TaskCall) =>
    fs.reduce<unknown>((a, f) => a ?? f(c), undefined);

describe('ImportSource: 1 execution per source', () => {
  it('has the 15 approved top-level states and the 5-state child, whatever the number of sources', () => {
    expect(Object.keys(DEF.States).sort()).toEqual(
      [
        'AcquireSourceLock',
        'SourceLockAcquired?',
        'CleanupRemovedContent',
        'WaitForDrain',
        'ImportFailed',
        'ImportProjectsOrSpaces',
        'CheckCleanupAndResults',
        'ImportSafe?',
        'MarkLockDraining',
        'NotifyImportFailed',
        'ReleaseSourceLock',
        'RequestSent',
        'SelectSource',
        'SendIndexRequest',
        'Skipped',
      ].sort(),
    );
    expect(Object.keys(CHILD.States)).toHaveLength(5);
    expect(DEF.StartAt).toBe('SelectSource');
    expect(DEF.QueryLanguage).toBe('JSONata');
  });

  it('ok: checks ownership through the acceptance Lambda, imports every item, cleans up, sends 1 request with the contract keys', () => {
    const r = run('gitlab');
    expect(r.end).toEqual({ state: 'RequestSent', type: 'Succeed' });
    expect(states(r)).toEqual([
      'AcquireSourceLock',
      'CallImporter',
      'CallImporter',
      'CallImporter',
      'CleanupRemovedContent',
      'SendIndexRequest',
    ]);
    expect(calls(r, 'AcquireSourceLock')[0]!.input).toEqual({
      FunctionName: ACCEPT,
      Payload: {
        action: 'acquireImport',
        source: 'gitlab',
        execution: { Id: EXECUTION, Name: 'exec-1', StartTime: STARTED },
      },
    });
    expect(calls(r, 'CallImporter').map((c) => c.input)).toEqual(
      ITEMS.gitlab.map((projectOrSpace) => ({
        FunctionName: FN('gitlab'),
        Payload: { source: 'gitlab', projectOrSpace, owner: OWNER },
      })),
    );
    expect(calls(r, 'CleanupRemovedContent')[0]!.input).toEqual({
      FunctionName: CL('gitlab'),
      Payload: { source: 'gitlab', owner: OWNER },
    });
    expect(request(r)).toEqual({
      source: 'gitlab',
      importId: 'exec-1',
      snapshotCapturedAt: CAPTURED,
      importComplete: true,
      partial: false,
    });
    expect(Object.keys(request(r)!).sort()).toEqual([...syncProtocol.indexRequest.keys].sort());
  });

  it('each source calls only its own importer and cleanup; the other source runs the same definition', () => {
    const r = run('confluence');
    expect(calls(r, 'CallImporter').map((c) => c.input)).toEqual([
      { FunctionName: FN('confluence'), Payload: { source: 'confluence', projectOrSpace: 'SPACE', owner: OWNER } },
    ]);
    expect(calls(r, 'CleanupRemovedContent')[0]!.input).toMatchObject({ FunctionName: CL('confluence') });
    expect(payloadOf(calls(r, 'AcquireSourceLock')[0]!)).toMatchObject({ source: 'confluence' });
    expect(request(r)).toMatchObject({ source: 'confluence', importComplete: true });
  });

  // Source independence: no state reads another source, so a GitLab failure cannot reach a Confluence execution.
  it('source independence: GitLab fails while Confluence sends its request', () => {
    const gitlab = run('gitlab', failItem('group/a', 'LockLost'));
    const confluence = run('confluence');
    expect(gitlab.end.state).toBe('ImportFailed');
    expect(request(gitlab)).toBeUndefined();
    expect(confluence.end.state).toBe('RequestSent');
    expect(JSON.stringify(DEF)).not.toMatch(/"Parallel"|\$states\.input\.sources/);
  });

  it('an unknown or missing source fails before any call', () => {
    for (const input of [{ source: 'jira' }, {}]) {
      const r = simulate(DEF, handler(), { input });
      expect(r).toMatchObject({
        status: 'FAILED',
        error: 'States.QueryEvaluationError',
        end: { state: 'SelectSource' },
      });
      expect(r.calls).toEqual([]);
    }
  });

  it('the importer, cleanup and list come from the definition, never from the input', () => {
    const r = run('gitlab', undefined, { functionArn: 'arn:evil', cleanupArn: 'arn:evil', projectsOrSpaces: ['evil'] });
    expect(r.calls.every((c) => !JSON.stringify(c.input).includes('evil'))).toBe(true);
  });

  it('ownership held by a running execution or an active job: the acceptance Lambda answers false; skip with 1 call, no release, no email', () => {
    const r = run('gitlab', (c) => (c.state === 'AcquireSourceLock' ? { Payload: { acquired: false } } : undefined));
    expect(r.end).toEqual({ state: 'Skipped', type: 'Succeed' });
    expect(states(r)).toEqual(['AcquireSourceLock']);
  });

  it('a lost acquisition answer is retried: the same execution gets its own record back', () => {
    const r = run('gitlab', (c) => {
      if (c.state === 'AcquireSourceLock' && c.attempt === 0) throw new TaskFailure('States.Timeout');
      return undefined;
    });
    expect(states(r).slice(0, 3)).toEqual(['AcquireSourceLock', 'AcquireSourceLock', 'CallImporter']);
    expect(r.end.state).toBe('RequestSent');
  });

  it('an acquisition that fails: release (an earlier attempt may have written), no drain, 1 email', () => {
    const r = run('gitlab', (c) => {
      if (c.state === 'AcquireSourceLock') throw new TaskFailure('KeyError');
    });
    expect(states(r)).toEqual(['AcquireSourceLock', 'ReleaseSourceLock', 'NotifyImportFailed']);
    expect(r.visited).not.toContain('WaitForDrain');
    expect(email(r)).toEqual({ source: 'gitlab', error: 'KeyError', execution: EXECUTION });
    expect(r.end.state).toBe('ImportFailed');
  });

  it('the release is native, conditional on this owner, for this source only', () => {
    const r = run('gitlab', (c) => {
      if (c.state === 'AcquireSourceLock') throw new TaskFailure('KeyError');
    });
    expect(calls(r, 'ReleaseSourceLock')[0]!.input).toEqual({
      TableName: 'TOKEN',
      Key: { pk: { S: 'lock#gitlab' } },
      ConditionExpression: sourceRecord.lock.conditions.release,
      ExpressionAttributeValues: { ':me': { S: OWNER } },
    });
  });

  // A request sent near the 12 h timeout keeps the import ownership for the queue handoff.
  it('near-timeout queue handoff: a request sent at 11 h 59 min keeps ownership for IndexSource; nothing releases it', () => {
    const r = simulate(DEF, handler(), {
      input: { source: 'gitlab' },
      context: {
        Execution: { Name: 'exec-1', Id: EXECUTION, StartTime: '2026-11-19T00:00:59.000Z' },
        State: { EnteredTime: '2026-11-19T11:59:59.000Z' },
      },
    });
    expect(r.end.state).toBe('RequestSent');
    expect(states(r).at(-1)).toBe('SendIndexRequest');
    expect(states(r)).not.toContain('ReleaseSourceLock');
    expect(states(r)).not.toContain('MarkLockDraining');
    // The expiry is fixed from the start the acceptance Lambda receives: start + 12 h + 30 min.
    expect(payloadOf(calls(r, 'AcquireSourceLock')[0]!)).toMatchObject({
      execution: { StartTime: '2026-11-19T00:00:59.000Z' },
    });
    expect(IMPORT_LOCK.toSeconds()).toBe(SYNC_TIMING.importTimeout.toSeconds() + SYNC_TIMING.queueHandoff.toSeconds());
    expect((DEF as AslDefinition & { TimeoutSeconds: number }).TimeoutSeconds).toBe(
      SYNC_TIMING.importTimeout.toSeconds(),
    );
  });

  for (const error of [
    'LockLost',
    'ScopeOwned',
    'CorpusWriteRefused',
    'StateCorruptError',
    'Sandbox.Timedout',
    'States.Timeout',
    'Lambda.ServiceException',
  ]) {
    it(`an item whose call ends in ${error}: other items run; mark draining, drain ${SYNC_TIMING.drainWait.toSeconds()} s, release, 1 email naming it`, () => {
      const r = run('gitlab', failItem('group/b', error));
      expect(calls(r, 'CallImporter')).toHaveLength(3);
      expect(states(r).slice(-3)).toEqual(['MarkLockDraining', 'ReleaseSourceLock', 'NotifyImportFailed']);
      expect(states(r)).not.toContain('CleanupRemovedContent'); // cleanup runs only after a clean Map
      expect(r.visited.slice(-5)).toEqual([
        'MarkLockDraining',
        'WaitForDrain',
        'ReleaseSourceLock',
        'NotifyImportFailed',
        'ImportFailed',
      ]);
      expect(email(r)!.error).toBe(error);
      expect(request(r)).toBeUndefined();
    });
  }

  it('MarkLockDraining sets draining and drainUntil (now + 960 s, whole seconds) on the owner condition', () => {
    const r = run('gitlab', failItem('group/b', 'LockLost'));
    expect(calls(r, 'MarkLockDraining')[0]!.input).toEqual({
      TableName: 'TOKEN',
      Key: { pk: { S: 'lock#gitlab' } },
      UpdateExpression: 'SET draining = :true, drainUntil = :until',
      ConditionExpression: sourceRecord.lock.conditions.release,
      ExpressionAttributeValues: {
        ':me': { S: OWNER },
        ':true': { BOOL: true },
        ':until': { S: '2026-11-19T03:56:00Z' },
      },
    });
    expect(DEF.States.WaitForDrain!.Seconds).toBe(SYNC_TIMING.drainWait.toSeconds());
    expect(Number(DEF.States.WaitForDrain!.Seconds)).toBeGreaterThan(SYNC_TIMING.importerLambdaTimeout.toSeconds());
  });

  // Without the draining flag a 960 s wait fences no importer call that
  // starts late, so a failed MarkLockDraining keeps ownership; the next schedule recovers after expiry + drain.
  for (const error of ['DynamoDB.ConditionalCheckFailedException', 'DynamoDB.ThrottlingException', 'States.Timeout']) {
    it(`MarkLockDraining fails (${error}): no drain, no release, 1 email, ImportFailed`, () => {
      const r = run(
        'gitlab',
        both(
          (c) => {
            if (c.state === 'MarkLockDraining') throw new TaskFailure(error);
            return undefined;
          },
          failItem('group/b', 'LockLost'),
        ),
      );
      expect(states(r)).not.toContain('ReleaseSourceLock');
      expect(r.visited).not.toContain('WaitForDrain');
      expect(r.visited.slice(-2)).toEqual(['NotifyImportFailed', 'ImportFailed']);
      // The email keeps the original error and says that MarkLockDraining failed, so the lock stays held.
      expect(email(r)!.error).toBe(
        `LockLost (MarkLockDraining failed with ${error}: the source lock stays held until its expiry plus ${SYNC_TIMING.drainWait.toSeconds()} s)`,
      );
      expect(request(r)).toBeUndefined();
    });
  }

  // The execution-history quota ends an execution that never stops. A terminated execution sends no request and
  // keeps its saved progress and ownership; the next schedule recovers after expiry and drain, and resumes.
  it('cleanup continuation surviving termination: no index request, no release, the same owner on every call', () => {
    const seen: TaskCall[] = [];
    const terminated = new Error('ExecutionFailed: history limit');
    expect(() =>
      simulate(
        DEF,
        (c) => {
          seen.push(c);
          if (c.state === 'CleanupRemovedContent' && seen.filter((x) => x.state === c.state).length > 200)
            throw terminated;
          return handler(cleanupAnswers({ status: 'more', deferred: 0 }))(c);
        },
        { input: { source: 'gitlab' } },
      ),
    ).toThrow(terminated);
    const names = seen.map((c) => c.state);
    expect(names.filter((n) => n === 'CleanupRemovedContent')).toHaveLength(201);
    for (const absent of ['SendIndexRequest', 'ReleaseSourceLock', 'MarkLockDraining', 'NotifyImportFailed'])
      expect(names).not.toContain(absent);
    expect(
      new Set(seen.filter((c) => c.state === 'CleanupRemovedContent').map((c) => JSON.stringify(c.input))).size,
    ).toBe(1);
  });

  it('a failed cleanup: drain, release, 1 email, no request', () => {
    const r = run('gitlab', (c) => {
      if (c.state === 'CleanupRemovedContent') throw new TaskFailure('ValueError');
    });
    expect(r.visited.slice(-5)).toEqual([
      'MarkLockDraining',
      'WaitForDrain',
      'ReleaseSourceLock',
      'NotifyImportFailed',
      'ImportFailed',
    ]);
    expect(email(r)!.error).toBe('ValueError');
    expect(request(r)).toBeUndefined();
  });

  it('cleanup done with deferred scopes: no index request, mark draining, drain, release, CleanupDeferred in the email', () => {
    const r = run('gitlab', cleanupAnswers({ status: 'done', deferred: 1 }));
    expect(request(r)).toBeUndefined();
    expect(calls(r, 'SendIndexRequest')).toHaveLength(0);
    expect(r.visited.slice(-5)).toEqual([
      'MarkLockDraining',
      'WaitForDrain',
      'ReleaseSourceLock',
      'NotifyImportFailed',
      'ImportFailed',
    ]);
    expect(email(r)!.error).toBe('CleanupDeferred');
    expect(r.end.state).toBe('ImportFailed');
  });

  it('cleanup answers more twice, then done: it loops, then proceeds', () => {
    const r = run(
      'gitlab',
      cleanupAnswers({ status: 'more', deferred: 0 }, { status: 'more', deferred: 0 }, { status: 'done', deferred: 0 }),
    );
    expect(calls(r, 'CleanupRemovedContent')).toHaveLength(3);
    expect(r.end.state).toBe('RequestSent');
  });

  it('a Map with complete, failed DocumentReadFailed and unsafe children: the failure path, cleanup never entered', () => {
    const r = run(
      'gitlab',
      both(answerFor('group/b', { status: 'failed', error: 'DocumentReadFailed' }), failItem('group/c', 'ScopeOwned')),
    );
    expect(calls(r, 'CallImporter')).toHaveLength(3);
    expect(states(r)).not.toContain('CleanupRemovedContent');
    expect(r.visited.slice(-5)).toEqual([
      'MarkLockDraining',
      'WaitForDrain',
      'ReleaseSourceLock',
      'NotifyImportFailed',
      'ImportFailed',
    ]);
    expect(email(r)!.error).toBe('ScopeOwned');
  });

  it('a malformed cleanup result: release without drain, 1 email, no request', () => {
    for (const bad of [
      { status: 'done', deferred: 'x' },
      { status: 'done', deferred: -1 },
      { status: 'done', deferred: 1.5 },
      { status: 'odd', deferred: 0 },
      { status: 'done' },
      { deferred: 0 },
    ]) {
      const r = run('gitlab', cleanupAnswers(bad));
      expect(request(r)).toBeUndefined();
      expect(r.visited.slice(-4)).toEqual([
        'CheckCleanupAndResults',
        'ReleaseSourceLock',
        'NotifyImportFailed',
        'ImportFailed',
      ]);
      expect(email(r)!.error).toBe('InvalidImportResult');
    }
  });

  // Partial freshness only when every other item completed: a narrow exception the owner approved.
  describe('unreadable items and incomplete imports', () => {
    const listing = { status: 'failed', error: 'ListingUnavailable' };
    const unread = { status: 'failed', error: 'DocumentReadFailed' };

    it('1 unreadable project: the import is complete and partial', () => {
      expect(request(run('gitlab', answerFor('group/a', listing)))).toMatchObject({
        importComplete: true,
        partial: true,
      });
    });

    it('a complete item that excluded documents makes the import partial', () => {
      expect(request(run('gitlab', answerFor('group/a', { status: 'complete', partial: true })))).toMatchObject({
        importComplete: true,
        partial: true,
      });
    });

    it('a document that could not be read: incomplete; the request still goes (indexing what was written)', () => {
      expect(request(run('gitlab', answerFor('group/b', unread)))).toMatchObject({
        importComplete: false,
        partial: false,
      });
      expect(request(run('gitlab', both(answerFor('group/a', listing), answerFor('group/b', unread))))).toMatchObject({
        importComplete: false,
        partial: true,
      });
    });

    it('every project unreadable is a source outage: no request, release without drain, 1 email', () => {
      const r = run('gitlab', (c) => (c.state === 'CallImporter' ? { Payload: listing } : undefined));
      expect(request(r)).toBeUndefined();
      expect(r.visited.slice(-4)).toEqual([
        'CheckCleanupAndResults',
        'ReleaseSourceLock',
        'NotifyImportFailed',
        'ImportFailed',
      ]);
      expect(email(r)!.error).toBe('ListingUnavailable');
    });

    it('an unreadable project beside unfinished cleanup sends nothing yet', () => {
      const r = run(
        'gitlab',
        both(
          answerFor('group/a', listing),
          cleanupAnswers({ status: 'more', deferred: 0 }, { status: 'done', deferred: 0 }),
        ),
      );
      expect(calls(r, 'CleanupRemovedContent')).toHaveLength(2);
      expect(request(r)).toMatchObject({ importComplete: true, partial: true });
    });
  });

  it('a Retry-After wait inside a child resumes the same item; the parent still sends', () => {
    let n = 0;
    const r = run('gitlab', (c) =>
      c.state === 'CallImporter' && itemOf(c) === 'group/a' && n++ === 0
        ? { Payload: { status: 'retry', retryAfterSeconds: 900 } }
        : undefined,
    );
    expect(r.visited).toContain('WaitForRetryAfter');
    expect(calls(r, 'CallImporter').filter((c) => itemOf(c) === 'group/a')).toHaveLength(2);
    expect(request(r)).toMatchObject({ importComplete: true });
  });

  it('a request whose send result stays unknown: 4 identical sends, then release without drain and 1 email', () => {
    const r = run('gitlab', (c) => {
      if (c.state === 'SendIndexRequest') throw new TaskFailure('SQS.SdkClientException');
    });
    const sends = calls(r, 'SendIndexRequest');
    expect(sends).toHaveLength(4);
    expect(new Set(sends.map((c) => JSON.stringify(c.input))).size).toBe(1);
    expect(r.visited).not.toContain('WaitForDrain');
    expect(states(r).slice(-2)).toEqual(['ReleaseSourceLock', 'NotifyImportFailed']);
    expect(email(r)!.error).toBe('SQS.SdkClientException');
  });

  it('a release that finds the record gone still emails the first error; a release that fails adds its own error to it', () => {
    const gone = run('gitlab', (c) => {
      if (c.state === 'CleanupRemovedContent') throw new TaskFailure('ValueError');
      if (c.state === 'ReleaseSourceLock') throw new TaskFailure('DynamoDB.ConditionalCheckFailedException');
      return undefined;
    });
    expect(email(gone)!.error).toBe('ValueError');
    const broken = run('gitlab', (c) => {
      if (c.state === 'CallImporter') throw new TaskFailure('Sandbox.Timedout');
      if (c.state === 'ReleaseSourceLock') throw new TaskFailure('DynamoDB.InternalServerErrorException');
      return undefined;
    });
    expect(email(broken)!.error).toBe(
      'Sandbox.Timedout (ReleaseSourceLock failed with DynamoDB.InternalServerErrorException: the source lock may still be held)',
    );
    expect(broken.end.state).toBe('ImportFailed');
  });

  describe('structure', () => {
    const flatten = (def: AslDefinition): [string, AslState][] =>
      Object.entries(def.States).flatMap(([n, s]): [string, AslState][] => [
        [n, s],
        ...(s.ItemProcessor ? [s.ItemProcessor] : []).flatMap(flatten),
      ]);
    const all = flatten(DEF);
    const lambdaTasks = all.filter(([, s]) => s.Type === 'Task' && String(s.Resource).includes(':lambda:'));

    it('the importer and cleanup Tasks: 960 s; only a refused call is retried; the ownership check: 30 s', () => {
      expect(lambdaTasks.map(([n]) => n).sort()).toEqual(
        ['AcquireSourceLock', 'CleanupRemovedContent', 'CallImporter'].sort(),
      );
      for (const name of ['CallImporter', 'CleanupRemovedContent']) {
        const s = all.find(([n]) => n === name)![1];
        expect(s.TimeoutSeconds, name).toBe(960);
        expect(
          s.Retry!.map((r) => r.ErrorEquals),
          name,
        ).toEqual([['Lambda.TooManyRequestsException']]);
      }
      expect(DEF.States.AcquireSourceLock!.TimeoutSeconds).toBe(30);
    });

    it('the Map is Distributed: 1 Standard child execution per project or space, no batching, no tolerated failure', () => {
      const map = DEF.States.ImportProjectsOrSpaces!;
      expect(map.ItemProcessor!.ProcessorConfig).toEqual({ Mode: 'DISTRIBUTED', ExecutionType: 'STANDARD' });
      expect(Object.keys(map)).not.toContain('ItemBatcher');
      expect(Object.keys(map)).not.toContain('ToleratedFailurePercentage');
      expect(map.MaxConcurrency).toBe('{% $states.input.concurrency %}');
      expect(JSON.stringify(map.ItemSelector)).not.toMatch(/\$(?!states)[a-z]/); // a Distributed Map reads no outer variable
    });

    it('no round, deadline, renewal, busy or search state or field remains', () => {
      expect(JSON.stringify(DEF)).not.toMatch(
        /maxRounds|deadline|cleanupRound|busy|RenewLock|ListIngestionJobs|SOURCE_LOCK/i,
      );
    });

    it('1 email in the definition, with exactly source, error and execution', () => {
      const sns = all.filter(([, s]) => String(JSON.stringify(s.Resource)).includes(':sns:'));
      expect(sns.map(([n]) => n)).toEqual(['NotifyImportFailed']);
      const message = (sns[0]![1].Arguments as { Message: Record<string, string> }).Message;
      expect(Object.keys(message).sort()).toEqual([...syncProtocol.opsAlertMessage.keys].sort());
    });

    it('may invoke only the importers, cleanups and the acceptance Lambda, write only the ownership records, send only to the queue', () => {
      const machineRef = { Ref: Object.keys(template.findResources('AWS::StepFunctions::StateMachine'))[0] };
      expect(
        startExecutionGrants(template)
          .filter((g) => g.role.startsWith('ImportSourceMachineRole'))
          .map((g) => g.resource),
      ).toEqual([machineRef]);
      const statements = Object.values(template.findResources('AWS::IAM::Policy')).flatMap(
        (p) =>
          p.Properties.PolicyDocument.Statement as {
            Action: string | string[];
            Resource: unknown;
            Condition?: unknown;
          }[],
      );
      const invokes = statements.filter((st) => [st.Action].flat().includes('lambda:InvokeFunction'));
      expect(
        invokes
          .flatMap((st) => [st.Resource].flat())
          .map(String)
          .filter((a) => !a.endsWith(':*'))
          .sort(),
      ).toEqual([ACCEPT, ...SOURCES.flatMap((s) => [FN(s), CL(s)])].sort());
      const dynamo = statements.filter((st) => [st.Action].flat().some((a) => a.startsWith('dynamodb:')));
      expect(dynamo).toHaveLength(1);
      expect([dynamo[0]!.Action].flat().sort()).toEqual(['dynamodb:DeleteItem', 'dynamodb:UpdateItem']);
      expect(dynamo[0]!.Condition).toEqual({
        'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': SOURCES.map((s) => `lock#${s}`) },
        Null: { 'dynamodb:LeadingKeys': 'false' },
      });
      const sends = statements.filter((st) => [st.Action].flat().includes('sqs:SendMessage'));
      expect(sends.map((st) => JSON.stringify(st.Resource)).sort()).toEqual([
        expect.stringContaining('ImportSourceScheduleDlq'),
        expect.stringContaining('Requests'),
      ]);
      expect(JSON.stringify(statements)).not.toContain('s3:PutObject');
    });
  });
});

// Step Functions has no resource-based policy, so only identity policies can start a machine: the
// test reads every StartExecution grant in the stack.
describe('ImportSource and IndexSource wired into AskHibaIngestionStack', () => {
  const wired = synthIngestion({ gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' });
  const machineId = (prefix: string) =>
    Object.keys(wired.findResources('AWS::StepFunctions::StateMachine')).find((id) => id.startsWith(prefix))!;
  // Every ingestion function has the handler `index.handler` (ADR-0025): find it by its construct id.
  const functionNamed = (idPrefix: string) =>
    Object.entries(wired.findResources('AWS::Lambda::Function')).find(([id]) => id.startsWith(idPrefix))!;
  const statementsOf = (role: string) =>
    Object.values(wired.findResources('AWS::IAM::Policy'))
      .filter((p) => (p.Properties.Roles as { Ref: string }[]).some((r) => r.Ref === role))
      .flatMap((p) => p.Properties.PolicyDocument.Statement as { Action: string | string[]; Resource: unknown }[]);

  it('only the queue consumer may start IndexSource; the schedule role and its own Distributed Map may start ImportSource', () => {
    const grants = startExecutionGrants(wired);
    expect(grants).toHaveLength(3);
    expect(grants.filter((g) => g.role.startsWith('ImportSourceMachineRole')).map((g) => g.resource)).toEqual([
      { Ref: machineId('ImportSource') },
    ]);
    expect(
      grants.find((g) => JSON.stringify(g.resource) === JSON.stringify({ Ref: machineId('IndexSource') }))?.role,
    ).toMatch(/^IndexSourceConsumerServiceRole/);
    expect(
      grants
        .filter((g) => JSON.stringify(g.resource) === JSON.stringify({ Ref: machineId('ImportSource') }))
        .map((g) => g.role)
        .sort(),
    ).toEqual([expect.stringMatching(/^ImportSourceMachineRole/), expect.stringMatching(/^ImportSourceScheduleRole/)]);
    const trust = Object.entries(wired.findResources('AWS::IAM::Role')).find(([id]) =>
      id.startsWith('ImportSourceScheduleRole'),
    )![1];
    expect(JSON.stringify(trust.Properties.AssumeRolePolicyDocument)).toContain('scheduler.amazonaws.com');
    expect(JSON.stringify(trust.Properties.AssumeRolePolicyDocument)).toContain('aws:SourceAccount');
  });

  // The scheduled ownership check: DescribeExecution on the holder, 1 Bedrock inspection, 1 conditional write.
  it('the acceptance Lambda checks ownership: fixed expiries, the holder executions of both machines, the source jobs', () => {
    const [, accept] = functionNamed('IndexSourceAcceptFn');
    expect(accept.Properties.Environment.Variables).toMatchObject({
      IMPORT_OWNERSHIP_SECONDS: String(IMPORT_LOCK.toSeconds()),
      INDEX_OWNERSHIP_SECONDS: String(INDEX_LOCK.toSeconds()),
      DRAIN_SECONDS: String(SYNC_TIMING.drainWait.toSeconds()),
    });
    const role = (accept.Properties.Role as { 'Fn::GetAtt': [string] })['Fn::GetAtt'][0];
    const statements = statementsOf(role);
    const describe = statements.filter((st) => [st.Action].flat().includes('states:DescribeExecution'));
    const text = JSON.stringify(describe.map((st) => st.Resource));
    for (const prefix of ['ImportSource', 'IndexSource']) expect(text).toContain(machineId(prefix));
    expect(text.match(/:execution:/g)).toHaveLength(2);
    expect(statements.some((st) => [st.Action].flat().includes('bedrock:ListIngestionJobs'))).toBe(true);
    expect(
      statements
        .filter((st) => [st.Action].flat().some((a) => a.startsWith('dynamodb:')))
        .flatMap((st) => [st.Action].flat())
        .sort(),
    ).toEqual(['dynamodb:GetItem', 'dynamodb:PutItem']);
  });

  // A batch is retried only when the importer refused it; reserved concurrency 1 makes a 2nd call a refusal.
  it('each importer has reserved concurrency 1, and may read but not write its ownership record', () => {
    const importers = Object.entries(wired.findResources('AWS::Lambda::Function')).filter(
      ([, fn]) => fn.Properties?.Environment?.Variables?.REQUESTS_PER_MINUTE !== undefined,
    ); // the 2 importers
    expect(importers.map(([, fn]) => fn.Properties.ReservedConcurrentExecutions)).toEqual([1, 1]);
    const roles = importers.map(([, fn]) => (fn.Properties.Role as { 'Fn::GetAtt': [string] })['Fn::GetAtt'][0]);
    const statements = roles.flatMap(statementsOf);
    const actions = statements.flatMap((st) => [st.Action].flat()).filter((a) => a.startsWith('dynamodb:'));
    expect(actions).toContain('dynamodb:GetItem');
    expect(statements.filter((st) => JSON.stringify(st).includes('lock#')).flatMap((st) => [st.Action].flat())).toEqual(
      ['dynamodb:GetItem', 'dynamodb:GetItem'],
    );
  });

  it('the corpus bucket has no event notification; the request travels by SQS only', () => {
    const [bucket] = Object.entries(wired.findResources('AWS::S3::Bucket')).filter(([id]) =>
      id.startsWith('CorpusBucket'),
    );
    expect(bucket![1].Properties.NotificationConfiguration).toBeUndefined();
    expect(wired.findResources('Custom::S3BucketNotifications')).toEqual({});
  });

  it('SyncNoRedrive denies states:RedriveExecution on the executions and Distributed Map child executions of both machines', () => {
    const [policy] = Object.entries(wired.findResources('AWS::IAM::ManagedPolicy')).filter(([id]) =>
      id.startsWith('SyncNoRedrive'),
    );
    expect(policy, 'the SyncNoRedrive managed policy').toBeDefined();
    const statements = policy![1].Properties.PolicyDocument.Statement as {
      Effect: string;
      Action: string;
      Resource: unknown[];
    }[];
    expect(statements).toHaveLength(1);
    expect(statements[0]).toMatchObject({ Effect: 'Deny', Action: 'states:RedriveExecution' });
    const resources = JSON.stringify(statements[0]!.Resource);
    for (const prefix of ['ImportSource', 'IndexSource']) expect(resources).toContain(machineId(prefix));
    expect(resources.match(/:execution:/g)).toHaveLength(4);
    expect(resources.match(/\/\*"/g)).toHaveLength(2); // `<machine>/*`: the child executions
  });
});

// Every IAM statement that allows states:StartExecution, with the role its policy is attached to.
const startExecutionGrants = (t: Template): { resource: unknown; role: string }[] => {
  return Object.values(t.findResources('AWS::IAM::Policy')).flatMap((p) => {
    const role = (p.Properties.Roles as { Ref: string }[])[0]!.Ref;
    return (p.Properties.PolicyDocument.Statement as { Action: string | string[]; Resource: unknown }[])
      .filter((st) => [st.Action].flat().includes('states:StartExecution'))
      .map((st) => ({ resource: st.Resource, role }));
  });
};
