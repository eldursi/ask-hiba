// The cleanup Lambda end to end: a source whose allowlist no longer names a scope loses that scope's corpus
// objects and state file. The handler builds its own SDK clients (replaced by the fakes through `vi.mock`) and
// reads the bundled allowlist file from `LAMBDA_TASK_ROOT`.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handler } from './cleanup-removed-content.js';
import { emptyState, serializeState, stateKey } from '../core/state.js';
import { aws } from '../tests/support/aws-world.js';
import { FakeDynamo } from '../tests/support/fake-dynamo.js';
import { FakeS3, md5Etag } from '../tests/support/fake-s3.js';
import { SYNC_PROTOCOL } from '../tests/support/fake-control.js';
import type { SyncSource } from '../../contracts/runtime-constants.js';

vi.mock('@aws-sdk/client-s3', async (original) => {
  const { aws, clientTo } = await import('../tests/support/aws-world.js');
  return { ...(await original<typeof import('@aws-sdk/client-s3')>()), S3Client: clientTo(() => aws.s3) };
});
vi.mock('@aws-sdk/client-dynamodb', async (original) => ({
  ...(await original<typeof import('@aws-sdk/client-dynamodb')>()),
  DynamoDBClient: class {},
}));
vi.mock('@aws-sdk/lib-dynamodb', async (original) => {
  const { aws, clientTo } = await import('../tests/support/aws-world.js');
  const DocumentClient = clientTo(() => aws.dynamo);
  return {
    ...(await original<typeof import('@aws-sdk/lib-dynamodb')>()),
    DynamoDBDocumentClient: { from: () => new DocumentClient() },
  };
});

const OWNER = 'import#exec-1';
const context = (ms = 600_000) => ({ awsRequestId: 'invocation-1', getRemainingTimeInMillis: () => ms });

let dir: string;
let s3: FakeS3;
let dynamo: FakeDynamo;

const seed = (source: SyncSource, scope: string): void => {
  const put = (key: string, text: string) =>
    s3.objects.set(key, { body: new TextEncoder().encode(text), etag: md5Etag(new TextEncoder().encode(text)) });
  put(`${source}/${scope}/doc.md`, 'body');
  put(`${source}/${scope}/doc.md.metadata.json`, '{}');
  put(stateKey(source, scope), serializeState(emptyState(source, scope)));
};
const holds = (source: SyncSource, owner = OWNER, patch: Record<string, unknown> = {}) => {
  dynamo.items[`lock#${source}`] = {
    pk: `lock#${source}`,
    lockOwner: owner,
    lockExpiresAt: '2999-01-01T00:00:00Z',
    ...patch,
  };
};
const env = (source: SyncSource) => {
  const vars = { SOURCE_NAME: source, S3_BUCKET: 'corpus', SYSTEM_STATE_TABLE_NAME: 'control', LAMBDA_TASK_ROOT: dir };
  for (const [name, value] of Object.entries(vars)) vi.stubEnv(name, value);
};
const keysOf = (source: SyncSource, scope: string) =>
  [...s3.objects.keys()].filter((k) => k.startsWith(`${source}/${scope}/`) || k === stateKey(source, scope));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cleanup-handler-'));
  s3 = new FakeS3();
  dynamo = new FakeDynamo();
  aws.s3 = s3;
  aws.dynamo = dynamo;
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

describe('the cleanup Lambda', () => {
  it('a GitLab project that left allowed-projects.json loses its objects and state file; a listed one keeps them', async () => {
    writeFileSync(join(dir, 'allowed-projects.json'), JSON.stringify(['g/kept']));
    seed('gitlab', 'g/kept');
    seed('gitlab', 'g/removed');
    holds('gitlab');
    env('gitlab');
    vi.spyOn(console, 'info').mockImplementation(() => undefined);

    const answer = await handler({ source: 'gitlab', owner: OWNER }, context());
    expect(answer).toEqual({ status: 'done', deferred: 0 });
    expect(Object.keys(answer).sort()).toEqual([...SYNC_PROTOCOL.cleanupAnswer.keys].sort()); // the contract
    expect(SYNC_PROTOCOL.cleanupAnswer.statuses).toContain(answer.status);

    expect(keysOf('gitlab', 'g/removed')).toEqual([]);
    expect(keysOf('gitlab', 'g/kept')).toHaveLength(3);
  });

  it('a Confluence space that left allowed-spaces.json is removed the same way', async () => {
    writeFileSync(join(dir, 'allowed-spaces.json'), JSON.stringify(['ENG']));
    seed('confluence', 'ENG');
    seed('confluence', 'OLD');
    holds('confluence');
    env('confluence');
    vi.spyOn(console, 'info').mockImplementation(() => undefined);

    expect(await handler({ source: 'confluence', owner: OWNER }, context())).toEqual({ status: 'done', deferred: 0 });

    expect(keysOf('confluence', 'OLD')).toEqual([]);
    expect(keysOf('confluence', 'ENG')).toHaveLength(3);
  });

  it('an event for another source, an owner without a run name, or a lock held by someone else deletes nothing', async () => {
    writeFileSync(join(dir, 'allowed-projects.json'), JSON.stringify(['g/kept']));
    seed('gitlab', 'g/removed');
    holds('gitlab');
    env('gitlab');

    await expect(handler({ source: 'confluence', owner: OWNER }, context())).rejects.toThrow(
      'cleanup source must match',
    );
    for (const owner of ['import#', 'index#run-1', undefined]) {
      await expect(handler({ source: 'gitlab', owner }, context())).rejects.toThrow('cleanup requires an import owner');
    }
    holds('gitlab', 'import#other');
    await expect(handler({ source: 'gitlab', owner: OWNER }, context())).rejects.toMatchObject({ name: 'LockLost' });
    holds('gitlab', OWNER, { draining: true });
    await expect(handler({ source: 'gitlab', owner: OWNER }, context())).rejects.toMatchObject({ name: 'LockLost' });
    holds('gitlab', OWNER, { lockExpiresAt: '2000-01-01T00:00:00Z' });
    await expect(handler({ source: 'gitlab', owner: OWNER }, context())).rejects.toMatchObject({ name: 'LockLost' });

    expect(keysOf('gitlab', 'g/removed')).toHaveLength(3);
  });

  it('a missing or empty allowlist file refuses the cleanup instead of deleting every scope', async () => {
    seed('gitlab', 'g/removed');
    holds('gitlab');
    env('gitlab');
    await expect(handler({ source: 'gitlab', owner: OWNER }, context())).rejects.toThrow(
      /allowed-projects\.json is missing/,
    );
    writeFileSync(join(dir, 'allowed-projects.json'), '[]');
    await expect(handler({ source: 'gitlab', owner: OWNER }, context())).rejects.toThrow(/is empty/);
    expect(keysOf('gitlab', 'g/removed')).toHaveLength(3);
  });

  it('a call with less than 60 s left stops before its first batch', async () => {
    writeFileSync(join(dir, 'allowed-projects.json'), JSON.stringify(['g/kept']));
    seed('gitlab', 'g/removed');
    holds('gitlab');
    env('gitlab');
    vi.spyOn(console, 'info').mockImplementation(() => undefined);

    const out = await handler({ source: 'gitlab', owner: OWNER }, context(60_000));

    expect(out).not.toEqual({ status: 'done', deferred: 0 });
    expect(keysOf('gitlab', 'g/removed').length).toBeGreaterThan(0);
  });
});
