// DynamoCostGuard against mock clients: 1 strongly consistent GetItem on the Spend stop, then 1
// conditional UpdateItem on the day counter, with no transaction.
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { DynamoCostGuard } from './dynamo-cost-guard.js';
import type { AwsSendClient } from '../aws-send-client.js';
import { namedError as awsError } from '../test-support/clients.js';
import { withRequestDeadline } from '../../modules/serving/request-deadline.js';

const CFG = { tableName: 'cost', dailyCap: 40 };
const NOW_MS = Date.parse('2026-06-22T12:00:00Z');

type Input = Record<string, any>;
const isGet = (input: Input): boolean => input.UpdateExpression === undefined;

// A mock doc client: `onGet` answers the Spend stop read, `onUpdate` the counter update.
const mockClient = (
  onGet: (input: Input) => unknown = () => ({}),
  onUpdate: (input: Input) => unknown = () => ({}),
): AwsSendClient & { inputs: Input[]; gets: Input[]; updates: Input[] } => {
  const inputs: Input[] = [];
  const gets: Input[] = [];
  const updates: Input[] = [];
  return {
    inputs,
    gets,
    updates,
    async send(c: any) {
      inputs.push(c.input);
      if (isGet(c.input)) {
        gets.push(c.input);
        return onGet(c.input);
      }
      updates.push(c.input);
      return onUpdate(c.input);
    },
  };
};

const engaged = (value: unknown) => () => ({ Item: { pk: 'spend-stop', engaged: value } });

