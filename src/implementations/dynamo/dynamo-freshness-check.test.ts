// DynamoFreshnessCheck reports index age, including unknown age after a failed read.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DynamoFreshnessCheck } from './dynamo-freshness-check.js';
import { failingClient, recordingClient } from '../test-support/clients.js';

const NOW = Date.parse('2026-09-23T12:00:00.000Z');
const CFG = {
  tableName: 'freshness',
  requiredSources: ['gitlab', 'confluence'],
  indexWarnAfterHours: 48,
};

const clientWith = (items: Record<string, unknown>[]) => recordingClient(() => ({ Responses: { freshness: items } }));

const lastCompleteSync = (source: string, capturedAt = '2026-09-23T11:00:00.000Z'): Record<string, unknown> => {
  return {
    pk: `source#${source}`,
    snapshotCapturedAt: capturedAt,
    indexedAt: '2026-09-23T11:30:00.000Z',
    jobId: 'job-1',
  };
};

const admit = async (items: Record<string, unknown>[], cfg: Partial<typeof CFG> = {}) => {
  return new DynamoFreshnessCheck(clientWith(items), { ...CFG, ...cfg }).readIndex();
};

// Every state answers and reports `index`.
describe('DynamoFreshnessCheck (mock client, no AWS calls)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([1, 30_000])('accepts source clocks up to 30 seconds ahead (%i ms)', async (skew) => {
    const capturedAt = new Date(NOW + skew).toISOString();
    const item = { ...lastCompleteSync('gitlab', capturedAt), indexedAt: capturedAt };
    expect(await admit([item], { requiredSources: ['gitlab'] })).toEqual({
      index: { updatedAt: capturedAt, stale: false, partial: false },
    });
  });

  it('accepts an indexing clock up to 30 seconds behind capture', async () => {
    const item = { ...lastCompleteSync('gitlab'), indexedAt: '2026-09-23T10:59:30.000Z' };
    expect(await admit([item], { requiredSources: ['gitlab'] })).toEqual({
      index: { updatedAt: '2026-09-23T11:00:00.000Z', stale: false, partial: false },
    });
  });

  it.each([
    { snapshotCapturedAt: new Date(NOW + 30_001).toISOString(), indexedAt: new Date(NOW + 30_001).toISOString() },
    { snapshotCapturedAt: new Date(NOW).toISOString(), indexedAt: new Date(NOW + 30_001).toISOString() },
    { snapshotCapturedAt: '2026-09-23T11:00:00.000Z', indexedAt: '2026-09-23T10:59:29.999Z' },
  ])('reports unknown age for clocks outside the tolerance (%j)', async (times) => {
    expect(await admit([{ ...lastCompleteSync('gitlab'), ...times }], { requiredSources: ['gitlab'] })).toEqual({
      index: { updatedAt: null, stale: true, partial: false },
    });
  });

  it('reads every source in one consistent read, and reports a current index', async () => {
    const client = clientWith([lastCompleteSync('gitlab'), lastCompleteSync('confluence')]);
    const result = await new DynamoFreshnessCheck(client, CFG).readIndex();

    expect(result).toEqual({
      index: { updatedAt: '2026-09-23T11:00:00.000Z', stale: false, partial: false },
    });
    expect(client.inputs).toHaveLength(1);
    expect((client.inputs[0] as any).RequestItems.freshness.Keys).toEqual([
      { pk: 'source#gitlab' },
      { pk: 'source#confluence' },
    ]);
    expect((client.inputs[0] as any).RequestItems.freshness.ConsistentRead).toBe(true);
  });

  it('reports the OLDEST source capture as the index age', async () => {
    const result = await admit([
      lastCompleteSync('gitlab', '2026-09-22T20:00:00.000Z'),
      lastCompleteSync('confluence'),
    ]);
    expect(result).toEqual({
      index: { updatedAt: '2026-09-22T20:00:00.000Z', stale: false, partial: false },
    });
  });

  it('answers from a last complete sync older than the threshold and marks it stale', async () => {
    // 48 hours and 1 second before NOW.
    const result = await admit([
      lastCompleteSync('gitlab', '2026-09-21T11:59:59.000Z'),
      lastCompleteSync('confluence'),
    ]);
    expect(result).toEqual({
      index: { updatedAt: '2026-09-21T11:59:59.000Z', stale: true, partial: false },
    });
  });

  it('measures the age from snapshot capture time, not job completion time', async () => {
    const oldSnapshot = {
      ...lastCompleteSync('gitlab', '2026-09-21T07:59:59.000Z'),
      indexedAt: '2026-09-23T11:59:00.000Z',
    };
    const result = await admit([oldSnapshot, lastCompleteSync('confluence')]);
    expect(result).toEqual({ index: expect.objectContaining({ stale: true }) });
  });

  it('answers when a source has never synced, with no index date and stale set', async () => {
    const result = await admit([lastCompleteSync('gitlab')]);
    expect(result).toEqual({
      index: { updatedAt: null, stale: true, partial: false },
    });
  });

  it('treats an unreadable last complete sync like a missing one: no date, stale, still answering', async () => {
    const result = await admit([
      { pk: 'source#gitlab', snapshotCapturedAt: '2026-09-23T11:00:00.000Z' },
      lastCompleteSync('confluence'),
    ]);
    expect(result).toEqual({
      index: { updatedAt: null, stale: true, partial: false },
    });
  });

  it('marks the index partial when any source recorded content it could not update', async () => {
    const result = await admit([{ ...lastCompleteSync('gitlab'), partial: true }, lastCompleteSync('confluence')]);
    expect(result).toEqual({
      index: { updatedAt: '2026-09-23T11:00:00.000Z', stale: false, partial: true },
    });
  });

  it('reports unknown age and the raw error when DynamoDB fails', async () => {
    const result = await new DynamoFreshnessCheck(failingClient(), CFG).readIndex();
    expect(result).toEqual({
      index: { updatedAt: null, stale: true, partial: false },
      readError: 'DynamoDB unavailable',
    });
  });

  it('reports unknown age when any requested key is unprocessed', async () => {
    const client = recordingClient(() => ({
      Responses: { freshness: [{ ...lastCompleteSync('gitlab'), partial: true }] },
      UnprocessedKeys: { freshness: { Keys: [{ pk: 'source#confluence' }] } },
    }));
    expect(await new DynamoFreshnessCheck(client, CFG).readIndex()).toEqual({
      index: { updatedAt: null, stale: true, partial: false },
      readError: 'DynamoDB returned unprocessed freshness items',
    });
  });

  it('makes no read when no source is configured, and reports unknown age', async () => {
    const client = clientWith([]);
    expect(await new DynamoFreshnessCheck(client, { ...CFG, requiredSources: [] }).readIndex()).toEqual({
      index: { updatedAt: null, stale: true, partial: false },
    });
    expect(client.inputs).toHaveLength(0);
  });
});
