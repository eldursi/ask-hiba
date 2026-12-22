// What the corpus store and the state store share: the S3 client type and the reading of a refused
// conditional request. The `@aws-sdk/client-s3` package (3.1183) exports no class for a failed condition: the
// SDK builds an `S3ServiceException` whose `name` is the S3 error code and whose `$metadata.httpStatusCode` is
// the status. So a refusal is found by name or status, never by `instanceof` (a class that does not exist).
import { NoSuchKey, type S3Client } from '@aws-sdk/client-s3';

/** The part of `S3Client` the stores use. */
export type S3Sender = Pick<S3Client, 'send'>;

/**
 * The HTTP status when S3 refused a conditional request, else `null`.
 * - 412 `PreconditionFailed`: the `If-Match` ETag is stale, or `If-None-Match: *` met an object.
 * - 409 `ConditionalRequestConflict`: 2 conditional requests of 1 key overlapped.
 * - 404 `NoSuchKey` when the request had `If-Match`: the object it named is gone, so the condition cannot hold.
 *   (S3 answers 404, not 412, for `If-Match` on a missing key; the live suite pins it.)
 */
export const refusalStatus = (error: unknown, hadIfMatch: boolean): number | null => {
  const { name, $metadata } = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  const status = $metadata?.httpStatusCode;
  if (name === 'PreconditionFailed' || name === 'ConditionalRequestConflict' || status === 412 || status === 409) {
    return status ?? (name === 'ConditionalRequestConflict' ? 409 : 412);
  }
  if (hadIfMatch && error instanceof NoSuchKey) return 404;
  return null;
};

/** A GET or HEAD of a key that is not there: `NoSuchKey` on GET, `NotFound` on HEAD (a HEAD has no body to name the error). */
export const isMissingKey = (error: unknown): boolean => {
  const { name } = error as { name?: string };
  return name === 'NoSuchKey' || name === 'NotFound';
};
