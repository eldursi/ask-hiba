// A state write that S3 refuses for a reason that proves nothing was written (`AccessDenied`, `NoSuchBucket`)
// surfaces under its own name, in the import and in the cleanup, and the call writes nothing after it. Every
// other error of a state write stays `ScopeOwned`, because the write may have been applied. The ImportSource
// route of each name is in `tests/import-error-routes.test.ts`.
import { S3ServiceException } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { CorpusStore } from '../aws/corpus-store.js';
import { StateStore } from '../aws/state-store.js';
import { cleanupByPrefix } from './cleanup-by-prefix.js';
import { ScopeOwned } from './errors.js';
import type { ListOutcome, ScopeAdapter } from './scope-adapter.js';
import { runScope } from './scope-run.js';
import { emptyState, serializeState, stateKey } from './state.js';
import { FakeS3, md5Etag } from '../tests/support/fake-s3.js';

const NOW = new Date('2026-12-03T03:00:00Z');
const moved: ListOutcome = {
  done: { kind: 'delta', target: { branch: 'main', sha: 'b'.repeat(40) }, refs: [], removals: [] },
};
const refusal = (name: string, status: number) =>
  new S3ServiceException({ name, $fault: 'client', $metadata: { httpStatusCode: status }, message: name });
const DEFINITE = [
  ['AccessDenied', refusal('AccessDenied', 403)],
  ['NoSuchBucket', refusal('NoSuchBucket', 404)],
] as const;
const UNKNOWN = [
  ['an unlisted client error', refusal('InvalidRequest', 400)],
  ['a 403 under another name', refusal('SignatureDoesNotMatch', 403)],
  [
    'a server error',
    new S3ServiceException({
      name: 'InternalError',
      $fault: 'server',
      $metadata: { httpStatusCode: 500 },
      message: 'x',
    }),
  ],
  ['a timeout', Object.assign(new Error('timed out'), { name: 'TimeoutError' })],
  ['a plain error', new Error('boom')],
] as const;

const seed = (s3: FakeS3, scope: string, patch: Record<string, unknown> = {}): void => {
  const body = new TextEncoder().encode(serializeState({ ...emptyState('gitlab', scope), ...patch }));
  s3.objects.set(stateKey('gitlab', scope), { body, etag: md5Etag(body) });
};
const adapter: ScopeAdapter = {
  async list() {
    return moved;
  },
  async read() {
    throw new Error('none');
  },
  retryRef: (key) => ({ key, path: key, v: null }),
};
const importCall = (s3: FakeS3) =>
  runScope(
    {
      source: 'gitlab',
      invocation: 'call-1',
      states: new StateStore(s3, 'corpus'),
      corpus: new CorpusStore(s3, 'corpus'),
      adapter,
      assertOwner: async () => {},
      clock: () => NOW,
      remainingMs: () => 900_000,
      shouldStop: () => false,
      lastGoodSync: async () => null,
      log: { info: () => {}, error: () => {} },
    },
    { scope: 'g/p', owner: 'import#run-1' },
  ).catch((error: unknown) => error);
const cleanupCall = (s3: FakeS3) =>
  cleanupByPrefix({
    source: 'gitlab',
    owner: 'import#run-1',
    allowlist: ['g/kept'],
    states: new StateStore(s3, 'corpus'),
    corpus: new CorpusStore(s3, 'corpus'),
    assertOwner: async () => {},
    clock: () => NOW,
    remainingMs: () => 120_000,
    shouldStop: () => false,
    log: { info: () => {}, error: () => {} },
  }).catch((error: unknown) => error);

