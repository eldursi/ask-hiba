// Lambda contexts and lock stubs for the worker tests.
import type { LambdaCall } from '../../core/scope-worker.js';
import type { LockHolderPort, LockRecord } from '../../core/source-lock-port.js';

/** A context with a fixed time left. */
export const fixedContext = (remainingMs: number, awsRequestId = 'worker-1'): LambdaCall => ({
  awsRequestId,
  getRemainingTimeInMillis: () => remainingMs,
});

/** A lock that `owner` holds until 2999. */
export class HeldLock implements LockHolderPort {
  constructor(
    private readonly owner: string,
    private readonly draining = false,
  ) {}

  async holder(): Promise<LockRecord> {
    return {
      lockExpiresAt: '2999-01-01T00:00:00Z',
      lockOwner: this.owner,
      ...(this.draining ? { draining: true } : {}),
    };
  }
}
