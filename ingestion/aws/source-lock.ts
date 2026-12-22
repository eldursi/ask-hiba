// Exclusive source ownership for the ingestion sync (ADR-0022, D-265).
//
// Two overlapping executions must never both write, or an older snapshot can overwrite newer documents in the
// Corpus bucket. There is 1 ownership record per source (`lock#<source>`):
//
// * ImportSource acquires it as `import#<execution name>` through the acceptance Lambda (`acquireImport`)
//   before its first write. The expiry is the execution start plus 12 h plus the 30 min queue handoff, fixed:
//   a retry rewrites nothing. A held record is recovered only when its execution has ended and it is safe: an
//   import after its expiry plus the 960 s writer allowance (or after its established drain), an index
//   execution once its recorded job (`indexJobId`) has ended, or, with no recorded job, once 1 complete Bedrock
//   inspection finds no active job on the source's data source. Otherwise the schedule skips; nothing is stopped.
// * IndexSource's acceptance moves the same record to `index#<execution name>` (`takeOver`), records that
//   execution's ARN and fixes the expiry at its start plus 24 h. IndexSource's native SaveJobIdOnLock then adds
//   the job id (`indexJobId`) right after StartIngestionJob.
// * Finalisation commits (1 transaction: the Last complete sync and the conditional delete of the record) or
//   releases conditionally. A run that lost ownership can never mark its source fresh.
//
// Writers: this module, plus ImportSource's native release and MarkLockDraining (`draining`, `drainUntil`) and
// IndexSource's native SaveJobIdOnLock (`indexJobId`), with the release condition of
// contracts/source-record.contract.json.
import { DeleteCommand, GetCommand, PutCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { IndexRequest } from '../core/index-request.js';
import { utcIso } from '../core/formats.js';
import { LAST_COMPLETE_SYNC_PK_PREFIX, LOCK_PK_PREFIX } from '../../contracts/runtime-constants.js';
import {
  COMMIT_PUT_CONDITION,
  CommitSuperseded,
  DRAINING_ATTR,
  DRAIN_UNTIL_ATTR,
  ENDED,
  EXECUTION_ATTR,
  EXECUTION_MISSING,
  EXPIRES_ATTR,
  IMPORT_PREFIX,
  INDEX_JOB_ATTR,
  INDEX_PREFIX,
  InspectionFailed,
  LockLost,
  LockRecordInvalid,
  OWNER_ATTR,
  RELEASE_CONDITION,
  SourceLocked,
  TAKEOVER_CONDITION,
  lastCompleteSyncItem,
  parseMoment,
  type Execution,
  type LastCompleteSyncItem,
  type LockItem,
} from '../core/source-record.js';
import type { SendClient } from './send-client.js';

interface LockTimes {
  /** Import ownership from the ImportSource start (12 h + 30 min queue handoff). */
  readonly importSeconds: number;
  /** Index ownership from the IndexSource start (24 h). */
  readonly indexSeconds: number;
  /** The outstanding-importer allowance after an import's expiry (960 s). */
  readonly drainSeconds: number;
}

type Awaitable<T> = T | Promise<T>;
type Values = Record<string, unknown>;

const nameOf = (error: unknown): unknown =>
  typeof error === 'object' && error !== null ? (error as { name?: unknown }).name : undefined;
const isConditionalFailure = (error: unknown): boolean => nameOf(error) === 'ConditionalCheckFailedException';

/** A cancelled transaction whose reason is a failed condition (the lock Delete's, or the Put's). */
const ownershipCancellation = (error: unknown): ReadonlyArray<{ Code?: string }> | undefined => {
  if (nameOf(error) !== 'TransactionCanceledException') return undefined;
  const reasons = (error as { CancellationReasons?: ReadonlyArray<{ Code?: string }> }).CancellationReasons ?? [];
  return reasons.some((reason) => reason.Code === 'ConditionalCheckFailed') ? reasons : undefined;
};

/** The record is this execution's own, live acquisition: same owner, same execution, not draining, not expired. */
const isOwnLive = (held: LockItem, owner: string, execution: Execution, now: Date): boolean =>
  held.lockOwner === owner &&
  held.executionArn === execution.Id &&
  !held.draining &&
  parseMoment(held.lockExpiresAt) > now;

const addSeconds = (moment: Date, seconds: number): Date => new Date(moment.getTime() + seconds * 1000);
const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

/** A stored time that does not read is a corrupt record (`LockRecordInvalid`), not a bad event. */
const checkMoment = (source: string, attr: string, value: unknown): void => {
  try {
    parseMoment(value as string);
  } catch {
    throw new LockRecordInvalid(`the ${source} lock record has an unreadable ${attr}: ${JSON.stringify(value)}`);
  }
};

/** The lock attributes every path reads, and their times; a record that lacks one or holds a corrupt one is never overwritten. */
const readHeld = (source: string, held: Record<string, unknown>): LockItem => {
  for (const attr of [OWNER_ATTR, EXECUTION_ATTR, EXPIRES_ATTR]) {
    if (typeof held[attr] !== 'string') throw new LockRecordInvalid(`the ${source} lock record has no ${attr}`);
  }
  if (held[DRAINING_ATTR] && typeof held[DRAIN_UNTIL_ATTR] !== 'string') {
    throw new LockRecordInvalid(`the ${source} lock record is draining without ${DRAIN_UNTIL_ATTR}`);
  }
  checkMoment(source, EXPIRES_ATTR, held[EXPIRES_ATTR]);
  if (held[DRAINING_ATTR]) checkMoment(source, DRAIN_UNTIL_ATTR, held[DRAIN_UNTIL_ATTR]);
  return held as unknown as LockItem;
};

/** The ownership record of each source on the control table (`lock#<source>`). */
export class DynamoSourceLock {
  private readonly times?: LockTimes;

  constructor(
    private readonly client: SendClient,
    private readonly tableName: string,
    times?: LockTimes,
  ) {
    this.times = times;
  }

  private requirePositiveSeconds(field: keyof LockTimes): number {
    const value = this.times?.[field];
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      throw new RangeError(`DynamoSourceLock requires positive ${field} (got ${String(value)})`);
    }
    return value;
  }

  /**
   * Acquire `source` for the ImportSource `execution` (its context `Id`, `Name`, `StartTime`), or return false to
   * skip this schedule. Never waits and never stops anything. A put refused by its condition is a lost race
   * unless the record read again is this execution's own live record (a first attempt that was applied).
   *
   * `previousExecution(arn)` returns the DescribeExecution status of the holder's execution, or
   * `EXECUTION_MISSING`; `indexJobActive(jobId)` returns whether the recorded job (or, for `undefined`, any job
   * on the source's data source) is STARTING, IN_PROGRESS or STOPPING. Either throws `InspectionFailed` when it
   * cannot complete; any other error propagates.
   */
  async acquireImport(
    source: string,
    execution: Execution,
    previousExecution: (arn: string) => Awaitable<string>,
    indexJobActive: (jobId: string | undefined) => Awaitable<boolean>,
    now: Date = new Date(),
  ): Promise<boolean> {
    const importSeconds = this.requirePositiveSeconds('importSeconds');
    const owner = `${IMPORT_PREFIX}${execution.Name}`;
    const heldRaw = await this.holder(source);
    let condition = 'attribute_not_exists(pk)';
    let values: Values = {};
    let priorOwner: string | undefined;
    if (Object.keys(heldRaw).length > 0) {
      const held = readHeld(source, heldRaw);
      priorOwner = held.lockOwner;
      if (held.lockOwner === owner) {
        // a retry of this execution's own acquisition
        return isOwnLive(held, owner, execution, now);
      }
      if (!(await this.safeToRecover(source, held, now, previousExecution, indexJobActive))) return false;
      // The record must be exactly the one inspected: a concurrent handoff or recovery wins.
      condition = `${OWNER_ATTR} = :prior AND ${EXPIRES_ATTR} = :expiry AND ${EXECUTION_ATTR} = :execution`;
      values = { ':prior': held.lockOwner, ':expiry': held.lockExpiresAt, ':execution': held.executionArn };
      if (held.draining) {
        condition += ` AND ${DRAINING_ATTR} = :draining AND ${DRAIN_UNTIL_ATTR} = :drain`;
        values = { ...values, ':draining': true, ':drain': held.drainUntil };
      } else {
        condition += ` AND attribute_not_exists(${DRAINING_ATTR})`;
      }
    }
    const started = parseMoment(execution.StartTime);
    const item = {
      pk: `${LOCK_PK_PREFIX}${source}`,
      [OWNER_ATTR]: owner,
      [EXECUTION_ATTR]: execution.Id,
      [EXPIRES_ATTR]: utcIso(addSeconds(started, importSeconds)),
      acquiredAt: utcIso(started),
    };
    try {
      await this.put(item, condition, values);
    } catch (error) {
      if (isConditionalFailure(error)) {
        // The SDK may have retried a write whose first attempt was applied but whose answer was lost, so the
        // refusal can be this run's own record. Read it again: only the own live record is an acquisition.
        const current = await this.holder(source);
        if (Object.keys(current).length > 0 && isOwnLive(readHeld(source, current), owner, execution, now)) {
          console.info(
            `${owner} acquired ${source} until ${item[EXPIRES_ATTR]} (its first write was applied; previous owner ${priorOwner})`,
          );
          return true;
        }
        console.info(`${owner} lost the ${source} acquisition race; skipping this schedule`);
        return false;
      }
      throw error;
    }
    console.info(`${owner} acquired ${source} until ${item[EXPIRES_ATTR]} (previous owner ${priorOwner})`);
    return true;
  }

  private async safeToRecover(
    source: string,
    held: LockItem,
    moment: Date,
    previousExecution: (arn: string) => Awaitable<string>,
    indexJobActive: (jobId: string | undefined) => Awaitable<boolean>,
  ): Promise<boolean> {
    const prior = held.lockOwner;
    try {
      const status = await previousExecution(held.executionArn);
      // DescribeExecution is eventually consistent, so a missing execution may have just started. Every
      // execution ends by the record's expiry (its timeout), and one deleted 90 days after it closed is past
      // it: https://docs.aws.amazon.com/step-functions/latest/apireference/API_DescribeExecution.html
      const executionEnded =
        ENDED.has(status) || (status === EXECUTION_MISSING && moment >= parseMoment(held.lockExpiresAt));
      if (!executionEnded) {
        console.info(`${prior} is still ${status}; skipping ${source} this schedule`);
        return false;
      }
      if (prior.startsWith(INDEX_PREFIX)) {
        const active = await indexJobActive(held[INDEX_JOB_ATTR]);
        if (active) console.info(`${prior} ended but a ${source} indexing job is active; skipping this schedule`);
        return !active;
      }
    } catch (error) {
      if (!(error instanceof InspectionFailed)) throw error;
      console.error(`cannot inspect ${prior} of ${source}; skipping this schedule`, error);
      return false;
    }
    if (prior.startsWith(IMPORT_PREFIX)) {
      const safeAfter = held.draining
        ? parseMoment(held.drainUntil as string)
        : addSeconds(parseMoment(held.lockExpiresAt), this.requirePositiveSeconds('drainSeconds'));
      if (moment < safeAfter) {
        console.info(`${prior} may still have importer calls until ${utcIso(safeAfter)}; skipping ${source}`);
        return false;
      }
      return true;
    }
    throw new LockRecordInvalid(`unknown ${source} owner ${JSON.stringify(prior)}`);
  }

  /**
   * Move the record from `import#<importId>` to `index#<execution Name>` in 1 conditional write, or throw
   * `SourceLocked` and write nothing. The expiry is the IndexSource start plus `indexSeconds`, so a retry writes
   * the same item. Returns the expiry. `now` is only logged: no clock decides ownership here.
   */
  async takeOver(source: string, importId: string, execution: Execution, now: Date = new Date()): Promise<string> {
    const indexSeconds = this.requirePositiveSeconds('indexSeconds');
    const owner = `${INDEX_PREFIX}${execution.Name}`;
    const importOwner = `${IMPORT_PREFIX}${importId}`;
    const started = parseMoment(execution.StartTime);
    const expiresAt = utcIso(addSeconds(started, indexSeconds));
    try {
      await this.put(
        {
          pk: `${LOCK_PK_PREFIX}${source}`,
          [OWNER_ATTR]: owner,
          [EXECUTION_ATTR]: execution.Id,
          [EXPIRES_ATTR]: expiresAt,
          acquiredAt: utcIso(started),
        },
        TAKEOVER_CONDITION,
        { ':me': owner, ':import': importOwner },
      );
    } catch (error) {
      if (isConditionalFailure(error)) {
        throw new SourceLocked(`${importOwner} no longer owns ${source}; ${owner} cannot take it over`, {
          cause: error,
        });
      }
      throw error;
    }
    console.info(`${owner} took over ${source} from ${importOwner} until ${expiresAt} (at ${utcIso(now)})`);
    return expiresAt;
  }

  /**
   * Record the Last complete sync and release the record in one transaction, only while `owner` still holds
   * it. Throws `LockLost` (nothing written) otherwise, and `CommitSuperseded` when a newer import is already
   * recorded.
   *
   * A retry of a commit that already landed finds its own job id on the Last complete sync and returns
   * without writing. Returns the item written.
   */
  async commit(
    source: string,
    owner: string,
    request: IndexRequest,
    jobId: string,
    now: Date = new Date(),
  ): Promise<LastCompleteSyncItem> {
    const item = lastCompleteSyncItem(source, request, jobId, utcIso(now));
    try {
      await this.client.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Put: {
                TableName: this.tableName,
                Item: item,
                ConditionExpression: COMMIT_PUT_CONDITION,
                ExpressionAttributeValues: { ':captured': item.snapshotCapturedAt },
              },
            },
            {
              Delete: {
                TableName: this.tableName,
                Key: { pk: `${LOCK_PK_PREFIX}${source}` },
                ConditionExpression: RELEASE_CONDITION,
                ExpressionAttributeValues: { ':me': owner },
              },
            },
          ],
        }),
      );
    } catch (error) {
      const reasons = ownershipCancellation(error);
      if (reasons === undefined) throw error;
      // Reason 0 is the Put of the Last complete sync: a newer import is already recorded.
      if (reasons[0]?.Code === 'ConditionalCheckFailed') {
        throw new CommitSuperseded(`a newer ${source} import is already the last complete sync`, { cause: error });
      }
      // A retry is only ours while no other run holds the lock: a delayed retry after a new
      // run acquired it must not report the old commit as fresh.
      const lock = (await this.get(`${LOCK_PK_PREFIX}${source}`)) as Record<string, unknown> | undefined;
      const current = (await this.get(item.pk)) as LastCompleteSyncItem | undefined;
      if ((!lock || lock[OWNER_ATTR] === owner) && current && current.jobId === jobId) {
        console.info(`${source} last complete sync for job ${jobId} was already committed`);
        return current;
      }
      throw new LockLost(`${owner} no longer owns the ${source} lock; last complete sync not recorded`, {
        cause: error,
      });
    }
    console.info(`committed ${source} last complete sync for job ${jobId} (partial=${item.partial})`);
    return item;
  }

  /** The lock item of `source` as it is now (strongly consistent), or `{}` when free. */
  async holder(source: string): Promise<Record<string, unknown>> {
    return (await this.get(`${LOCK_PK_PREFIX}${source}`)) ?? {};
  }

  /**
   * The Last complete sync's `snapshotCapturedAt`, or "" before the first commit. The scope run records it as the
   * last good sync of a project that goes unreadable.
   */
  async lastSnapshot(source: string): Promise<string> {
    const item = await this.get(`${LAST_COMPLETE_SYNC_PK_PREFIX}${source}`);
    return str(item?.snapshotCapturedAt) ?? '';
  }

  /**
   * Give up ownership. Losing the lock to a new owner is not an error: it means this execution had already
   * expired, and taking the incumbent's lock away would be the bug.
   */
  async release(source: string, owner: string): Promise<void> {
    try {
      await this.client.send(
        new DeleteCommand({
          TableName: this.tableName,
          Key: { pk: `${LOCK_PK_PREFIX}${source}` },
          ConditionExpression: RELEASE_CONDITION,
          ExpressionAttributeValues: { ':me': owner },
        }),
      );
    } catch (error) {
      if (isConditionalFailure(error)) {
        console.warn(`lock for ${source} was no longer owned by ${owner}; leaving it alone`);
        return;
      }
      throw error;
    }
  }

  private async get(pk: string): Promise<Record<string, unknown> | undefined> {
    const response = (await this.client.send(
      new GetCommand({ TableName: this.tableName, Key: { pk }, ConsistentRead: true }),
    )) as { Item?: Record<string, unknown> };
    return response.Item;
  }

  // DynamoDB rejects an empty ExpressionAttributeValues map, so an absent record sends none.
  private async put(item: Record<string, unknown>, condition: string, values: Values): Promise<void> {
    await this.client.send(
      new PutCommand({
        TableName: this.tableName,
        Item: item,
        ConditionExpression: condition,
        ...(Object.keys(values).length > 0 ? { ExpressionAttributeValues: values } : {}),
      }),
    );
  }
}
