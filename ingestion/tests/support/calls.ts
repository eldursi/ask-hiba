// Lambda contexts and lock stubs for the worker tests.
import { TIME_MARGIN_MS } from '../../../contracts/runtime-constants.js';
import type { LambdaCall } from '../../core/scope-worker.js';
import type { LockHolderPort, LockRecord } from '../../core/source-lock-port.js';

/** `checksLeft` time-margin checks pass before the call runs out of time. */
export class Call implements LambdaCall {
  private left: number;

  constructor(
    readonly awsRequestId: string,
    checksLeft = 1_000,
  ) {
    this.left = checksLeft;
  }

  getRemainingTimeInMillis(): number {
    this.left -= 1;
    return this.left >= 0 ? TIME_MARGIN_MS + 1 : TIME_MARGIN_MS;
  }
}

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

/** A lock whose record is `item` as it is now. */
export const lockOf = (item: LockRecord): LockHolderPort => ({ holder: async () => item });
