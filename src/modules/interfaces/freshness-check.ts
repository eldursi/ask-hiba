// FreshnessCheck reads the index age before every answer. An unknown age never blocks.
// The `index` object in each /query response from the answer path. A runtime field list, so
// `contracts/query-response.contract.json` can pin it.
export const INDEX_STATUS_FIELDS = ['updatedAt', 'stale', 'partial'] as const;

export interface IndexStatus {
  // The oldest Last complete sync capture time across the configured sources (ISO 8601), or null
  // when any source has no readable last complete sync (never synced, or an invalid record).
  readonly updatedAt: string | null;
  // True when updatedAt is null or older than the configured threshold (`indexWarnAfterHours`).
  readonly stale: boolean;
  // True when any source recorded projects, spaces or documents it could not update.
  readonly partial: boolean;
}

export interface IndexRead {
  readonly index: IndexStatus;
  readonly readError?: string;
}

export interface FreshnessCheck {
  readIndex(): Promise<IndexRead>;
}
