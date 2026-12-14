// Twin of test_index_consumer.py. The SQS consumer (ADR-0022): 1 indexing request starts 1 IndexSource run with
// a fixed name. The duplicate case uses the real `ExecutionAlreadyExists` class of the SDK.
import { beforeEach, describe, expect, it } from 'vitest';
import { ThrottlingException } from '@aws-sdk/client-bedrock-agent';
import { stableJson } from '../core/formats.js';
import { NAME_LIMIT, executionName } from '../core/index-request.js';
import { RunConflict, handle, type SqsEvent } from '../handlers/index-consumer.js';
import { FakeSfn, SYNC_PROTOCOL, executionExists, quietLogs } from './support/fake-control.js';

const ARN = 'arn:aws:states:eu-west-1:111111111111:stateMachine:IndexSource';
const REQUEST = SYNC_PROTOCOL.indexRequest.example;

const message = (request: unknown): SqsEvent => ({ Records: [{ messageId: 'm1', body: JSON.stringify(request) }] });

/** A fake Step Functions client: the stored input of an existing run is the contract example. */
const sfnWith = (startError?: Error, existing: unknown = { request: REQUEST }): FakeSfn =>
  new FakeSfn(() => 'RUNNING', startError, JSON.stringify(existing));

beforeEach(() => {
  quietLogs();
});

describe('TestSyncConsumer', () => {
  it('a request starts 1 run named after source and export with the request as input', async () => {
    const sfn = sfnWith();
    await handle(message(REQUEST), sfn, ARN);
    expect(sfn.starts).toEqual([{ stateMachineArn: ARN, name: 'gitlab-run-1', input: stableJson({ request: REQUEST }) }]);
  });

  it('a duplicate message gives the same name and input', async () => {
    const first = sfnWith();
    const second = sfnWith();
    await handle(message(REQUEST), first, ARN);
    await handle(message(Object.fromEntries(Object.entries(REQUEST).reverse())), second, ARN);
    expect(first.starts).toEqual(second.starts);
  });

  it('an already started run with the same request is a duplicate', async () => {
    const sfn = sfnWith(executionExists());
    await handle(message(REQUEST), sfn, ARN);
    // The stored input is read from the run with that name (the state machine ARN as an execution ARN).
    expect(sfn.describes).toEqual(['arn:aws:states:eu-west-1:111111111111:execution:IndexSource:gitlab-run-1']);
  });

  it('the same name with a different request fails the message', async () => {
    const sfn = sfnWith(executionExists(), { request: { ...REQUEST, outcome: 'incomplete' } });
    await expect(handle(message(REQUEST), sfn, ARN)).rejects.toThrow(/different request/);
    await expect(handle(message(REQUEST), sfn, ARN)).rejects.toBeInstanceOf(RunConflict);
    await expect(handle(message(REQUEST), sfn, ARN)).rejects.toMatchObject({ name: 'RunConflict' });
  });

  it('any other start error fails the message so sqs retries then dead letters it', async () => {
    const throttled = new ThrottlingException({ message: 'throttled', $metadata: {} });
    await expect(handle(message(REQUEST), sfnWith(new RuntimeError('throttled')), ARN)).rejects.toThrow(RuntimeError);
    await expect(handle(message(REQUEST), sfnWith(throttled), ARN)).rejects.toBe(throttled);
  });

  it('a message without a source or an export id is refused', async () => {
    const { source: _source, ...withoutSource } = REQUEST;
    for (const request of [withoutSource, { ...REQUEST, importId: '' }, [REQUEST]]) {
      const sfn = sfnWith();
      await expect(handle(message(request), sfn, ARN), JSON.stringify(request)).rejects.toMatchObject({ name: 'RequestRejected' });
      expect(sfn.starts).toEqual([]);
    }
  });

  it('a long export id gives a stable name within 80 characters', () => {
    const name = executionName('confluence', 'x'.repeat(80));
    expect(name.length).toBeLessThanOrEqual(NAME_LIMIT);
    expect(name.startsWith('confluence-')).toBe(true);
    expect(name).toBe(executionName('confluence', 'x'.repeat(80)));
    expect(name).not.toBe(executionName('confluence', `${'x'.repeat(79)}y`));
  });

  // Added: the name is exactly 80 characters at the limit and the plain form below it; a body that is not
  // JSON is refused; every record of a batch is handled in order.
  it('a name at the limit is kept and 1 character more is hashed', () => {
    const exact = 'x'.repeat(NAME_LIMIT - 'gitlab-'.length);
    expect(executionName('gitlab', exact)).toBe(`gitlab-${exact}`);
    const hashed = executionName('gitlab', `${exact}y`);
    expect(hashed).toMatch(/^gitlab-[0-9a-f]{64}$/); // the whole SHA-256: 71 characters, within the limit
  });

  it('a body that is not json is refused', async () => {
    await expect(handle({ Records: [{ body: '{nope' }] }, sfnWith(), ARN)).rejects.toMatchObject({ name: 'RequestRejected' });
  });

  it('every record of a batch starts its own run', async () => {
    const sfn = sfnWith();
    const second = { ...REQUEST, source: 'confluence', importId: 'run-2' };
    await handle({ Records: [{ body: JSON.stringify(REQUEST) }, { body: JSON.stringify(second) }] }, sfn, ARN);
    expect(sfn.starts.map((s) => s.name)).toEqual(['gitlab-run-1', 'confluence-run-2']);
  });
});

class RuntimeError extends Error {}
