// D-265: scheduled ownership checks recover or skip without stopping
// operations. Every held record is written by the real writers: acquireImport and takeOver.
// `markDraining` stands in for ImportSource's native MarkLockDraining update, `recordJob` for IndexSource's
// native SaveJobIdOnLock.
import { beforeEach, describe, expect, it } from 'vitest';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { DynamoSourceLock } from './source-lock.js';
import { utcIso } from '../core/formats.js';
import {
  EXECUTION_MISSING,
  InspectionFailed,
  LockRecordInvalid,
  SourceLocked,
  type Execution,
} from '../core/source-record.js';
import { FakeControlTable, quietLogs, type Item } from '../tests/support/fake-control.js';

const NOW = new Date('2026-12-02T12:00:00Z');
const IMPORT_SECONDS = 45000; // 12 h + the 30 min queue handoff
const INDEX_SECONDS = 86400; // 24 h
const DRAIN_SECONDS = 960;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const at = (offsetMs: number): Date => new Date(NOW.getTime() + offsetMs);

/** Step Functions context times carry milliseconds; the lock stores whole seconds. */
const execution = (name: string, start: Date, machine = 'ImportSource'): Execution => {
  return {
    Name: name,
    Id: `arn:aws:states:eu-west-1:111111111111:execution:${machine}:${name}`,
    StartTime: `${start.toISOString().slice(0, 19)}.123Z`,
  };
};

const never = (): never => {
  throw new Error('no inspection is needed');
};

let table: FakeControlTable;
let lock: DynamoSourceLock;

beforeEach(() => {
  quietLogs();
  table = new FakeControlTable();
  lock = new DynamoSourceLock(table, table.name, {
    importSeconds: IMPORT_SECONDS,
    indexSeconds: INDEX_SECONDS,
    drainSeconds: DRAIN_SECONDS,
  });
});

const held = (source = 'gitlab'): Item => table.get(`lock#${source}`)!;

/** An import that acquired a free source at its start. */
const imported = async (name = 'old', start = at(-14 * HOUR), source = 'gitlab'): Promise<Execution> => {
  const run = execution(name, start);
  expect(await lock.acquireImport(source, run, never, never, start)).toBe(true);
  return run;
};

/** An import whose request IndexSource accepted at `start`. */
const indexed = async (importName = 'old', start = at(-13 * HOUR)): Promise<Execution> => {
  await imported(importName, new Date(start.getTime() - HOUR));
  const run = execution(`gitlab-${importName}`, start, 'IndexSource');
  await lock.takeOver('gitlab', importName, run, start);
  return run;
};

const markDraining = (until: Date): void => {
  table.items.set('lock#gitlab', { ...held(), draining: true, drainUntil: utcIso(until) });
};

const recordJob = (jobId: string): void => {
  table.items.set('lock#gitlab', { ...held(), indexJobId: jobId });
};

const schedule = ({
  status = 'FAILED',
  active = false,
  name = 'scheduled-2',
  source = 'gitlab',
} = {}): Promise<boolean> => {
  return lock.acquireImport(
    source,
    execution(name, NOW),
    () => status,
    () => active,
    NOW,
  );
};

