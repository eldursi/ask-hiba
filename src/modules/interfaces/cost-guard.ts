// CostGuard: hides the org-wide cap and Spend stop behind one domain call, so the AnswerPath
// knows nothing about DynamoDB.
import type { Result } from '../../core/result/result.js';
import type { CostGuardError } from '../../core/errors/errors.js';

// One method: an atomic check-and-increment against the org-wide daily question cap.
// The cap is a query count, not a cost estimate (AGENTS.md rule 6). Client request keys are
// correlation data only, never a replay or deduplication mechanism.
export interface CostGuard {
  // Authorizes and counts one answer. A retry may stand for work already sent to the model, so it
  // takes another allowance.
  authorizeAnswer(): Promise<Result<void, CostGuardError>>;
}
