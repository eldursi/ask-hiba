// Test double: the org-wide cap and Spend stop in memory. Each call counts, then the
// cap or the Spend stop blocks, as in production.
import { ok, err, type Result } from '../../core/result/result.js';
import type { CostGuardError } from '../../core/errors/errors.js';
import type { CostGuard } from '../../modules/interfaces/cost-guard.js';

export class FakeCostGuard implements CostGuard {
  private count = 0;

  constructor(
    private readonly dailyCap = 10, // a small test cap
    private readonly killed = false,
  ) {}

  async authorizeAnswer(): Promise<Result<void, CostGuardError>> {
    if (this.killed) return err({ kind: 'cost/spend-stop', reason: 'Spend stop set' });
    if (this.count >= this.dailyCap) {
      return err({ kind: 'cost/over-cap', reason: 'org-wide daily cap reached' });
    }
    this.count += 1;
    return ok(undefined);
  }
}