describe('acquire import', () => {
  it('absent record acquires fixed import and handoff ownership', async () => {
    expect(await lock.acquireImport('gitlab', execution('scheduled-2', NOW), never, never, NOW)).toBe(true);
    expect(held()).toEqual({
      pk: 'lock#gitlab',
      lockOwner: 'import#scheduled-2',
      acquiredAt: '2026-12-02T12:00:00Z',
      executionArn: 'arn:aws:states:eu-west-1:111111111111:execution:ImportSource:scheduled-2',
      lockExpiresAt: '2026-12-03T00:30:00Z', // start + 12 h + the 30 min queue handoff
    });
  });

  it('the table double refuses an empty value map like dynamodb', async () => {
    // DynamoDB: "ExpressionAttributeValues must not be empty" (ValidationException), so every writer must
    // omit the argument when it has no values; the double enforces it suite-wide.
    await expect(
      table.send(
        new PutCommand({
          TableName: table.name,
          Item: { pk: 'lock#gitlab' },
          ConditionExpression: 'attribute_not_exists(pk)',
          ExpressionAttributeValues: {},
        }),
      ),
    ).rejects.toMatchObject({ name: 'ValidationException' });
  });

  it('repeated acquisition preserves the first expiry', async () => {
    const run = execution('scheduled-2', NOW);
    expect(await lock.acquireImport('gitlab', run, never, never, NOW)).toBe(true);
    const first = held();
    expect(await lock.acquireImport('gitlab', run, never, never, at(5 * MINUTE))).toBe(true);
    expect(held()).toEqual(first);
  });

  it('a running import keeps the source', async () => {
    await imported('old', at(-HOUR));
    expect(await schedule({ status: 'RUNNING' })).toBe(false);
    expect(held().lockOwner).toBe('import#old');
  });

  it('a running index execution skips even after its ownership expired', async () => {
    await indexed('old', at(-30 * HOUR));
    expect((held().lockExpiresAt as string) < utcIso(NOW)).toBe(true);
    expect(await schedule({ status: 'RUNNING', active: false })).toBe(false);
    expect(held().lockOwner).toBe('index#gitlab-old');
  });

  it('a redrive pending execution is not terminated', async () => {
    await indexed();
    expect(await schedule({ status: 'PENDING_REDRIVE' })).toBe(false);
  });

  it('a lock record without lockOwner is refused and kept as it is', async () => {
    table.items.set('lock#gitlab', { pk: 'lock#gitlab', lockExpiresAt: '2999-01-01T00:00:00Z', other: 'kept' });
    await expect(schedule()).rejects.toThrow(LockRecordInvalid);
    expect(held().other).toBe('kept');
  });

  it('sources are owned independently', async () => {
    await imported('old', at(-10 * MINUTE), 'confluence');
    expect(await schedule({ source: 'gitlab' })).toBe(true);
    expect(held('confluence').lockOwner).toBe('import#old');
    expect(held('gitlab').lockOwner).toBe('import#scheduled-2');
  });

  // An owner that is neither an import nor an index fails loudly, after an ended execution.
  it('an unknown owner prefix fails loudly and is kept', async () => {
    table.items.set('lock#gitlab', {
      pk: 'lock#gitlab',
      lockOwner: 'manual#x',
      executionArn: 'arn:x',
      lockExpiresAt: '2000-01-01T00:00:00Z',
    });
    await expect(schedule()).rejects.toThrow(LockRecordInvalid);
    expect(held().lockOwner).toBe('manual#x');
  });
});

describe('uncertain start scheduled recovery', () => {
  // After the index execution ends, 1 complete Bedrock inspection decides. No expiry of the 24-hour index
  // ownership is required.
  it('terminated index with no active job recovers before its ownership expires', async () => {
    await indexed();
    expect((held().lockExpiresAt as string) > utcIso(NOW)).toBe(true);
    expect(await schedule({ status: 'SUCCEEDED', active: false })).toBe(true);
    expect(held().lockOwner).toBe('import#scheduled-2');
  });

  it('terminated index with an active job skips', async () => {
    await indexed();
    expect(await schedule({ status: 'FAILED', active: true })).toBe(false);
    expect(held().lockOwner).toBe('index#gitlab-old');
  });

  it('a failed bedrock inspection skips', async () => {
    await indexed();
    const unavailable = (): never => {
      throw new InspectionFailed('ListIngestionJobs failed');
    };
    expect(await lock.acquireImport('gitlab', execution('scheduled-2', NOW), () => 'FAILED', unavailable, NOW)).toBe(
      false,
    );
    expect(held().lockOwner).toBe('index#gitlab-old');
  });

  it('a failed execution inspection skips', async () => {
    await indexed();
    const unavailable = (): never => {
      throw new InspectionFailed('DescribeExecution failed');
    };
    expect(await lock.acquireImport('gitlab', execution('scheduled-2', NOW), unavailable, never, NOW)).toBe(false);
    expect(held().lockOwner).toBe('index#gitlab-old');
  });

  it('the index execution arn is inspected not the import arn', async () => {
    const indexRun = await indexed();
    const seen: string[] = [];
    await lock.acquireImport(
      'gitlab',
      execution('scheduled-2', NOW),
      (arn) => {
        seen.push(arn);
        return 'RUNNING';
      },
      never,
      NOW,
    );
    expect(seen).toEqual([indexRun.Id]);
  });

  it('a coding error in an inspection is not hidden', async () => {
    await indexed();
    const broken = (): never => {
      throw new TypeError("Cannot read properties of undefined (reading 'status')");
    };
    await expect(lock.acquireImport('gitlab', execution('scheduled-2', NOW), broken, never, NOW)).rejects.toThrow(
      TypeError,
    );
    expect(held().lockOwner).toBe('index#gitlab-old');
  });
});

