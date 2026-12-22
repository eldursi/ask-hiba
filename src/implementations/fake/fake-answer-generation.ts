// Test double: returns a canned Draft, so AnswerPath and AnswerPolicy tests need no Bedrock.
import { ok, type Result } from '../../core/result/result.js';
import type { Draft, Question } from '../../core/entities/entities.js';
import type { GenerationError, RetrievalError } from '../../core/errors/errors.js';
import type { Turn } from '../../modules/interfaces/conversation-store.js';
import type { AnswerGeneration } from '../../modules/interfaces/answer-generation.js';

export class FakeAnswerGeneration implements AnswerGeneration {
  constructor(private readonly canned: Draft = FakeAnswerGeneration.defaultDraft()) {}

  async generate(
    _question: Question,
    _history: readonly Turn[],
  ): Promise<Result<Draft, RetrievalError | GenerationError>> {
    return ok(this.canned);
  }

  // A valid cited Draft, so citation checks run even when a test supplies nothing.
  static defaultDraft(): Draft {
    return {
      text: 'Logs are retained for 90 days.',
      evidence: {
        passages: [
          {
            text: 'Logs are retained for 90 days.',
            title: 'Logging Policy',
            sourceUri: 's3://docs/logging.md',
            key: 'logging.md',
          },
        ],
        citations: [{ endIndex: 30, passageRef: 0 }],
      },
      retrievedSources: [{ key: 'logging.md', cited: true }],
    };
  }
}
