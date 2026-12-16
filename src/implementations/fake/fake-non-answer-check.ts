// Test double: a pinned non-answer check verdict. `fail=true` simulates an outage.
import { ok, err, type Result } from '../../core/result/result.js';
import type { Step } from '../../core/entities/entities.js';
import type { NonAnswerCheckError } from '../../core/errors/errors.js';
import type { NonAnswerCheckDecision, NonAnswerCheck } from '../../modules/interfaces/non-answer-check.js';

export class FakeNonAnswerCheck implements NonAnswerCheck {
  constructor(
    private readonly answerable = true,
    private readonly steps: readonly Step[] = [],
    private readonly fail = false,
  ) {}

  async assess(_question: string, _answerText: string): Promise<Result<NonAnswerCheckDecision, NonAnswerCheckError>> {
    if (this.fail) return err({ kind: 'non-answer-check/backend-unavailable', message: 'fake judge outage' });
    return ok({ answerable: this.answerable, steps: this.steps });
  }
}