describe('known index job', () => {
  // SaveJobIdOnLock saves the job id, so the check reads that 1 job; it lists the data source's active
  // jobs only when no id was saved.
  const inspected = async (active = false): Promise<[boolean, Array<string | undefined>]> => {
    const seen: Array<string | undefined> = [];
    const acquired = await lock.acquireImport(
      'gitlab',
      execution('scheduled-2', NOW),
      () => 'FAILED',
      (job) => {
        seen.push(job);
        return active;
      },
      NOW,
    );
    return [acquired, seen];
  };

  it('a recorded job is inspected by its id and a finished job recovers', async () => {
    await indexed();
    recordJob('JOB0000001');
    expect(await inspected(false)).toEqual([true, ['JOB0000001']]);
    expect(held().lockOwner).toBe('import#scheduled-2');
    expect(held()).not.toHaveProperty('indexJobId'); // the new import record starts without a job
  });

  it('a recorded job that still runs skips', async () => {
    await indexed();
    recordJob('JOB0000001');
    expect(await inspected(true)).toEqual([false, ['JOB0000001']]);
    expect(held().indexJobId).toBe('JOB0000001');
  });

  it('without a recorded job the active jobs are listed', async () => {
    await indexed();
    expect(await inspected(false)).toEqual([true, [undefined]]);
  });
});

describe('execution not yet visible', () => {
  // DescribeExecution is eventually consistent, so ExecutionDoesNotExist can describe an execution that has
  // just started. It proves an end only after the record's expiry: every execution ends by then.
  it('an index execution describe cannot find keeps the source until its expiry', async () => {
    await indexed('old', at(-MINUTE));
    expect(await schedule({ status: EXECUTION_MISSING, active: false })).toBe(false);
    expect(held().lockOwner).toBe('index#gitlab-old');
  });

  it('a missing index execution after its expiry has ended', async () => {
    await indexed('old', at(-25 * HOUR)); // e.g. deleted 90 days after it closed
    expect(await schedule({ status: EXECUTION_MISSING, active: false })).toBe(true);
  });

  it('a draining import describe cannot find keeps the source until its expiry', async () => {
    await imported('old', at(-2 * HOUR));
    markDraining(at(-MINUTE));
    expect(await schedule({ status: EXECUTION_MISSING })).toBe(false);
    expect(await schedule({ status: 'ABORTED' })).toBe(true);
  });

  it('a missing import after its expiry and drain has ended', async () => {
    await imported('old', at(-(12 * HOUR + 50 * MINUTE)));
    expect(await schedule({ status: EXECUTION_MISSING })).toBe(true);
  });
});

describe('import handoff and drain', () => {
  it('a successful import keeps its queue handoff allowance', async () => {
    await imported('old', at(-(11 * HOUR + 50 * MINUTE))); // expires at 12:40
    expect(await schedule({ status: 'SUCCEEDED' })).toBe(false);
    expect(held().lockOwner).toBe('import#old');
  });

  it('an expired import waits for outstanding lambda writes', async () => {
    await imported('old', at(-(12 * HOUR + 40 * MINUTE))); // expired at 11:50, + 960 s = 12:06
    expect(await schedule({ status: 'TIMED_OUT' })).toBe(false);
  });

  it('an expired import recovers after the writer allowance', async () => {
    await imported('old', at(-(12 * HOUR + 50 * MINUTE))); // expired at 11:40, + 960 s = 11:56
    expect(await schedule({ status: 'TIMED_OUT' })).toBe(true);
  });

  // The boundary second. Recovery is safe at expiry + drain exactly.
  it('an expired import recovers exactly at expiry plus the writer allowance and not 1 second before', async () => {
    // Expiry = start + 45000 s; safe at expiry + 960 s = start + 45960 s.
    await imported('old', new Date(NOW.getTime() - 45960 * 1000));
    expect(await schedule({ status: 'TIMED_OUT' })).toBe(true);
    table.items.clear();
    await imported('old', new Date(NOW.getTime() - 45959 * 1000));
    expect(await schedule({ status: 'TIMED_OUT' })).toBe(false);
  });

  it('established draining recovers before the original expiry', async () => {
    await imported('old', at(-2 * HOUR));
    markDraining(at(-MINUTE));
    expect(await schedule({ status: 'TIMED_OUT' })).toBe(true);
  });

  it('unfinished draining skips', async () => {
    await imported('old', at(-2 * HOUR));
    markDraining(at(5 * MINUTE));
    expect(await schedule({ status: 'TIMED_OUT' })).toBe(false);
  });

  it('a draining owner does not reacquire its own source', async () => {
    const run = await imported('scheduled-2', at(-30 * MINUTE));
    markDraining(at(5 * MINUTE));
    expect(await lock.acquireImport('gitlab', run, never, never, NOW)).toBe(false);
  });

  // A retry of the own acquisition after its expiry, or from another execution id, is refused.
  it('an own record past its expiry or from another execution is not reacquired', async () => {
    const run = await imported('scheduled-2', at(-13 * HOUR));
    expect(await lock.acquireImport('gitlab', run, never, never, NOW)).toBe(false);
    table.items.clear();
    await imported('scheduled-2', at(-MINUTE));
    expect(await lock.acquireImport('gitlab', { ...run, Id: `${run.Id}-other` }, never, never, NOW)).toBe(false);
  });
});

