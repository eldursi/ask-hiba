// Twin of test_source_record.py. The source lock module is the only writer of the Last complete sync.
// IndexSource's finalisation COMMITs (1 transaction: put the Last complete sync, delete the lock on the
// condition that this run still owns it) or RELEASEs. The item shape is pinned by
// contracts/source-record.contract.json. Each commit branch has a test (R3): landed, retry of a landed
// commit, superseded (`CancellationReasons[0]`), lock lost, lock taken by a new run.
import { beforeEach, describe, expect, it } from 'vitest';
import { ThrottlingException } from '@aws-sdk/client-dynamodb';
import { DynamoSourceLock, NO_ACQUIRE_TIMES } from '../aws/source-lock.js';
import type { IndexRequest } from '../core/index-request.js';
import {
  CommitSuperseded, InvalidEvent, LAST_COMPLETE_SYNC_PK_PREFIX, LOCK_PK_PREFIX, LockLost, lastCompleteSyncItem,
} from '../core/source-record.js';
import { FakeControlTable, SOURCE_RECORD, cancelled, quietLogs, seedLock } from './support/fake-control.js';

const NOW = new Date('2026-11-18T03:00:00Z');
const LATER = new Date('2026-11-18T03:40:00Z');

/**
 * The indexing request ImportSource sends after an import (runs.py `index_request`): partial while
 * documents were held back or a project or space was unreadable; not complete while a document was
 * unread. The engine run that produces these flags is ticket 04 (`importBatch`).
 */
function exported({ heldBack = false, unread = false } = {}): IndexRequest {
  return { source: 'gitlab', importId: 'run-1', snapshotCapturedAt: '2026-11-18T03:00:00Z', importComplete: !unread, partial: heldBack };
}

async function locked(table: FakeControlTable, owner = 'exec-1'): Promise<DynamoSourceLock> {
  await seedLock(table, 'gitlab', owner, NOW);
  return new DynamoSourceLock(table, table.name, NO_ACQUIRE_TIMES);
}

beforeEach(() => {
  quietLogs();
});

describe('TestContract', () => {
  it('the last complete sync item matches the contract example', () => {
    const { example } = SOURCE_RECORD.lastCompleteSync;
    const { commit } = example;
    const item = lastCompleteSyncItem(commit.request.source, commit.request, commit.jobId, commit.indexedAt);
    expect(item).toEqual(example.item);
    expect(Object.keys(item).sort()).toEqual([...SOURCE_RECORD.lastCompleteSync.attributes].sort());
  });

  it('the lock item matches the contract', async () => {
    // acquireImport writes every attribute except the 2 that ImportSource's native MarkDraining sets and
    // the 1 that IndexSource's native RecordIndexJob sets.
    const table = new FakeControlTable();
    const run = { Name: 'run-1', Id: 'arn:execution:run-1', StartTime: '2026-11-18T03:00:00.000Z' };
    const never = (): never => { throw new Error('no inspection'); };
    expect(await new DynamoSourceLock(table, table.name, { ...NO_ACQUIRE_TIMES, importSeconds: 45000 }).acquireImport('gitlab', run, never, never, NOW)).toBe(true);
    expect([...Object.keys(table.get('lock#gitlab')!), 'drainUntil', 'draining', 'indexJobId'].sort())
      .toEqual([...SOURCE_RECORD.lock.attributes].sort());
    // Added: the item equals the contract's attribute names with these values.
    expect(table.get('lock#gitlab')).toEqual({
      pk: 'lock#gitlab', lockOwner: 'import#run-1', executionArn: 'arn:execution:run-1',
      lockExpiresAt: '2026-11-18T15:30:00Z', acquiredAt: '2026-11-18T03:00:00Z',
    });
  });

  it('key prefixes match the contract', () => {
    expect(LOCK_PK_PREFIX).toBe(SOURCE_RECORD.lock.pkPrefix);
    expect(LAST_COMPLETE_SYNC_PK_PREFIX).toBe(SOURCE_RECORD.lastCompleteSync.pkPrefix);
    expect(SOURCE_RECORD.partitionKey).toBe('pk');
  });
});

