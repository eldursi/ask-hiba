// A lock record whose timestamp cannot be read is `LockRecordInvalid`: no path treats it as free, and it stays as it is.
// A missing expiry, a corrupt expiry and a corrupt `drainUntil` of a draining record all refuse the schedule;
// a valid record is read as before. The importer's own owner check (`assertOwner`) answers `LockLost` for the same records.
import { beforeEach, describe, expect, it } from 'vitest';
import { DynamoSourceLock } from './source-lock.js';
import { acquire } from '../handlers/accept-index-request.js';
import { assertOwner } from '../core/source-lock-port.js';
import { LockLost, LockRecordInvalid, type Execution } from '../core/source-record.js';
import { FakeControlTable, quietLogs, type Item } from '../tests/support/fake-control.js';

const NOW = new Date('2026-12-02T12:00:00Z');
const RUN: Execution = {
  Name: 'scheduled-2',
  Id: 'arn:aws:states:eu-west-1:111111111111:execution:ImportSource:scheduled-2',
  StartTime: '2026-12-02T12:00:00.123Z',
};
const never = (): never => {
  throw new Error('no inspection is needed');
};
const ENDED = () => 'FAILED';

let table: FakeControlTable;
let lock: DynamoSourceLock;
beforeEach(() => {
  quietLogs();
  table = new FakeControlTable();
  lock = new DynamoSourceLock(table, table.name, { importSeconds: 45000, indexSeconds: 86400, drainSeconds: 960 });
});

const record = (patch: Item): Item => ({
  pk: 'lock#gitlab',
  lockOwner: 'import#old',
  executionArn: 'arn:aws:states:eu-west-1:111111111111:execution:ImportSource:old',
  lockExpiresAt: '2026-12-01T00:00:00Z',
  ...patch,
});

describe('readHeld: the timestamps of a held record', () => {
  it.each([
    ['a corrupt expiry', record({ lockExpiresAt: 'yesterday' })],
    ['an empty expiry', record({ lockExpiresAt: '' })],
    ['a corrupt drainUntil of a draining record', record({ draining: true, drainUntil: 'soon' })],
    [
      'a corrupt expiry of a record of the same owner',
      record({ lockOwner: 'import#scheduled-2', lockExpiresAt: 'later' }),
    ],
  ])('%s: LockRecordInvalid, not free, kept as it is, no write', async (_name, item) => {
    table.items.set('lock#gitlab', item);
    const before = structuredClone(table.get('lock#gitlab'));
    await expect(lock.acquireImport('gitlab', RUN, ENDED, () => false, NOW)).rejects.toBeInstanceOf(LockRecordInvalid);
    await expect(lock.acquireImport('gitlab', RUN, ENDED, () => false, NOW)).rejects.toMatchObject({
      name: 'LockRecordInvalid',
    });
    expect(table.get('lock#gitlab')).toEqual(before);
  });

  it('a missing expiry is LockRecordInvalid (as before)', async () => {
    const { lockExpiresAt: _gone, ...item } = record({});
    table.items.set('lock#gitlab', item);
    await expect(lock.acquireImport('gitlab', RUN, ENDED, () => false, NOW)).rejects.toBeInstanceOf(LockRecordInvalid);
  });

  it('a valid record of an ended import past its expiry and the drain is recovered, a valid draining record is read', async () => {
    table.items.set('lock#gitlab', record({}));
    expect(await lock.acquireImport('gitlab', RUN, ENDED, () => false, NOW)).toBe(true);
    table.items.set('lock#gitlab', record({ draining: true, drainUntil: '2026-12-02T11:00:00Z' }));
    expect(await lock.acquireImport('gitlab', { ...RUN, Name: 'scheduled-3' }, ENDED, () => false, NOW)).toBe(true);
  });

  it('through the acceptance Lambda body: the error keeps its name and no transient wrapper hides it', async () => {
    table.items.set('lock#gitlab', record({ lockExpiresAt: 'yesterday' }));
    await expect(
      acquire({ source: 'gitlab', execution: RUN }, { gitlab: 'ds' }, lock, never, never, NOW),
    ).rejects.toMatchObject({ name: 'LockRecordInvalid' });
  });

  it('the importer owner check treats the same corrupt expiry as a lost lock, not as a free source', async () => {
    table.items.set('lock#gitlab', record({ lockOwner: 'import#run-1', lockExpiresAt: 'yesterday' }));
    await expect(assertOwner(lock, 'gitlab', 'import#run-1', () => NOW)).rejects.toBeInstanceOf(LockLost);
  });
});
