// The one SDK error -> RetrievalError mapping, used by the generation implementation (Bedrock Converse,
// Rerank) and the hybrid retriever (S3 Vectors, the embedding call), so it sits beside both folders.
// The split names the failure for the audit record and the Owner; no path degrades on it:
//  - transient (timeout, throttling, internal, dependency, bad-gateway, network);
//  - permanent (access denied or a Legacy model = IAM/config, a missing KB or index, quota);
//  - invalid-query (ValidationException = our query shaping).
import { errorMessage, errorName, type RetrievalError } from '../core/errors/errors.js';

// A ValidationException that names a provider Legacy refusal is a permanent model configuration failure.
const PROVIDER_REFUSAL = /marked by provider as legacy/i;

// Never throws.
export function toRetrievalError(e: unknown): RetrievalError {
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
    return { kind: 'retrieval/permanent', message };
  }
  if (name === 'ValidationException') return { kind: 'retrieval/invalid-query', message };
  if (/timeout/i.test(name)) return { kind: 'retrieval/timeout', message };
  // ThrottlingException, InternalServerException, DependencyFailedException, BadGatewayException,
  // network errors, … → transient (a retry may succeed).
  return { kind: 'retrieval/backend-unavailable', message };
}
