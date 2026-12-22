// The TypeScript half of `contracts/source-record.contract.json`. The ingestion half
// is `ingestion/core/source-record.test.ts`, which builds `lastCompleteSync.example.item` from
// `lastCompleteSync.example.commit` through the ingestion writer.
//
// This drives the real reader (query admission) with the contract's item, so a rename on either
// side fails one of the two tests instead of silently closing (or opening) answering.
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { DynamoFreshnessCheck } from './dynamo-freshness-check.js';
import type { AwsSendClient } from '../aws-send-client.js';

const CONTRACT = JSON.parse(
  readFileSync(new URL('../../../contracts/source-record.contract.json', import.meta.url), 'utf8'),
) as {
  partitionKey: string;
  lastCompleteSync: {
    pkPrefix: string;
    attributes: string[];
    example: { commit: { request: { source: string }; indexedAt: string }; item: Record<string, unknown> };
  };
};

const { example } = CONTRACT.lastCompleteSync;
const SOURCE = example.commit.request.source;
// One hour after the example run was indexed: inside the 48-hour warning threshold.
const NOW = Date.parse(example.commit.indexedAt) + 60 * 60 * 1_000;

const gateOver = (item: Record<string, unknown>): DynamoFreshnessCheck => {
  const client: AwsSendClient = {
    async send() {
      return { Responses: { control: [item] } };
    },
  };
  return new DynamoFreshnessCheck(client, {
    tableName: 'control',
    requiredSources: [SOURCE],
    indexWarnAfterHours: 48,
  });
};

describe('source-record contract: the TypeScript reader', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads the key the ingestion writer writes', () => {
    expect(example.item[CONTRACT.partitionKey]).toBe(`${CONTRACT.lastCompleteSync.pkPrefix}${SOURCE}`);
    expect(Object.keys(example.item).sort()).toEqual([...CONTRACT.lastCompleteSync.attributes].sort());
  });

  // The reader dates the index from `snapshotCapturedAt` and reads `partial` as written.
  it('reads the last complete sync item the ingestion writer produces, partial included', async () => {
    expect(await gateOver(example.item).readIndex()).toEqual({
      index: {
        updatedAt: new Date(String(example.item.snapshotCapturedAt)).toISOString(),
        stale: false,
        partial: example.item.partial,
      },
    });
  });

  // Every attribute the reader depends on is in the contract: dropping any one makes the index
  // age unknown (it still answers, with no date and `stale` set).
  for (const attribute of ['snapshotCapturedAt', 'indexedAt', 'jobId']) {
    it(`reports an unknown index age when the contract attribute ${attribute} is missing`, async () => {
      expect(CONTRACT.lastCompleteSync.attributes).toContain(attribute);
      const { [attribute]: _dropped, ...rest } = example.item;
      expect(await gateOver(rest).readIndex()).toEqual({
        index: { updatedAt: null, stale: true, partial: example.item.partial },
      });
    });
  }
});
