// A Retry-After over 1 hour in the ImportSource workflow: the answers come from the real scope run (a source that asks
// for 2 hours), and the real ImportSource machine runs them in the ASL simulator. The machine itself has no wait cap.
import { describe, expect, it } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { Table, AttributeType } from 'aws-cdk-lib/aws-dynamodb';
import { Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { ImportSource } from '../infra/constructs/import-machine.js';
import { SOURCE_IMPORT_DEFAULTS } from '../infra/constructs/sync-timing.js';
import { WaitRequired } from '../ingestion/core/retry.js';
import type { ListOutcome, ReadResult, Ref, ScopeAdapter } from '../ingestion/core/scope-adapter.js';
import { Bucket } from '../ingestion/tests/support/adapter-run.js';
import { definitions, simulate, type TaskCall } from './support/asl-simulator.js';
import { testApp } from './support/test-app.js';

const ITEMS = { gitlab: ['group/a', 'group/b', 'group/c'], confluence: ['SPACE'] } as const;
const SOURCES = ['gitlab', 'confluence'] as const;
const fn = (name: string) => `arn:aws:lambda:eu-west-1:111111111111:function:${name}`;

const stack = new Stack(testApp(), 'WaitLimitWorkflowTest', { env: { account: '111111111111', region: 'eu-west-1' } });
new ImportSource(stack, 'ImportSource', {
  topic: new Topic(stack, 'Ops'),
  requestQueue: new Queue(stack, 'Requests'),
  systemStateTable: new Table(stack, 'Control', { partitionKey: { name: 'pk', type: AttributeType.STRING } }),
  acceptFn: LambdaFunction.fromFunctionArn(stack, 'Accept', fn('accept')),
  sources: SOURCES.map((source) => ({
    source,
    importFn: LambdaFunction.fromFunctionArn(stack, `Fn-${source}`, fn(source)),
    cleanupFn: LambdaFunction.fromFunctionArn(stack, `Cl-${source}`, fn(`cleanup-${source}`)),
    projectsOrSpaces: ITEMS[source],
    settings: SOURCE_IMPORT_DEFAULTS[source],
  })),
  schedulesEnabled: false,
});
const DEF = Object.values(definitions(Template.fromStack(stack)))[0]!;

/** The answer of the real scope run when the source asks for a 2 hour wait in a listing or in a read. */
const workerAnswer = async (
  source: 'gitlab' | 'confluence',
  where: 'listing' | 'read',
): Promise<Record<string, unknown>> => {
  const refs: Ref[] = [{ key: 'a.md', path: 'a.md', v: null }];
  const adapter: ScopeAdapter = {
    async list(): Promise<ListOutcome> {
      return where === 'listing'
        ? { wait: 7200, saved: null }
        : { done: { kind: 'delta', target: { branch: 'main', sha: 'c'.repeat(40) }, refs, removals: [] } };
    },
    async read(): Promise<ReadResult> {
      throw new WaitRequired(7200);
    },
    retryRef: (key) => ({ key, path: key, v: null }),
  };
  return { ...(await new Bucket(source).run(adapter, ITEMS[source][0], 1)) };
};

const payloadOf = (c: TaskCall) => (c.input as { Payload: Record<string, unknown> }).Payload;
const calls = (r: { calls: TaskCall[] }, state: string) => r.calls.filter((c) => c.state === state);
const request = (r: { calls: TaskCall[] }) =>
  (calls(r, 'SendIndexRequest')[0]?.input as { MessageBody: Record<string, unknown> } | undefined)?.MessageBody;
const email = (r: { calls: TaskCall[] }) =>
  (calls(r, 'NotifyImportFailed')[0]?.input as { Message: { error: string } } | undefined)?.Message;

/** The machine with `slow` items answered by `answer` and every other item complete. */
const execute = (source: 'gitlab' | 'confluence', slow: readonly string[], answer: Record<string, unknown>) => {
  return simulate(
    DEF,
    (call) => {
      if (call.state === 'AcquireSourceLock') return { Payload: { acquired: true } };
      if (call.state === 'CallImporter')
        return {
          Payload: slow.includes(payloadOf(call).projectOrSpace as string)
            ? answer
            : { status: 'complete', partial: false },
        };
      if (call.state === 'CleanupRemovedContent') return { Payload: { status: 'done', deferred: 0 } };
      return {};
    },
    { input: { source } },
  );
};

describe('a Retry-After over 1 hour in a listing', () => {
  it('fails that project; the others finish; no wait; the request goes with a partial import', async () => {
    const answer = await workerAnswer('gitlab', 'listing');
    expect(answer).toEqual({ status: 'failed', error: 'ListingUnavailable' });
    const r = execute('gitlab', ['group/a'], answer);
    expect(r.visited).not.toContain('WaitForRetryAfter');
    expect(calls(r, 'CallImporter')).toHaveLength(3);
    expect(request(r)).toMatchObject({ importComplete: true, partial: true });
    expect(r.end).toEqual({ state: 'RequestSent', type: 'Succeed' });
    expect(r.visited).not.toContain('ReleaseSourceLock'); // the lock goes to indexing
  });

  it.each(SOURCES)(
    'every %s item over the limit is the all-unreadable case: no request, release, 1 email',
    async (source) => {
      const answer = await workerAnswer(source, 'listing');
      const r = execute(source, ITEMS[source], answer);
      expect(r.visited).not.toContain('WaitForRetryAfter');
      expect(request(r)).toBeUndefined();
      expect(r.visited.slice(-4)).toEqual([
        'CheckCleanupAndResults',
        'ReleaseSourceLock',
        'NotifyImportFailed',
        'ImportFailed',
      ]);
      expect(email(r)!.error).toBe('ListingUnavailable');
    },
  );
});

describe('a Retry-After over 1 hour in a document read', () => {
  it('fails that project; the others finish; no wait; the request goes and the import is not complete', async () => {
    const answer = await workerAnswer('gitlab', 'read');
    expect(answer).toEqual({ status: 'failed', error: 'DocumentReadFailed' });
    const r = execute('gitlab', ['group/a'], answer);
    expect(r.visited).not.toContain('WaitForRetryAfter');
    expect(calls(r, 'CallImporter')).toHaveLength(3);
    expect(request(r)).toMatchObject({ importComplete: false, partial: false });
    expect(r.end).toEqual({ state: 'RequestSent', type: 'Succeed' });
    expect(r.visited).not.toContain('ReleaseSourceLock');
  });

  it.each(SOURCES)(
    'every %s item over the limit still sends the request, with importComplete false',
    async (source) => {
      const r = execute(source, ITEMS[source], await workerAnswer(source, 'read'));
      expect(r.visited).not.toContain('WaitForRetryAfter');
      expect(request(r)).toMatchObject({ importComplete: false });
      expect(r.end).toEqual({ state: 'RequestSent', type: 'Succeed' });
    },
  );
});