describe('acquisition race', () => {
  it('a concurrent recovery wins over a stale inspection', async () => {
    await indexed();
    const inspection = async (): Promise<boolean> => {
      // another schedule recovers while this one inspects Bedrock
      expect(
        await lock.acquireImport(
          'gitlab',
          execution('manual-3', NOW),
          () => 'FAILED',
          () => false,
          NOW,
        ),
      ).toBe(true);
      return false;
    };
    expect(await lock.acquireImport('gitlab', execution('scheduled-2', NOW), () => 'FAILED', inspection, NOW)).toBe(
      false,
    );
    expect(held().lockOwner).toBe('import#manual-3');
  });

  it('a concurrent handoff wins over a stale recovery', async () => {
    await imported('old', at(-(12 * HOUR + 50 * MINUTE)));
    const describe_ = async (): Promise<string> => {
      // the late request is accepted while this schedule inspects
      await lock.takeOver('gitlab', 'old', execution('gitlab-old', NOW, 'IndexSource'), NOW);
      return 'SUCCEEDED';
    };
    expect(await lock.acquireImport('gitlab', execution('scheduled-2', NOW), describe_, never, NOW)).toBe(false);
    expect(held().lockOwner).toBe('index#gitlab-old');
  });

  // A draining record changed between the read and the write (drainUntil moved) is not taken.
  it('a draining record that changed after the inspection is not taken', async () => {
    await imported('old', at(-2 * HOUR));
    markDraining(at(-2 * MINUTE));
    const describe_ = (): string => {
      markDraining(at(-MINUTE));
      return 'ABORTED';
    };
    expect(await lock.acquireImport('gitlab', execution('scheduled-2', NOW), describe_, never, NOW)).toBe(false);
    expect(held().lockOwner).toBe('import#old');
  });
});

describe('index acceptance', () => {
  // Acceptance moves the same record to `index#<run>`, records the IndexSource execution, and fixes the
  // expiry at that execution's start + 24 h.
  it('near timeout handoff is accepted within the queue allowance', async () => {
    const start = at(-12 * HOUR);
    await imported('old', start); // the request is sent near hour 12; ownership lasts until 12:30
    const indexStart = new Date(start.getTime() + 12 * HOUR + 20 * MINUTE);
    const indexRun = execution('gitlab-old', indexStart, 'IndexSource');
    const expires = await lock.takeOver('gitlab', 'old', indexRun, new Date(indexStart.getTime() + 3000));
    expect(expires).toBe('2026-12-03T12:20:00Z');
    expect(held()).toEqual({
      pk: 'lock#gitlab',
      lockOwner: 'index#gitlab-old',
      executionArn: indexRun.Id,
      lockExpiresAt: '2026-12-03T12:20:00Z',
      acquiredAt: '2026-12-02T12:20:00Z',
    });
  });

  it('retries keep the same fixed expiry', async () => {
    const indexRun = await indexed();
    const first = held();
    await lock.takeOver('gitlab', 'old', indexRun, at(10 * MINUTE));
    expect(held()).toEqual(first);
  });

  it('a delayed request after another import recovered is rejected and touches nothing', async () => {
    await imported('old', at(-(12 * HOUR + 50 * MINUTE)));
    expect(await schedule({ status: 'SUCCEEDED' })).toBe(true); // the handoff allowance and drain passed
    const before = held();
    await expect(lock.takeOver('gitlab', 'old', execution('gitlab-old', NOW, 'IndexSource'), NOW)).rejects.toThrow(
      SourceLocked,
    );
    expect(held()).toEqual(before);
  });

  it('a request for a released source is rejected', async () => {
    await expect(lock.takeOver('gitlab', 'old', execution('gitlab-old', NOW, 'IndexSource'), NOW)).rejects.toThrow(
      SourceLocked,
    );
    expect(table.items.size).toBe(0);
  });

  it('a second index execution for the same import is rejected', async () => {
    await indexed();
    const before = held();
    await expect(lock.takeOver('gitlab', 'old', execution('replay-1', NOW, 'IndexSource'), NOW)).rejects.toThrow(
      SourceLocked,
    );
    expect(held()).toEqual(before);
  });

  it('an expired import still hands over when nobody recovered the source', async () => {
    // Nothing wrote after that import, so its request still describes the stored content.
    await imported('old', at(-13 * HOUR));
    await lock.takeOver('gitlab', 'old', execution('gitlab-old', NOW, 'IndexSource'), NOW);
    expect(held().lockOwner).toBe('index#gitlab-old');
  });
});
