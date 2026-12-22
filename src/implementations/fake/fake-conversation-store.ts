// Test double for ConversationStore. Holds 1 window per
// session in memory: the seeded ones, replaced by every save, so a test can run a conversation turn
// by turn. `fail` forces the read or the write to return its typed error.
import { ok, err, type Result } from '../../core/result/result.js';
import type { ConversationStoreError } from '../../core/errors/errors.js';
import type { ConversationStore, RecordedTurn } from '../../modules/interfaces/conversation-store.js';

export class FakeConversationStore implements ConversationStore {
  readonly reads: string[] = [];
  readonly saved: { sessionId: string; turns: readonly RecordedTurn[] }[] = [];
  private readonly windows: Map<string, readonly RecordedTurn[]>;

  constructor(
    seeded: Readonly<Record<string, readonly RecordedTurn[]>> = {},
    private readonly fail: { readonly recent?: boolean; readonly save?: boolean } = {},
  ) {
    this.windows = new Map(Object.entries(seeded));
  }

  async recent(sessionId: string): Promise<Result<readonly RecordedTurn[], ConversationStoreError>> {
    this.reads.push(sessionId);
    if (this.fail.recent)
      return err({ kind: 'conversation/backend-unavailable', message: 'fake conversation read outage' });
    return ok(this.windows.get(sessionId) ?? []);
  }

  async save(sessionId: string, turns: readonly RecordedTurn[]): Promise<Result<void, ConversationStoreError>> {
    if (this.fail.save)
      return err({ kind: 'conversation/backend-unavailable', message: 'fake conversation write outage' });
    this.saved.push({ sessionId, turns });
    this.windows.set(sessionId, turns);
    return ok(undefined);
  }
}
