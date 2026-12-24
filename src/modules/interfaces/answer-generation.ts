// AnswerGeneration: the AWS-free interface every answer generation sits behind.
import type { Result } from '../../core/result/result.js';
import type { Draft, Question } from '../../core/entities/entities.js';
import type { GenerationError, RetrievalError } from '../../core/errors/errors.js';
import type { Turn } from './conversation-store.js';

// A boundary interface: 1 production implementation, wired in `compose.ts`:
// `ConverseGeneration` (converse-generation.ts): retrieve with hybrid search, optional
// Rerank inside the implementation, then Converse. It parses the citation markers; the Answer policy sees
// only the resulting Draft. `FakeAnswerGeneration` is the test double the AnswerPath and module tests
// run on. Both pass `src/implementations/bedrock/answer-generation-fake-contract.test.ts`.
//
// Contract: what "no usable evidence" means.
//   - An answer with zero supporting passages -> ok(Draft) with `text: ''`, empty Evidence and a
//     `no-evidence` step. Refusal-eligible, not an error: the service worked and found
//     nothing citable. Implementations must drop the text; the Answer policy then refuses on empty text.
//   - An empty reply from the model, with passages sent -> err('generation/backend-unavailable'). A response that
//     carries nothing at all is malformed, and that is a backend failure.
// The difference is a 502 ("we are broken") against a Refusal ("we found nothing to stand
// behind").
//
// Retrieved-sources list: one entry per retrieved source the generation exposes, with `cited` set. Scores are
// optional: the retrievers return every result with its score; the fake carries none.
//
// `history`: the earlier answered turns of the Conversation, oldest first (empty for a first question).
// The AnswerPath opens the Conversation and records the turn after the Answer policy; generation never
// touches the conversation store.
export interface AnswerGeneration {
  generate(question: Question, history: readonly Turn[]): Promise<Result<Draft, RetrievalError | GenerationError>>;
}