describe('TestCommitThroughTheEngine', () => {
  it('a held back document sets partial and the next clean commit clears it', async () => {
    const table = new FakeControlTable();
    await (await locked(table, 'exec-1')).commit('gitlab', 'exec-1', exported({ heldBack: true }), 'job-1', LATER);
    expect(table.get('source#gitlab')?.partial).toBe(true);
    expect(table.get('lock#gitlab')).toBeUndefined(); // the same transaction released the lock

    await (await locked(table, 'exec-2')).commit('gitlab', 'exec-2', exported(), 'job-2', LATER);
    expect(table.get('source#gitlab')).toEqual({
      pk: 'source#gitlab', partial: false, jobId: 'job-2',
      snapshotCapturedAt: '2026-11-18T03:00:00Z', indexedAt: '2026-11-18T03:40:00Z',
    });
  });

  it('an incomplete export is never committed', async () => {
    const table = new FakeControlTable();
    const lock = await locked(table);
    await expect(lock.commit('gitlab', 'exec-1', exported({ unread: true }), 'job-1', LATER)).rejects.toThrow(InvalidEvent);
    expect(table.get('source#gitlab')).toBeUndefined();
    expect(table.transactions).toBe(0);
    expect(table.get('lock#gitlab')).toBeDefined(); // left for the release step
  });

  it('commit is one transaction with no second action on the lock', async () => {
    const table = new FakeControlTable();
    await (await locked(table)).commit('gitlab', 'exec-1', exported(), 'job-1', LATER);
    expect(table.transactions).toBe(1);
    // Added: the 2 conditions of that transaction, in order.
    expect(table.conditions.slice(-2)).toEqual(['attribute_not_exists(pk) OR snapshotCapturedAt <= :captured', 'lockOwner = :me']);
  });

  // Added: a commit without a job id is refused (refused with a ValueError).
  it('a commit without a job id is refused', async () => {
    const table = new FakeControlTable();
    await expect((await locked(table)).commit('gitlab', 'exec-1', exported(), '', LATER)).rejects.toThrow(InvalidEvent);
    expect(table.transactions).toBe(0);
  });
});