describe('import: a state write refused before it was applied', () => {
  it.each(DEFINITE)('%s surfaces under its own name; 1 attempt, no later write', async (name, error) => {
    const s3 = new FakeS3();
    seed(s3, 'g/p', { cursor: { branch: 'main', sha: 'a'.repeat(40) } });
    s3.failNextWrite = error;
    const caught = await importCall(s3);
    expect(caught).toBe(error);
    expect(caught).not.toBeInstanceOf(ScopeOwned);
    expect((caught as Error).name).toBe(name);
    expect(s3.puts).toHaveLength(1);
    expect(s3.deletes).toEqual([]);
  });

  it.each(DEFINITE)(
    '%s after an applied attempt (the SDK retried a lost answer): the call ends with no later write',
    async (_name, error) => {
      const s3 = new FakeS3();
      seed(s3, 'g/p', { inFlight: ['a.md'] });
      // The owner mark write lands but its answer is lost; the SDK retry is then refused.
      s3.loseNextWriteResponse = error;
      const caught = await importCall(s3);
      expect(caught).toBe(error);
      expect(s3.puts).toHaveLength(1);
      expect(s3.deletes).toEqual([]);
    },
  );

  it.each(UNKNOWN)('%s stays ScopeOwned (fail safe)', async (_name, error) => {
    const s3 = new FakeS3();
    seed(s3, 'g/p', { cursor: { branch: 'main', sha: 'a'.repeat(40) } });
    s3.failNextWrite = error;
    const caught = await importCall(s3);
    expect(caught).toBeInstanceOf(ScopeOwned);
    expect((caught as ScopeOwned).cause).toBe(error);
    expect(s3.puts).toHaveLength(1);
  });
});

describe('cleanup: the owner mark write of a removed scope', () => {
  it.each(DEFINITE)(
    '%s leaves the cleanup under its own name, not as a deferred scope; nothing is deleted',
    async (name, error) => {
      const s3 = new FakeS3();
      seed(s3, 'g/removed');
      s3.objects.set('gitlab/g/removed/a.md', { body: new Uint8Array([1]), etag: '"x"' });
      s3.failNextWrite = error;
      const caught = await cleanupCall(s3);
      expect(caught).toBe(error);
      expect((caught as Error).name).toBe(name);
      expect(s3.puts).toHaveLength(1);
      expect(s3.deleteBatches).toEqual([]);
      expect(s3.deletes).toEqual([]);
      expect(s3.objects.has('gitlab/g/removed/a.md')).toBe(true);
      expect(s3.objects.has(stateKey('gitlab', 'g/removed'))).toBe(true);
    },
  );

  it.each(UNKNOWN)('%s still defers the scope', async (_name, error) => {
    const s3 = new FakeS3();
    seed(s3, 'g/removed');
    s3.failNextWrite = error;
    expect(await cleanupCall(s3)).toEqual({ status: 'done', deferred: 1 });
    expect(s3.deleteBatches).toEqual([]);
  });

  it('an error in the 2nd removed scope does not undo the 1st: the 1st stays cleaned, the 2nd untouched, the call throws', async () => {
    const s3 = new FakeS3();
    seed(s3, 'g/a-removed');
    seed(s3, 'g/b-removed');
    s3.objects.set('gitlab/g/a-removed/x.md', { body: new Uint8Array([1]), etag: '"x"' });
    s3.objects.set('gitlab/g/b-removed/y.md', { body: new Uint8Array([1]), etag: '"y"' });
    const denied = refusal('AccessDenied', 403);
    // The 1st scope's owner mark write (put 1) lands; the 2nd scope's (put 2) is refused.
    const send = s3.send;
    let puts = 0;
    (s3 as { send: unknown }).send = (command: { constructor: { name: string } }) => {
      if (command.constructor.name === 'PutObjectCommand') {
        puts += 1;
        if (puts === 2) s3.failNextWrite = denied;
      }
      return (send as (c: unknown) => unknown)(command);
    };
    expect(await cleanupCall(s3)).toBe(denied);
    expect([...s3.objects.keys()].filter((k) => k.includes('a-removed'))).toEqual([]);
    expect(s3.objects.has('gitlab/g/b-removed/y.md')).toBe(true);
    expect(s3.objects.has(stateKey('gitlab', 'g/b-removed'))).toBe(true);
  });
});
