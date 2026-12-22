// Test double: returns a chosen index state or a read failure with unknown age.
import type { IndexRead, FreshnessCheck, IndexStatus } from '../../modules/interfaces/freshness-check.js';

export type FakeFreshnessState = 'available' | 'stale' | 'never-synced' | 'partial' | 'unavailable';

const CURRENT: IndexStatus = { updatedAt: '2026-11-18T03:00:00.000Z', stale: false, partial: false };

export class FakeFreshnessCheck implements FreshnessCheck {
  constructor(private readonly state: FakeFreshnessState = 'available') {}

  async readIndex(): Promise<IndexRead> {
    switch (this.state) {
      case 'available':
        return { index: CURRENT };
      case 'stale':
        return { index: { updatedAt: '2026-11-01T03:00:00.000Z', stale: true, partial: false } };
      case 'never-synced':
        return { index: { updatedAt: null, stale: true, partial: false } };
      case 'partial':
        return { index: { ...CURRENT, partial: true } };
      case 'unavailable':
        return { index: { updatedAt: null, stale: true, partial: false }, readError: 'freshness item unavailable' };
    }
  }
}
