// Test-only query wiring. Production composition imports no fake implementations.
import { AnswerPath } from '../../src/modules/answer-path/answer-path.js';
import { AnswerPolicy } from '../../src/modules/answering/answer-policy.js';
import { Conversation } from '../../src/modules/conversation/conversation.js';
import { FakeAnswerGeneration } from '../../src/implementations/fake/fake-answer-generation.js';
import { FakeConversationStore } from '../../src/implementations/fake/fake-conversation-store.js';
import { FakeCostGuard } from '../../src/implementations/fake/fake-cost-guard.js';
import { FakeGrounding } from '../../src/implementations/fake/fake-grounding.js';
import { FakeFreshnessCheck, type FakeFreshnessState } from '../../src/implementations/fake/fake-freshness-check.js';
import type { Step } from '../../src/core/entities/entities.js';

export interface FakeAppOptions {
  readonly grounded?: boolean; // false -> exercise the graceful-refusal path
  readonly groundingSteps?: readonly Step[]; // carried into refusal audit events
  readonly dailyCap?: number; // 0 -> exercise the org-wide cost-cap block
  readonly freshnessState?: FakeFreshnessState;
}

export const createFakeAnswerPath = (opts: FakeAppOptions = {}): AnswerPath => {
  return new AnswerPath({
    generation: new FakeAnswerGeneration(),
    conversation: new Conversation(new FakeConversationStore(), 6),
    costGuard: new FakeCostGuard(opts.dailyCap),
    freshnessCheck: new FakeFreshnessCheck(opts.freshnessState),
    answerPolicy: new AnswerPolicy(new FakeGrounding(opts.grounded ?? true, opts.groundingSteps)),
  });
};
