// How ImportSource routes each error name that an importer call or the cleanup can throw, in the ASL simulator.
// Any error of a child call becomes the result `unsafe`; any error of the cleanup call goes to MarkLockDraining.
// Both paths mark draining, wait the drain, release, email the error name and send no indexing request.
// A name that the machine does not list for a retry is not retried. A cleanup that answers `done` with deferred
// scopes takes the same path, as `CleanupDeferred`.
// The simulator reads the `Catch` and `Retry` fields; it does not run a real Lambda or the drain wait.
import { describe, expect, it } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { Table, AttributeType } from 'aws-cdk-lib/aws-dynamodb';
import { Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { ImportSource } from '../infra/constructs/import-machine.js';
import { SOURCE_IMPORT_DEFAULTS } from '../infra/source-import-settings.js';
import { definitions, simulate, TaskFailure, type AslDefinition, type TaskCall } from './support/asl-simulator.js';
import { testApp } from './support/test-app.js';

const FN = 'arn:aws:lambda:eu-west-1:111111111111:function:importer';
const CL = 'arn:aws:lambda:eu-west-1:111111111111:function:cleanup';
const ACCEPT = 'arn:aws:lambda:eu-west-1:111111111111:function:accept';

const stack = new Stack(testApp(), 'ImportErrorRoutes', { env: { account: '111111111111', region: 'eu-west-1' } });
new ImportSource(stack, 'ImportSource', {
  topic: new Topic(stack, 'Ops'),
  requestQueue: new Queue(stack, 'Requests'),
  systemStateTable: new Table(stack, 'Control', { partitionKey: { name: 'pk', type: AttributeType.STRING } }),
  acceptFn: LambdaFunction.fromFunctionArn(stack, 'Accept', ACCEPT),
  sources: [
    {
      source: 'gitlab',
      importFn: LambdaFunction.fromFunctionArn(stack, 'Fn', FN),
      cleanupFn: LambdaFunction.fromFunctionArn(stack, 'Cl', CL),
      projectsOrSpaces: ['group/a', 'group/b'],
      settings: SOURCE_IMPORT_DEFAULTS.gitlab,
    },
  ],
  schedulesEnabled: false,
});
const DEF: AslDefinition = Object.values(definitions(Template.fromStack(stack)))[0]!;

const run = (override: (call: TaskCall) => unknown) =>
  simulate(
    DEF,
    (call: TaskCall): unknown => {
      const answer = override(call);
      if (answer !== undefined) return answer;
      if (call.state === 'AcquireSourceLock') return { Payload: { acquired: true } };
      if (call.state === 'CallImporter') return { Payload: { status: 'complete', partial: false } };
      if (call.state === 'CleanupRemovedContent') return { Payload: { status: 'done', deferred: 0 } };
      return {};
    },
    { input: { source: 'gitlab' } },
  );
const states = (r: { calls: TaskCall[] }) => r.calls.map((c) => c.state);
const email = (r: { calls: TaskCall[] }) =>
  (r.calls.find((c) => c.state === 'NotifyImportFailed')?.input as { Message: { error: string } } | undefined)?.Message;

// Every name that the importer or the cleanup throws today or after a refused AWS call.
const NAMES = [
  'ScopeOwned',
  'LockLost',
  'CorpusWriteRefused',
  'StateCorruptError',
  'ImportRequestInvalid',
  'StateConflict',
  'LockRecordInvalid',
  'InvalidEvent',
  'AccessDenied',
  'NoSuchBucket',
  'TimeoutError',
  'InternalError',
  'SomethingNew',
];

describe('an error of an importer call', () => {
  it.each(NAMES)(
    '%s: the child answers unsafe; every item runs; mark draining, drain, release, 1 email naming it, no request',
    (name) => {
      const r = run((c) => {
        if (
          c.state === 'CallImporter' &&
          (c.input as { Payload: { projectOrSpace: string } }).Payload.projectOrSpace === 'group/b'
        )
          throw new TaskFailure(name);
        return undefined;
      });
      expect(states(r).filter((s) => s === 'CallImporter')).toHaveLength(2);
      expect(states(r)).not.toContain('CleanupRemovedContent');
      expect(states(r)).not.toContain('SendIndexRequest');
      expect(r.visited.slice(-5)).toEqual([
        'MarkLockDraining',
        'WaitForDrain',
        'ReleaseSourceLock',
        'NotifyImportFailed',
        'ImportFailed',
      ]);
      expect(email(r)!.error).toBe(name);
    },
  );
});

describe('an error of the cleanup call', () => {
  it.each(NAMES)('%s: mark draining, drain, release, 1 email naming it, no request', (name) => {
    const r = run((c) => {
      if (c.state === 'CleanupRemovedContent') throw new TaskFailure(name);
      return undefined;
    });
    expect(states(r)).toEqual(expect.not.arrayContaining(['SendIndexRequest']));
    expect(states(r).filter((s) => s === 'CleanupRemovedContent')).toHaveLength(1); // no retry
    expect(r.visited.slice(-5)).toEqual([
      'MarkLockDraining',
      'WaitForDrain',
      'ReleaseSourceLock',
      'NotifyImportFailed',
      'ImportFailed',
    ]);
    expect(email(r)!.error).toBe(name);
  });

  it('deferred scopes: mark draining, drain, release, CleanupDeferred, no request', () => {
    const r = run((c) =>
      c.state === 'CleanupRemovedContent' ? { Payload: { status: 'done', deferred: 2 } } : undefined,
    );
    expect(states(r)).not.toContain('SendIndexRequest');
    expect(r.visited.slice(-5)).toEqual([
      'MarkLockDraining',
      'WaitForDrain',
      'ReleaseSourceLock',
      'NotifyImportFailed',
      'ImportFailed',
    ]);
    expect(email(r)!.error).toBe('CleanupDeferred');
  });
});

// Every route into ReleaseSourceLock sets the error first, so the email always names why the import failed.
describe('a failed ReleaseSourceLock', () => {
  const fail = (state: string, name: string) => (c: TaskCall) => {
    if (c.state === state) throw new TaskFailure(name);
    return undefined;
  };
  const ROUTES: [string, string, (c: TaskCall) => unknown][] = [
    ['the acquisition fails', 'TransientAwsError', fail('AcquireSourceLock', 'TransientAwsError')],
    ['an importer call fails', 'AccessDenied', fail('CallImporter', 'AccessDenied')],
    ['the cleanup fails', 'NoSuchBucket', fail('CleanupRemovedContent', 'NoSuchBucket')],
    ['the index request is not sent', 'SQS.SdkClientException', fail('SendIndexRequest', 'SQS.SdkClientException')],
    [
      'every listing fails',
      'ListingUnavailable',
      (c) => (c.state === 'CallImporter' ? { Payload: { status: 'failed', error: 'ListingUnavailable' } } : undefined),
    ],
  ];

  it.each(ROUTES)('%s: the email keeps %s and adds the release error', (_, original, route) => {
    const r = run((c) => {
      if (c.state === 'ReleaseSourceLock') throw new TaskFailure('DynamoDB.InternalServerErrorException');
      return route(c);
    });
    expect(states(r).filter((s) => s === 'NotifyImportFailed')).toHaveLength(1);
    expect(email(r)!.error).toBe(
      `${original} (ReleaseSourceLock failed with DynamoDB.InternalServerErrorException: the source lock may still be held)`,
    );
    expect(r.end.state).toBe('ImportFailed');
  });

  it.each(ROUTES)('%s: a lock that another run holds adds nothing to %s', (_, original, route) => {
    const r = run((c) => {
      if (c.state === 'ReleaseSourceLock') throw new TaskFailure('DynamoDB.ConditionalCheckFailedException');
      return route(c);
    });
    expect(email(r)!.error).toBe(original);
  });
});

describe('retry blocks of the importer and cleanup calls', () => {
  it('retry only a refused call (Lambda.TooManyRequestsException), no other name', () => {
    const child = DEF.States.ImportProjectsOrSpaces!.ItemProcessor!;
    const retried = (state: { Retry?: { ErrorEquals: string[] }[] }) =>
      (state.Retry ?? []).flatMap((r) => r.ErrorEquals);
    expect(retried(child.States.CallImporter as never)).toEqual(['Lambda.TooManyRequestsException']);
    expect(retried(DEF.States.CleanupRemovedContent as never)).toEqual(['Lambda.TooManyRequestsException']);
  });
});
