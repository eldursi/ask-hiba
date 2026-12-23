// Opt-in live suite for the source lock against the dev system state table (CDK id FreshnessTable). It runs only
// with ASK_HIBA_LIVE_TABLE=<dev table name> (and AWS credentials for eu-west-1); it is skipped otherwise.
// The unit tests use fakes that throw the real SDK error classes; this suite checks that the REAL service
// answers with the shapes `commit` reads: `CancellationReasons[0]` of a cancelled transaction, and the
// conditional-check failures of the lock Puts and Deletes.
//
//   ASK_HIBA_LIVE_TABLE=<table> pnpm exec vitest run ingestion/tests/live/lock.live.test.ts
//
// It writes only to a test-only source name (`live-test-<random>`: lock#, source# items) and deletes both items
// afterwards. Never point it at a table that holds a real source named like that.
import { randomBytes } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, describe, expect, it } from 'vitest';
import { DynamoSourceLock } from '../../aws/source-lock.js';
import { CommitSuperseded, LockLost, SourceLocked, type Execution } from '../../core/source-record.js';

const TABLE = process.env.ASK_HIBA_LIVE_TABLE;
const SOURCE = `live-test-${randomBytes(4).toString('hex')}`;
const NOW = new Date();
const HOUR = 3600_000;

const client = DynamoDBDocumentClient.from(new DynamoDBClient({ region: process.env.AWS_REGION ?? 'eu-west-1' }));
const lock = new DynamoSourceLock(client, TABLE ?? 'unset', {
  importSeconds: 45000,
  indexSeconds: 86400,
  drainSeconds: 960,
});

const run = (name: string, machine: string, start = NOW): Execution => ({
  Name: name,
  Id: `arn:aws:states:eu-west-1:000000000000:execution:${machine}:${name}`,
  StartTime: start.toISOString(),
});
const request = (snapshotCapturedAt: string) => ({
  source: SOURCE,
  importId: 'live-1',
  snapshotCapturedAt,
  importComplete: true,
  partial: false,
});
const read = async (pk: string): Promise<Record<string, unknown> | undefined> =>
  (
    (await client.send(new GetCommand({ TableName: TABLE, Key: { pk }, ConsistentRead: true }))) as {
      Item?: Record<string, unknown>;
    }
  ).Item;
const never = (): never => {
  throw new Error('no inspection is needed');
};

describe.skipIf(!TABLE)('the source lock against the dev table (live)', () => {
  afterAll(async () => {
    for (const pk of [`lock#${SOURCE}`, `source#${SOURCE}`])
      await client.send(new DeleteCommand({ TableName: TABLE, Key: { pk } }));
  });

  it('acquire, take over, commit landed, commit retried', async () => {
    expect(await lock.acquireImport(SOURCE, run('live-1', 'ImportSource'), never, never, NOW)).toBe(true);
    expect((await read(`lock#${SOURCE}`))?.lockOwner).toBe('import#live-1');
    // A second import cannot take a held source whose execution still runs.
    expect(await lock.acquireImport(SOURCE, run('live-2', 'ImportSource'), () => 'RUNNING', never, NOW)).toBe(false);

    const expires = await lock.takeOver(SOURCE, 'live-1', run('live-index-1', 'IndexSource'), NOW);
    expect(expires).toMatch(/Z$/);
    expect((await read(`lock#${SOURCE}`))?.lockOwner).toBe('index#live-index-1');
    await expect(lock.takeOver(SOURCE, 'other-import', run('live-index-2', 'IndexSource'), NOW)).rejects.toBeInstanceOf(
      SourceLocked,
    );

    const landed = await lock.commit(SOURCE, 'index#live-index-1', request('2026-12-02T03:00:00Z'), 'JOBLIVE01');
    expect(landed.jobId).toBe('JOBLIVE01');
    expect(await read(`lock#${SOURCE}`)).toBeUndefined();
    expect((await read(`source#${SOURCE}`))?.jobId).toBe('JOBLIVE01');
    expect(await lock.lastSnapshot(SOURCE)).toBe('2026-12-02T03:00:00Z');

    // The retry of a commit that landed: the real service cancels the transaction (the lock Delete finds no item).
    const retried = await lock.commit(SOURCE, 'index#live-index-1', request('2026-12-02T03:00:00Z'), 'JOBLIVE01');
    expect(retried.jobId).toBe('JOBLIVE01');
  });

  it('commit superseded, lock lost, release', async () => {
    // Superseded: the Last complete sync is newer than the request; the real reason 0 is ConditionalCheckFailed.
    await client.send(
      new PutCommand({
        TableName: TABLE,
        Item: {
          pk: `lock#${SOURCE}`,
          lockOwner: 'index#live-old',
          executionArn: 'arn:x',
          lockExpiresAt: new Date(NOW.getTime() + HOUR).toISOString().slice(0, 19) + 'Z',
          acquiredAt: 'x',
        },
      }),
    );
    await expect(
      lock.commit(SOURCE, 'index#live-old', request('2026-12-01T03:00:00Z'), 'JOBLIVE00'),
    ).rejects.toBeInstanceOf(CommitSuperseded);
    expect((await read(`source#${SOURCE}`))?.jobId).toBe('JOBLIVE01');
    expect((await read(`lock#${SOURCE}`))?.lockOwner).toBe('index#live-old'); // left for the release step

    // Lock lost: another run holds the source; the retry of an older job is not reported as committed.
    await expect(
      lock.commit(SOURCE, 'index#someone-else', request('2026-12-03T03:00:00Z'), 'JOBLIVE02'),
    ).rejects.toBeInstanceOf(LockLost);
    expect((await read(`source#${SOURCE}`))?.jobId).toBe('JOBLIVE01');

    // Release by a non-owner leaves the lock; release by the owner clears it.
    await lock.release(SOURCE, 'index#someone-else');
    expect((await read(`lock#${SOURCE}`))?.lockOwner).toBe('index#live-old');
    await lock.release(SOURCE, 'index#live-old');
    expect(await read(`lock#${SOURCE}`)).toBeUndefined();
  });
});
