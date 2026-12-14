// Twin of test_source_lock.py. Exclusive source ownership (F4): the conditional release. Without
// ownership, an older import could finish last and overwrite newer documents. Acquisition and handoff
// are tested in scheduled-ownership.test.ts; this file tests the release, which every writer sends with
// the contract's `release` condition.
import { beforeEach, describe, expect, it } from 'vitest';
import { DynamoSourceLock, NO_ACQUIRE_TIMES } from '../aws/source-lock.js';
import { RELEASE_CONDITION } from '../core/source-record.js';
import { FakeControlTable, SOURCE_RECORD, conditionalFailure, quietLogs, seedLock } from './support/fake-control.js';

const NOW = new Date('2026-09-23T03:00:00Z');
const lockOf = (table: FakeControlTable): DynamoSourceLock => new DynamoSourceLock(table, table.name, NO_ACQUIRE_TIMES);

beforeEach(() => {
  quietLogs();
});

describe('TestTheConditionsMatchTheContract', () => {
  it('the release condition is the contract one', () => {
    expect(RELEASE_CONDITION).toBe(SOURCE_RECORD.lock.conditions.release);
  });
});

describe('TestRelease', () => {
  it('release clears the lock', async () => {
    const table = new FakeControlTable();
    await seedLock(table, 'gitlab', 'nightly-1', NOW);
    await lockOf(table).release('gitlab', 'nightly-1');
    expect(table.items.size).toBe(0);
  });

  it('release is conditional on still owning the lock', async () => {
    // Without the ownership condition an expired run would strip the lock from whoever took over.
    // Asserting the expression is sent, not just that the item vanished, makes this test able to fail.
    const table = new FakeControlTable();
    await seedLock(table, 'gitlab', 'nightly-1', NOW);
    await lockOf(table).release('gitlab', 'nightly-1');
    expect(table.conditions.at(-1)).toBe('lockOwner = :me');
  });

  it('release cannot take a lock that has changed hands', async () => {
    const table = new FakeControlTable();
    await seedLock(table, 'gitlab', 'live-2', NOW);
    await lockOf(table).release('gitlab', 'dead-1'); // no throw
    expect(table.get('lock#gitlab')?.lockOwner).toBe('live-2');
  });

  it('releasing a lock owned by someone else is not an error', async () => {
    // The owner may already have expired and been displaced; losing that race is not a failure.
    const table = new FakeControlTable();
    await seedLock(table, 'gitlab', 'nightly-1', NOW);
    table.failNext(conditionalFailure(), 'Delete');
    await expect(lockOf(table).release('gitlab', 'nightly-1')).resolves.toBeUndefined();
    expect(table.get('lock#gitlab')?.lockOwner).toBe('nightly-1');
  });
});

describe('TestHolder', () => {
  // Added: holder and lastSnapshot read strongly consistent.
  it('holder and last snapshot read the current items', async () => {
    const table = new FakeControlTable();
    const lock = lockOf(table);
    expect(await lock.holder('gitlab')).toEqual({});
    expect(await lock.lastSnapshot('gitlab')).toBe('');
    await seedLock(table, 'gitlab', 'nightly-1', NOW);
    table.items.set('source#gitlab', { pk: 'source#gitlab', snapshotCapturedAt: '2026-09-22T03:00:00Z' });
    expect((await lock.holder('gitlab')).lockOwner).toBe('nightly-1');
    expect(await lock.lastSnapshot('gitlab')).toBe('2026-09-22T03:00:00Z');
    expect(table.gets.every((g) => g.consistent)).toBe(true);
  });

  // Added: a snapshot that is not a string reads as "never synced".
  it('a last snapshot that is not text reads as empty', async () => {
    const table = new FakeControlTable();
    table.items.set('source#gitlab', { pk: 'source#gitlab', snapshotCapturedAt: 7 });
    expect(await lockOf(table).lastSnapshot('gitlab')).toBe('');
  });
});