describe('TestCommitRefusesAnotherOwner', () => {
  it('a lock owned by another run refuses and writes nothing', async () => {
    const table = new FakeControlTable();
    table.items.set('lock#gitlab', { pk: 'lock#gitlab', lockOwner: 'exec-2', lockExpiresAt: 'x', acquiredAt: 'x' });
    await expect(new DynamoSourceLock(table, table.name, NO_ACQUIRE_TIMES).commit('gitlab', 'exec-1', exported(), 'job-1', LATER)).rejects.toThrow(LockLost);
    expect(table.get('source#gitlab')).toBeUndefined();
    expect(table.get('lock#gitlab')?.lockOwner).toBe('exec-2');
  });

  it('a lock that is gone refuses', async () => {
    const table = new FakeControlTable();
    await expect(new DynamoSourceLock(table, table.name, NO_ACQUIRE_TIMES).commit('gitlab', 'exec-1', exported(), 'job-1', LATER)).rejects.toThrow(LockLost);
    expect(table.items.size).toBe(0);
  });

  it('a retried commit that already landed succeeds without writing', async () => {
    // A Step Functions retry of the commit task finds its own last complete sync and no lock.
    const table = new FakeControlTable();
    const lock = await locked(table);
    const first = await lock.commit('gitlab', 'exec-1', exported(), 'job-1', LATER);
    const before = table.snapshot();
    expect(await lock.commit('gitlab', 'exec-1', exported(), 'job-1', LATER)).toEqual(first);
    expect(table.snapshot()).toEqual(before);
  });

  it('a delayed retry after another run took the lock is refused', async () => {
    // The old run's commit landed, a new run took the lock, then the old run's retry arrives. Its own job
    // id is on the last complete sync, but it no longer owns the source.
    const table = new FakeControlTable();
    await (await locked(table, 'old')).commit('gitlab', 'old', exported(), 'job-old', LATER);
    await locked(table, 'new');
    const before = table.snapshot();
    await expect(new DynamoSourceLock(table, table.name, NO_ACQUIRE_TIMES).commit('gitlab', 'old', exported(), 'job-old', LATER)).rejects.toThrow(LockLost);
    expect(table.snapshot()).toEqual(before);
    expect(table.get('lock#gitlab')?.lockOwner).toBe('new');
  });

  it('an older export never replaces a newer last complete sync', async () => {
    // A replayed old request: its run owns the lock again, but a newer import is already recorded.
    // Nothing is written and the lock stays for the workflow to release.
    const table = new FakeControlTable();
    const newer = { ...exported(), snapshotCapturedAt: '2026-11-19T03:00:00Z' };
    const older = { ...exported(), snapshotCapturedAt: '2026-11-18T03:00:00Z' };
    await (await locked(table, 'new')).commit('gitlab', 'new', newer, 'job-new', LATER);
    await locked(table, 'old');
    await expect(new DynamoSourceLock(table, table.name, NO_ACQUIRE_TIMES).commit('gitlab', 'old', older, 'job-old', LATER)).rejects.toThrow(CommitSuperseded);
    expect(table.get('source#gitlab')?.jobId).toBe('job-new');
    expect(table.get('lock#gitlab')?.lockOwner).toBe('old');
  });

  it('a cancellation for another reason is not read as a lost lock', async () => {
    const table = new FakeControlTable();
    const lock = await locked(table);
    table.failNext(cancelled(['TransactionConflict', 'None']), 'TransactWrite');
    await expect(lock.commit('gitlab', 'exec-1', exported(), 'job-1', LATER)).rejects.toMatchObject({ name: 'TransactionCanceledException' });
  });

  // Added (R3): only reason 0, the Put of the Last complete sync, means superseded.
  it('a failed lock delete alone is a lost lock not a superseded commit', async () => {
    const table = new FakeControlTable();
    const lock = await locked(table);
    table.failNext(cancelled(['None', 'ConditionalCheckFailed']), 'TransactWrite');
    await expect(lock.commit('gitlab', 'exec-1', exported(), 'job-1', LATER)).rejects.toThrow(LockLost);
  });

  it('a failed put is superseded even when the lock delete also failed', async () => {
    const table = new FakeControlTable();
    const lock = await locked(table);
    table.failNext(cancelled(['ConditionalCheckFailed', 'ConditionalCheckFailed']), 'TransactWrite');
    await expect(lock.commit('gitlab', 'exec-1', exported(), 'job-1', LATER)).rejects.toThrow(CommitSuperseded);
  });

  it('a throttled transaction propagates the sdk error', async () => {
    const table = new FakeControlTable();
    const lock = await locked(table);
    table.failNext(new ThrottlingException({ message: 'slow down', $metadata: {} }), 'TransactWrite');
    await expect(lock.commit('gitlab', 'exec-1', exported(), 'job-1', LATER)).rejects.toBeInstanceOf(ThrottlingException);
  });
});

describe('TestLocks', () => {
  it('commit by the ingest owner writes the last complete sync and removes the lock in 1 transaction', async () => {
    const table = new FakeControlTable();
    await seedLock(table, 'gitlab', 'index#run-1');
    const request = { source: 'gitlab', importId: 'run-1', snapshotCapturedAt: '2026-11-19T03:00:04Z', importComplete: true, partial: false };
    const item = await new DynamoSourceLock(table, table.name, NO_ACQUIRE_TIMES).commit('gitlab', 'index#run-1', request, 'job-1');
    expect(item.partial).toBe(false);
    expect(table.transactions).toBe(1);
    expect(table.get('source#gitlab')?.snapshotCapturedAt).toBe('2026-11-19T03:00:04Z');
    expect(table.get('lock#gitlab')).toBeUndefined();
  });
});
