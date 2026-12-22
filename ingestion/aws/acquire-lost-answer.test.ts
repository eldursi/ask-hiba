// `acquireImport` when its PutItem was applied but the SDK retry was refused by the condition (the answer of attempt 1
// was lost): the run reads the record again and treats its own live record as acquired. Every other record is a
// lost race, and an unreadable record is never taken. A failed re-read is never read as acquired.
import { beforeEach, describe, expect, it } from 'vitest';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { DynamoSourceLock } from './source-lock.js';
import { LockRecordInvalid, type Execution } from '../core/source-record.js';
import { FakeControlTable, quietLogs, type Item } from '../tests/support/fake-control.js';

const NOW = new Date('2026-12-02T12:00:00Z');
const IMPORT_SECONDS = 45000;
const run = (name: string): Execution => ({
  Name: name,
  Id: `arn:aws:states:eu-west-1:111111111111:execution:ImportSource:${name}`,
  StartTime: '2026-12-02T12:00:00.123Z',
});
const NEW = run('scheduled-2');
const never = (): never => {
  throw new Error('no inspection is needed');
};
const ended = () => 'FAILED';
const conditionalFailure = () =>
  Object.assign(new Error('The conditional request failed'), { name: 'ConditionalCheckFailedException' });

/** The first PutItem is applied (then `after` may change the stored item), and its answer is a conditional failure, as the SDK retry would report. */
class AppliedThenRefused extends FakeControlTable {
  puts = 0;
  constructor(private readonly after: (items: Map<string, Item>) => void = () => {}) {
    super();
  }
  override async send(command: unknown): Promise<unknown> {
    if (command instanceof PutCommand) {
      this.puts += 1;
      if (this.puts === 1) {
        await super.send(command);
        this.after(this.items);
        throw conditionalFailure();
      }
    }
    return super.send(command);
  }
}

let table: FakeControlTable;
const lockOf = (t: FakeControlTable) =>
  new DynamoSourceLock(t, t.name, { importSeconds: IMPORT_SECONDS, indexSeconds: 86400, drainSeconds: 960 });
beforeEach(() => quietLogs());
const held = () => table.get('lock#gitlab')!;
const old = (patch: Item = {}): Item => ({
  pk: 'lock#gitlab',
  lockOwner: 'import#old',
  executionArn: run('old').Id,
  lockExpiresAt: '2026-12-01T00:00:00Z',
  ...patch,
});

describe('a PutItem that was applied and then refused on retry', () => {
  it('a fresh acquire is acquired, once', async () => {
    table = new AppliedThenRefused();
    expect(await lockOf(table).acquireImport('gitlab', NEW, never, never, NOW)).toBe(true);
    expect(held()).toMatchObject({
      lockOwner: 'import#scheduled-2',
      executionArn: NEW.Id,
      lockExpiresAt: '2026-12-03T00:30:00Z',
    });
    expect((table as AppliedThenRefused).puts).toBe(1);
    expect(table.gets.at(-1)).toEqual({ pk: 'lock#gitlab', consistent: true });
  });

  it('the recovery of an ended holder is acquired', async () => {
    table = new AppliedThenRefused();
    table.items.set('lock#gitlab', old());
    expect(await lockOf(table).acquireImport('gitlab', NEW, ended, () => false, NOW)).toBe(true);
    expect(held().lockOwner).toBe('import#scheduled-2');
  });
});

describe('guards: every other record after a refused put is a lost race', () => {
  it('another run really won: false, its record untouched', async () => {
    // The source was free when read; another run's record is there when the put is checked, so the condition fails for real.
    table = new (class extends FakeControlTable {
      override async send(command: unknown): Promise<unknown> {
        if (command instanceof PutCommand) {
          this.items.set(
            'lock#gitlab',
            old({ lockOwner: 'import#other', executionArn: run('other').Id, lockExpiresAt: '2026-12-03T00:00:00Z' }),
          );
        }
        return super.send(command);
      }
    })();
    expect(await lockOf(table).acquireImport('gitlab', NEW, never, never, NOW)).toBe(false);
    expect(held().lockOwner).toBe('import#other');
  });

  it('the record is gone on the re-read: false', async () => {
    table = new AppliedThenRefused((items) => items.delete('lock#gitlab'));
    expect(await lockOf(table).acquireImport('gitlab', NEW, never, never, NOW)).toBe(false);
  });

  it('the same owner name with another execution ARN: false', async () => {
    table = new AppliedThenRefused((items) =>
      items.set('lock#gitlab', { ...items.get('lock#gitlab')!, executionArn: run('elsewhere').Id }),
    );
    expect(await lockOf(table).acquireImport('gitlab', NEW, never, never, NOW)).toBe(false);
  });

  it('a draining record: false', async () => {
    table = new AppliedThenRefused((items) =>
      items.set('lock#gitlab', { ...items.get('lock#gitlab')!, draining: true, drainUntil: '2026-12-02T12:16:00Z' }),
    );
    expect(await lockOf(table).acquireImport('gitlab', NEW, never, never, NOW)).toBe(false);
  });

  it('an expired own record: false', async () => {
    table = new AppliedThenRefused((items) =>
      items.set('lock#gitlab', { ...items.get('lock#gitlab')!, lockExpiresAt: '2026-12-02T11:59:59Z' }),
    );
    expect(await lockOf(table).acquireImport('gitlab', NEW, never, never, NOW)).toBe(false);
  });

  it('a corrupt record on the re-read: LockRecordInvalid, never acquired', async () => {
    table = new AppliedThenRefused((items) =>
      items.set('lock#gitlab', { ...items.get('lock#gitlab')!, lockExpiresAt: 'yesterday' }),
    );
    await expect(lockOf(table).acquireImport('gitlab', NEW, never, never, NOW)).rejects.toBeInstanceOf(
      LockRecordInvalid,
    );
  });

  it('an error in the re-read propagates and is never read as acquired', async () => {
    table = new AppliedThenRefused();
    const boom = Object.assign(new Error('read failed'), { name: 'InternalServerError' });
    const send = table.send.bind(table);
    let puts = 0;
    table.send = async (command: unknown) => {
      if (command instanceof PutCommand) puts += 1;
      else if (puts >= 1) throw boom;
      return send(command);
    };
    await expect(lockOf(table).acquireImport('gitlab', NEW, never, never, NOW)).rejects.toBe(boom);
  });

  it('2 concurrent acquirers of a free source: exactly 1 true', async () => {
    table = new FakeControlTable();
    const lock = lockOf(table);
    const results = await Promise.all(
      [run('a'), run('b')].map((r) => lock.acquireImport('gitlab', r, never, never, NOW)),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(held().lockOwner).toBe(results[0] ? 'import#a' : 'import#b');
  });
});
