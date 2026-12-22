// AWS SDK v3 errors as the control path sees them. Step Functions retries a Lambda failure by the
// error NAME. SDK v3 errors carry their own names
// (`ThrottlingException`, `ProvisionedThroughputExceededException`), so the handlers wrap a transient error
// as 1 named error, `TransientAwsError`, and `CONTROL_RETRY` (infra/constructs/sync-timing.ts) lists that name.

import { errorMessage } from '../core/errors.js';
import { TRANSIENT_ERROR_NAME } from '../../contracts/runtime-constants.js';

type ErrorLike = {
  name?: unknown;
  code?: unknown;
  $fault?: unknown;
  $metadata?: { httpStatusCode?: number };
  $retryable?: { throttling?: boolean };
  CancellationReasons?: ReadonlyArray<{ Code?: string }>;
};

const asErrorLike = (error: unknown): ErrorLike =>
  typeof error === 'object' && error !== null ? (error as ErrorLike) : {};

const TRANSIENT_NAMES: ReadonlySet<string> = new Set([
  'ThrottlingException',
  'Throttling',
  'ThrottledException',
  'ProvisionedThroughputExceededException',
  'RequestLimitExceeded',
  'TooManyRequestsException',
  'InternalServerError',
  'InternalServerException',
  'ServiceUnavailable',
  'ServiceUnavailableException',
  'RequestTimeout',
  'RequestTimeoutException',
]);
// The reasons of a cancelled transaction that a repeat can clear (not `ConditionalCheckFailed`).
const TRANSIENT_CANCELLATIONS: ReadonlySet<string> = new Set([
  'TransactionConflict',
  'ThrottlingError',
  'ProvisionedThroughputExceeded',
]);
const CONNECTION_CODES: ReadonlySet<string> = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'ECONNABORTED',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
]);

/** The SDK's own error for a failed service call: it has `$fault` and `$metadata`. */
const isServiceError = (error: unknown): boolean => {
  const e = asErrorLike(error);
  return typeof e.$fault === 'string' && typeof e.$metadata === 'object' && e.$metadata !== null;
};

const isConnectionError = (error: unknown): boolean => {
  const e = asErrorLike(error);
  return (
    e.name === 'TimeoutError' ||
    e.name === 'NetworkingError' ||
    (typeof e.code === 'string' && CONNECTION_CODES.has(e.code))
  );
};

/**
 * A service or connection error (a failed call), as opposed to a coding error (`TypeError`, a missing field),
 * which must never be read as an answer.
 */
export const isAwsCallError = (error: unknown): boolean => {
  return isServiceError(error) || isConnectionError(error);
};

/** Whether a repeat of the same call can succeed: throttling, a 5xx, a timeout or a dropped connection. */
export const isTransientAwsError = (error: unknown): boolean => {
  if (isConnectionError(error)) return true;
  if (!isServiceError(error)) return false;
  const e = asErrorLike(error);
  if (typeof e.name === 'string' && TRANSIENT_NAMES.has(e.name)) return true;
  if (e.$retryable?.throttling === true) return true;
  const status = e.$metadata?.httpStatusCode;
  if (status !== undefined && (status === 429 || status >= 500)) return true;
  return (
    e.name === 'TransactionCanceledException' &&
    (e.CancellationReasons ?? []).some(
      (reason) => reason.Code !== undefined && TRANSIENT_CANCELLATIONS.has(reason.Code),
    )
  );
};

/** A transient AWS call that failed, for Step Functions to retry by name. The original error is `cause`. */
export class TransientAwsError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = TRANSIENT_ERROR_NAME;
  }
}

/** Run `work`; a transient AWS error becomes `TransientAwsError`, every other error passes unchanged. */
export const retryableAsTransient = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    if (isTransientAwsError(error)) {
      const name = asErrorLike(error).name;
      throw new TransientAwsError(`${typeof name === 'string' ? name : 'AWS error'}: ${errorMessage(error)}`, {
        cause: error,
      });
    }
    throw error;
  }
};
