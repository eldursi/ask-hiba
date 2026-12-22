// The one SDK error -> failure kind mapping, used by the generation implementation (Rerank for
// the retrieval kinds, Converse for the generation kinds) and the hybrid retriever (S3 Vectors,
// the embedding call), so it sits beside both folders. The class names the failure for the audit
// record and the Owner; no path degrades on it:
//  - transient (timeout, throttling, internal, dependency, bad-gateway, network);
//  - permanent (access denied or a Legacy model = IAM/config, a missing index, quota);
//  - invalid-input (ValidationException = our request shaping).
// An SDK timeout is a transient failure of its step. Only the deadline on the whole answer path
// has its own kind, `answering/timeout`, which the AnswerPath sets.
import { errorMessage, errorName, type GenerationError, type RetrievalError } from '../core/errors/errors.js';

// A ValidationException that names a provider Legacy refusal is a permanent model configuration failure.
const PROVIDER_REFUSAL = /marked by provider as legacy/i;

type FailureClass = 'backend-unavailable' | 'invalid-input' | 'permanent';

const classify = (e: unknown): { failure: FailureClass; message: string } => {
  const name = errorName(e);
  const message = errorMessage(e);
  // Permanent (config/permission/quota): the Owner must change config. Quota exhaustion is
  // persistent under load, not a transient blip, so it is permanent too.
  if (
    /AccessDenied/i.test(name) ||
    name === 'ResourceNotFoundException' ||
    name === 'NotFoundException' || // S3 Vectors: a missing index
    name === 'ServiceQuotaExceededException' ||
    (name === 'ValidationException' && PROVIDER_REFUSAL.test(message))
  ) {
    return { failure: 'permanent', message };
  }
  if (name === 'ValidationException') return { failure: 'invalid-input', message };
  // ThrottlingException, InternalServerException, DependencyFailedException, BadGatewayException,
  // timeouts, network errors, ... -> transient (a retry may succeed).
  return { failure: 'backend-unavailable', message };
};

// Never throws.
export const toRetrievalError = (e: unknown): RetrievalError => {
  const { failure, message } = classify(e);
  switch (failure) {
    case 'permanent':
      return { kind: 'retrieval/permanent', message };
    case 'invalid-input':
      return { kind: 'retrieval/invalid-input', message };
    case 'backend-unavailable':
      return { kind: 'retrieval/backend-unavailable', message };
  }
};

// Never throws.
export const toGenerationError = (e: unknown): GenerationError => {
  const { failure, message } = classify(e);
  switch (failure) {
    case 'permanent':
      return { kind: 'generation/permanent', message };
    case 'invalid-input':
      return { kind: 'generation/invalid-input', message };
    case 'backend-unavailable':
      return { kind: 'generation/backend-unavailable', message };
  }
};
