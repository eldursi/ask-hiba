// Retriever: the retrieval step inside answer generation. AWS-free: the 1 production retriever is
// `hybridRetriever` (implementations/s3vectors/hybrid-retrieval.ts); `ConverseGeneration` calls it.
import type { Result } from '../../core/result/result.js';
import type { Passage, Question } from '../../core/entities/entities.js';
import type { RetrievalError } from '../../core/errors/errors.js';

// `vectorOnly` marks a request that ran vector-only because the full-text field was not ready.
export interface Retrieved {
  readonly passages: Passage[];
  readonly vectorOnly?: true;
}
export type Retriever = (question: Question) => Promise<Result<Retrieved, RetrievalError>>;
