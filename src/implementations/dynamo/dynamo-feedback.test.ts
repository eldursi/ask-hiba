// DynamoFeedback against a mock client: the 30-day TTL on raw feedback and the typed write error.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DynamoFeedback } from './dynamo-feedback.js';
import { failingClient, recordingClient as client } from '../test-support/clients.js';

describe('DynamoFeedback (mock client, no AWS calls)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000_000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('sets a 30-day TTL when recording raw feedback', async () => {
    const doc = client();
    const feedback = new DynamoFeedback(doc, { tableName: 'feedback' });

    const result = await feedback.record({
      traceId: 'trace-1',
      verdict: 'down',
      comment: 'stale answer',
      timestamp: '2026-09-23T12:00:00Z',
    });

    expect(result).toEqual({ ok: true, value: undefined });
    expect(doc.inputs[0].Item).toMatchObject({
      pk: 'trace-1',
      verdict: 'down',
      ttl: 1_000_000 + 30 * 86_400,
    });
  });

  it('stores the category beside the comment, and omits it when there is none', async () => {
    const doc = client();
    const feedback = new DynamoFeedback(doc, { tableName: 'feedback' });

    await feedback.record({
      traceId: 'trace-1',
      verdict: 'down',
      category: 'outdated',
      comment: 'old version',
      timestamp: '2026-09-23T12:00:00Z',
    });
    await feedback.record({ traceId: 'trace-2', verdict: 'down', timestamp: '2026-09-23T12:00:00Z' });

    expect(doc.inputs[0].Item).toMatchObject({ category: 'outdated', comment: 'old version' });
    expect(doc.inputs[1].Item).not.toHaveProperty('category');
  });

  it('maps a DynamoDB write failure to a typed feedback error', async () => {
    const result = await new DynamoFeedback(failingClient(), { tableName: 'feedback' }).record({
      traceId: 'trace-1',
      verdict: 'up',
      timestamp: '2026-09-23T12:00:00Z',
    });
    expect(result).toEqual({
      ok: false,
      error: { kind: 'feedback/backend-unavailable', message: 'DynamoDB unavailable' },
    });
  });
});
