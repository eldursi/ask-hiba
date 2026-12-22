// The source record on the control table (ADR-0022, D-265, contracts/source-record.contract.json): the
// names, the conditions, the errors and the Last complete sync item. Pure: the DynamoDB calls live in
// ingestion/aws/source-lock.ts. Attribute names are deliberately NOT DynamoDB reserved words (`owner` is
// reserved; `lockOwner` is not).
import { LAST_COMPLETE_SYNC_PK_PREFIX } from '../../contracts/runtime-constants.js';
import type { IndexRequest } from './index-request.js';
export const IMPORT_PREFIX = 'import#';
export const INDEX_PREFIX = 'index#';
export const OWNER_ATTR = 'lockOwner';
/** The execution that owns the record; the next schedule inspects it. */
export const EXECUTION_ATTR = 'executionArn';
/** Set natively by ImportSource's MarkLockDraining: owner checks refuse it. */
export const DRAINING_ATTR = 'draining';
/** Set with `draining`: when the drained importer calls have all ended. */
export const DRAIN_UNTIL_ATTR = 'drainUntil';
export const EXPIRES_ATTR = 'lockExpiresAt';
/** Set natively by IndexSource's SaveJobIdOnLock after StartIngestionJob. */
export const INDEX_JOB_ATTR = 'indexJobId';

/** Step Functions DescribeExecution statuses of an execution that can start no more work. */
export const ENDED: ReadonlySet<string> = new Set(['SUCCEEDED', 'FAILED', 'TIMED_OUT', 'ABORTED']);
/**
 * The status for DescribeExecution's ExecutionDoesNotExist. It proves an end only after the record's expiry:
 * DescribeExecution is eventually consistent, so a missing execution may have just started.
 */
export const EXECUTION_MISSING = 'ExecutionDoesNotExist';

/** The release condition of contracts/source-record.contract.json (the native writers send it too). */
export const RELEASE_CONDITION = `${OWNER_ATTR} = :me`;
// IndexSource's acceptance (ADR-0022): only from the import that sent the request, or by this execution
// itself (a retry writes the same item). Never a free record or another owner's: the request may then be
// older than the S3 content, and the recovery is a new scheduled import.
export const TAKEOVER_CONDITION = `${OWNER_ATTR} = :import OR ${OWNER_ATTR} = :me`;
/** The Last complete sync only moves forward (ADR-0022). */
export const COMMIT_PUT_CONDITION = 'attribute_not_exists(pk) OR snapshotCapturedAt <= :captured';

/** The Step Functions context object `$$.Execution`. */
export interface Execution {
  readonly Id: string;
  readonly Name: string;
  readonly StartTime: string;
}

/** The lock item as stored. The 3 attributes after `acquiredAt` are written by native states. */
export interface LockItem {
  readonly pk: string;
  readonly lockOwner: string;
  readonly executionArn: string;
  readonly lockExpiresAt: string;
  readonly acquiredAt: string;
  readonly draining?: boolean;
  readonly drainUntil?: string;
  readonly indexJobId?: string;
}

export interface LastCompleteSyncItem {
  readonly pk: string;
  readonly snapshotCapturedAt: string;
  readonly indexedAt: string;
  readonly jobId: string;
  readonly partial: boolean;
}

/** The import that sent the request no longer owns the source. `takeOver` throws it; nothing was written. */
export class SourceLocked extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'SourceLocked';
  }
}

/**
 * The source record is not, or no longer, this run's. `commit` throws it when the record is owned by another
 * run, or gone: the transaction is all-or-nothing, so nothing was written. The acceptance also throws it for
 * a request whose import lost the source. It is thrown (not returned) so the workflow alerts and fails.
 */
export class LockLost extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'LockLost';
  }
}

/**
 * A newer import is already the Last complete sync, so this older one is not recorded. Only a replayed
 * indexing request can get here (ADR-0022). Nothing was written; finalisation releases.
 */
export class CommitSuperseded extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'CommitSuperseded';
  }
}

/**
 * A Step Functions DescribeExecution or Bedrock inspection did not complete. The wiring throws it for service
 * and connection errors only; the schedule then skips.
 */
export class InspectionFailed extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'InspectionFailed';
  }
}

/** A stored lock item that nobody can inspect (a missing attribute, an unknown owner). It is kept as it is. */
export class LockRecordInvalid extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LockRecordInvalid';
  }
}

/** The Lambda refuses the event: a field is missing or invalid, or the import may not be recorded as a last complete sync. */
export class InvalidEvent extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidEvent';
  }
}

/**
 * The Last complete sync for one verified run (contracts/source-record.contract.json). Only a complete import
 * may be recorded. `partial` is the request's: true while documents could not be updated (excluded, or in
 * an unreadable project or space, D-74); the next commit without them clears it, because the Put replaces
 * the item.
 */
export const lastCompleteSyncItem = (
  source: string,
  request: IndexRequest,
  jobId: string,
  indexedAt: string,
): LastCompleteSyncItem => {
  if (request.importComplete !== true) {
    throw new InvalidEvent(`refusing to record a last complete sync for ${source}: the import was not complete`);
  }
  if (!jobId) throw new InvalidEvent(`refusing to record a last complete sync for ${source}: no ingestion job id`);
  return {
    pk: `${LAST_COMPLETE_SYNC_PK_PREFIX}${source}`,
    snapshotCapturedAt: request.snapshotCapturedAt,
    indexedAt,
    jobId,
    partial: request.partial,
  };
};

/** An ISO-8601 UTC time: a stored expiry, or a Step Functions context time with milliseconds. */
export const parseMoment = (text: string): Date => {
  const moment = new Date(text);
  if (Number.isNaN(moment.getTime())) throw new InvalidEvent(`not a time: ${JSON.stringify(text)}`);
  return moment;
};

/** The `$$.Execution` object of the event, with the 3 fields the lock reads. */
export const parseExecution = (value: unknown): Execution => {
  const record = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  for (const field of ['Id', 'Name', 'StartTime'] as const) {
    if (typeof record[field] !== 'string' || record[field] === '')
      throw new InvalidEvent(`the event execution needs a ${field}`);
  }
  return record as unknown as Execution;
};