describe('DynamoCostGuard (mock client, no AWS calls)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW_MS);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('reads the Spend stop with a strongly consistent GetItem, then updates the counter', async () => {
    const client = mockClient();
    const res = await new DynamoCostGuard(client, CFG, client).authorizeAnswer();
    expect(res).toEqual({ ok: true, value: undefined });
    expect(client.inputs).toHaveLength(2);
    expect(client.gets[0]).toEqual({ TableName: 'cost', Key: { pk: 'spend-stop' }, ConsistentRead: true });
    const update = client.updates[0]!;
    expect(update.Key.pk).toBe('count#2026-06-22');
    expect(update.UpdateExpression).toBe('ADD #c :one SET #ttl = :ttl');
    expect(update.ConditionExpression).toBe('attribute_not_exists(#c) OR #c < :cap');
    expect(update.ExpressionAttributeValues[':cap']).toBe(40);
    expect(update.ExpressionAttributeValues[':ttl']).toBe(NOW_MS / 1000 + 2 * 86_400);
  });

  it('sends the Spend stop read to the read client and the counter update to the write client', async () => {
    const write = mockClient();
    const read = mockClient();
    await new DynamoCostGuard(write, CFG, read).authorizeAnswer();
    expect(read.gets).toHaveLength(1);
    expect(read.updates).toHaveLength(0);
    expect(write.gets).toHaveLength(0);
    expect(write.updates).toHaveLength(1);
  });

  it('blocks when the Spend stop is engaged and does not touch the counter', async () => {
    const client = mockClient(engaged(true));
    const res = await new DynamoCostGuard(client, CFG, client).authorizeAnswer();
    expect(res).toEqual({ ok: false, error: { kind: 'cost/spend-stop', reason: 'Spend stop set' } });
    expect(client.updates).toHaveLength(0);
  });

  // The Spend stop item lives under pk=spend-stop: an item there stops answering.
  it('blocks on a Spend stop item stored under pk=spend-stop', async () => {
    const client = mockClient((input) =>
      input.Key.pk === 'spend-stop' ? { Item: { pk: 'spend-stop', engaged: true } } : {},
    );
    const res = await new DynamoCostGuard(client, CFG, client).authorizeAnswer();
    expect(res).toEqual({ ok: false, error: { kind: 'cost/spend-stop', reason: 'Spend stop set' } });
    expect(client.updates).toHaveLength(0);
  });

  // The rule is `attribute_not_exists(engaged) OR engaged = false`: a value
  // that is not exactly false cannot prove the switch is off, so the guard refuses the request.
  it('blocks on a non-boolean engaged value (the request is refused)', async () => {
    const client = mockClient(engaged('yes'));
    const res = await new DynamoCostGuard(client, CFG, client).authorizeAnswer();
    expect(res).toEqual({ ok: false, error: { kind: 'cost/spend-stop', reason: 'Spend stop set' } });
    expect(client.updates).toHaveLength(0);
  });

  it('allows when the Spend stop item exists with engaged=false', async () => {
    const client = mockClient(engaged(false));
    const res = await new DynamoCostGuard(client, CFG, client).authorizeAnswer();
    expect(res).toEqual({ ok: true, value: undefined });
  });

  it('maps a failed Spend stop read to cost/backend-unavailable and does not touch the counter', async () => {
    const client = mockClient(() => {
      throw awsError('InternalServerError');
    });
    const res = await new DynamoCostGuard(client, CFG, client).authorizeAnswer();
    expect(!res.ok && res.error.kind).toBe('cost/backend-unavailable');
    expect(client.updates).toHaveLength(0);
  });

  it('blocks when the org-wide daily cap is reached (ConditionalCheckFailedException)', async () => {
    const client = mockClient(undefined, () => {
      throw awsError('ConditionalCheckFailedException');
    });
    const res = await new DynamoCostGuard(client, CFG, client).authorizeAnswer();
    expect(res).toEqual({ ok: false, error: { kind: 'cost/over-cap', reason: 'org-wide daily cap reached' } });
    expect(client.updates).toHaveLength(1); // a failed condition is never retried
  });

  // Each UTC day uses a fresh counter key; the client key is not part of admission.
  it('uses a fresh counter key after UTC day rollover', async () => {
    const client = mockClient();
    const guard = new DynamoCostGuard(client, CFG, client);
    await guard.authorizeAnswer();
    vi.setSystemTime(Date.parse('2026-06-23T00:00:01Z'));
    await guard.authorizeAnswer();
    expect(client.updates.map((input) => input.Key.pk)).toEqual(['count#2026-06-22', 'count#2026-06-23']);
  });

  // A throttled request was rejected before it wrote, so a retry cannot double-count. The guard
  // retries it in code (the write client makes 1 SDK attempt), with full jitter.
  it.each(['ThrottlingException', 'ProvisionedThroughputExceededException', 'RequestLimitExceeded'])(
    'retries a throttled counter update (%s) with full-jitter backoff, then allows',
    async (name) => {
      let calls = 0;
      vi.spyOn(Math, 'random').mockReturnValue(0.5);
      const client = mockClient(undefined, () => {
        calls += 1;
        if (calls <= 2) throw awsError(name);
        return {};
      });
      const pending = new DynamoCostGuard(client, CFG, client).authorizeAnswer();
      // Full jitter: random(0,1) x base x 2^retry, base 50 ms: 25 ms, then 50 ms.
      await vi.advanceTimersByTimeAsync(24);
      expect(calls).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(calls).toBe(2);
      await vi.advanceTimersByTimeAsync(49);
      expect(calls).toBe(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(await pending).toEqual({ ok: true, value: undefined });
      expect(calls).toBe(3);
      expect(client.gets).toHaveLength(1); // the Spend stop is read once
    },
  );

  it('gives up after 2 throttling retries with cost/backend-unavailable', async () => {
    const client = mockClient(undefined, () => {
      throw awsError('ThrottlingException');
    });
    const pending = new DynamoCostGuard(client, CFG, client).authorizeAnswer();
    await vi.runAllTimersAsync();
    const res = await pending;
    expect(client.updates).toHaveLength(3);
    expect(!res.ok && res.error.kind).toBe('cost/backend-unavailable');
  });

  // A 500 or a timeout on UpdateItem may have written (DynamoDB error-handling docs). A retry could
  // count twice, so the guard refuses the request with no retry.
  it.each(['InternalServerError', 'TimeoutError', 'TransactionConflictException'])(
    'does not retry a counter update that failed with %s',
    async (name) => {
      const client = mockClient(undefined, () => {
        throw awsError(name);
      });
      const res = await new DynamoCostGuard(client, CFG, client).authorizeAnswer();
      expect(client.updates).toHaveLength(1);
      expect(!res.ok && res.error.kind).toBe('cost/backend-unavailable');
    },
  );

  it('aborts throttle backoff sleep immediately when the request deadline fires and skips further retries', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.99);
    const client = mockClient(undefined, () => {
      throw awsError('ThrottlingException');
    });
    const controller = new AbortController();
    const pending = withRequestDeadline(controller.signal, () =>
      new DynamoCostGuard(client, CFG, client).authorizeAnswer(),
    );
    // Flush the SDK rejection without advancing past the 49 ms backoff.
    await vi.advanceTimersByTimeAsync(0);
    expect(client.updates).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(1);
    controller.abort(new Error('answer deadline exceeded'));
    const res = await pending;
    expect(!res.ok && res.error.kind).toBe('cost/backend-unavailable');
    expect(client.updates).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
