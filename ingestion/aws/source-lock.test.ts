// Exclusive source ownership: the conditional release. Without
// ownership, an older import could finish last and overwrite newer documents. Acquisition and handoff
// are tested in scheduled-ownership.test.ts; this file tests the release, which every writer sends with
// the contract's `release` condition.
import { beforeEach, describe, expect, it } from 'vitest';
import { DynamoSourceLock } from './source-lock.js';
import { RELEASE_CONDITION } from '../core/source-record.js';
import {
  FakeControlTable,
  SOURCE_RECORD,
  conditionalFailure,
  quietLogs,
  seedLock,
} from '../tests/support/fake-control.js';

const NOW = new Date('2026-09-23T03:00:00Z');
const lockOf = (table: FakeControlTable): DynamoSourceLock => new DynamoSourceLock(table, table.name);

beforeEach(() => {
  quietLogs();
});

describe('the conditions match the contract', () => {
  it('the release condition is the contract one', () => {
    expect(RELEASE_CONDITION).toBe(SOURCE_RECORD.lock.conditions.release);
  });
});

describe('release', () => {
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

describe('holder', () => {
  // Holder and lastSnapshot read strongly consistent.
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
});

describe('LockTimes guards on acquireImport and takeOver', () => {
  const run = {
    Name: 'run-1',
    Id: 'arn:aws:states:eu-west-1:111111111111:execution:ImportSource:run-1',
    StartTime: '2026-09-23T03:00:00.000Z',
  };
  const indexRun = {
    Name: 'gitlab-run-1',
    Id: 'arn:aws:states:eu-west-1:111111111111:execution:IndexSource:gitlab-run-1',
    StartTime: '2026-09-23T03:10:00.000Z',
  };
  const never = (): never => {
    throw new Error('no inspection');
  };

  it('read/release/commit callers can construct DynamoSourceLock without LockTimes', async () => {
    const table = new FakeControlTable();
    const lock = new DynamoSourceLock(table, table.name);
    expect(await lock.holder('gitlab')).toEqual({});
  });

  it('acquireImport without LockTimes or with non-positive importSeconds throws and writes nothing', async () => {
    const table = new FakeControlTable();
    const withoutTimes = new DynamoSourceLock(table, table.name);
    await expect(withoutTimes.acquireImport('gitlab', run, never, never, NOW)).rejects.toThrow(RangeError);
    expect(table.items.size).toBe(0);

    const zeroImport = new DynamoSourceLock(table, table.name, {
      importSeconds: 0,
      indexSeconds: 86400,
      drainSeconds: 960,
    });
    await expect(zeroImport.acquireImport('gitlab', run, never, never, NOW)).rejects.toThrow(RangeError);
    expect(table.items.size).toBe(0);
  });

  it('takeOver without LockTimes or with non-positive indexSeconds throws and writes nothing', async () => {
    const table = new FakeControlTable();
    await seedLock(table, 'gitlab', 'import#run-1', NOW);
    const before = table.snapshot();

    const withoutTimes = new DynamoSourceLock(table, table.name);
    await expect(withoutTimes.takeOver('gitlab', 'run-1', indexRun, NOW)).rejects.toThrow(RangeError);
    expect(table.snapshot()).toEqual(before);

    const zeroIndex = new DynamoSourceLock(table, table.name, {
      importSeconds: 45000,
      indexSeconds: 0,
      drainSeconds: 960,
    });
    await expect(zeroIndex.takeOver('gitlab', 'run-1', indexRun, NOW)).rejects.toThrow(RangeError);
    expect(table.snapshot()).toEqual(before);
  });

  it('recovering a non-draining expired import with non-positive drainSeconds throws instead of skipping drain', async () => {
    const table = new FakeControlTable();
    table.items.set('lock#gitlab', {
      pk: 'lock#gitlab',
      lockOwner: 'import#old',
      executionArn: 'arn:aws:states:eu-west-1:111111111111:execution:ImportSource:old',
      lockExpiresAt: '2026-09-23T02:00:00Z',
      acquiredAt: '2026-09-22T13:30:00Z',
    });
    const zeroDrain = new DynamoSourceLock(table, table.name, {
      importSeconds: 45000,
      indexSeconds: 86400,
      drainSeconds: 0,
    });
    await expect(zeroDrain.acquireImport('gitlab', run, () => 'TIMED_OUT', never, NOW)).rejects.toThrow(RangeError);
    expect(table.get('lock#gitlab')?.lockOwner).toBe('import#old');
  });
});
