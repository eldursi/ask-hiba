// DynamoFreshnessCheck reads the last complete sync of each source and reports index age.
import { BatchGetCommand } from '@aws-sdk/lib-dynamodb';
import { errorMessage } from '../../core/errors/errors.js';
import type { IndexRead, FreshnessCheck, IndexStatus } from '../../modules/interfaces/freshness-check.js';
import type { AwsSendClient } from '../aws-send-client.js';
import { LAST_COMPLETE_SYNC_PK_PREFIX } from '../../../contracts/runtime-constants.js';

interface DynamoFreshnessCheckConfig {
  readonly tableName: string;
  // Source names are CDK-derived from the enabled importer branches, never request input.
  readonly requiredSources: readonly string[];
  // An index older than this many hours is reported stale (CDK context `indexWarnAfterHours`).
  readonly indexWarnAfterHours: number;
}

type FreshnessItem = Readonly<Record<string, unknown>>;
const CLOCK_SKEW_MS = 30_000;

export class DynamoFreshnessCheck implements FreshnessCheck {
  private readonly warnAfterMs: number;
  private readonly sources: readonly string[];

  constructor(
    private readonly client: AwsSendClient,
    private readonly config: DynamoFreshnessCheckConfig,
  ) {
    this.warnAfterMs = config.indexWarnAfterHours * 60 * 60 * 1_000;
    // A duplicate source in configuration must not create a duplicate BatchGet key.
    this.sources = [...new Set(config.requiredSources)];
  }

  async readIndex(): Promise<IndexRead> {
    const unknown = { updatedAt: null, stale: true, partial: false };
    if (this.sources.length === 0) return { index: unknown };
    const keys = this.sources.map((source) => ({ pk: `${LAST_COMPLETE_SYNC_PK_PREFIX}${source}` }));
    try {
      const response = (await this.client.send(
        new BatchGetCommand({
          // Read the latest committed source records.
          RequestItems: { [this.config.tableName]: { Keys: keys, ConsistentRead: true } },
        }),
      )) as {
        Responses?: Record<string, FreshnessItem[]>;
        UnprocessedKeys?: Record<string, { Keys?: unknown[] }>;
      };
      if (response.UnprocessedKeys?.[this.config.tableName]?.Keys?.length) {
        return { index: unknown, readError: 'DynamoDB returned unprocessed freshness items' };
      }
      const items = response.Responses?.[this.config.tableName] ?? [];
      const byKey = new Map<string, FreshnessItem>();
      for (const item of items) {
        const key = item.pk;
        if (typeof key === 'string') byKey.set(key, item);
      }

      return { index: this.indexStatus(byKey) };
    } catch (cause) {
      return { index: unknown, readError: errorMessage(cause) };
    }
  }

  // The oldest capture time across the configured sources. A missing or invalid last complete sync,
  // or timestamps outside the 30-second clock tolerance, makes the age unknown (null), and unknown reads as stale.
  // The age counts from import capture, not job completion, so an old snapshot that completes late cannot present itself as current.
  private indexStatus(byKey: ReadonlyMap<string, FreshnessItem>): IndexStatus {
    const now = Date.now();
    let oldest: number | null = null;
    let unknown = false;
    let partial = false;
    for (const source of this.sources) {
      const item = byKey.get(`${LAST_COMPLETE_SYNC_PK_PREFIX}${source}`);
      if (item?.partial === true) partial = true;
      const capturedAt =
        typeof item?.snapshotCapturedAt === 'string' ? Date.parse(item.snapshotCapturedAt) : Number.NaN;
      const indexedAt = typeof item?.indexedAt === 'string' ? Date.parse(item.indexedAt) : Number.NaN;
      const hasJob = typeof item?.jobId === 'string' && item.jobId.trim().length > 0;
      if (
        !Number.isFinite(capturedAt) ||
        !Number.isFinite(indexedAt) ||
        !hasJob ||
        capturedAt > now + CLOCK_SKEW_MS ||
        indexedAt > now + CLOCK_SKEW_MS ||
        indexedAt + CLOCK_SKEW_MS < capturedAt
      ) {
        unknown = true;
      } else if (oldest === null || capturedAt < oldest) {
        oldest = capturedAt;
      }
    }
    // No configured source also leaves `oldest` null: an index with no known age reads as stale.
    if (unknown || oldest === null) return { updatedAt: null, stale: true, partial };
    return { updatedAt: new Date(oldest).toISOString(), stale: now - oldest > this.warnAfterMs, partial };
  }
}
