// Grounding: Guardrails contextual grounding behind an AWS-free boundary.
import type { Result } from '../../core/result/result.js';
import type { Step } from '../../core/entities/entities.js';
import type { GroundingError } from '../../core/errors/errors.js';

export interface GroundingDecision {
  readonly grounded: boolean;
  readonly steps?: readonly Step[];
}

// AnswerPolicy calls it once per answer, so no answer ships ungrounded (AGENTS.md rule 5).
export interface Grounding {
  // `question` is required: the contextual-grounding policy rejects an ApplyGuardrail call without
  // its `query` part ("Grounding source, query and content to guard are required").
  check(question: string, answerText: string, evidenceText: string): Promise<Result<GroundingDecision, GroundingError>>;
}
