// A state write that is refused, or whose answer is lost, ends the call with no later state or corpus write.
// These cases fix the safe outcomes of a state write over the real `StateStore` and the fake S3: an ETag refusal
// (412, 409, 404 with `If-Match`) and a lost answer (5xx, timeout, dropped connection) both end as `ScopeOwned`,
// in the import (`runScope`) and in the cleanup (`cleanupByPrefix`, which defers the scope).
import { S3ServiceException } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { CorpusStore } from '../aws/corpus-store.js';
import { StateStore } from '../aws/state-store.js';
import { cleanupByPrefix } from './cleanup-by-prefix.js';
import { ScopeOwned } from './errors.js';
import type { ListOutcome, ScopeAdapter } from './scope-adapter.js';
import { runScope } from './scope-run.js';
import { emptyState, serializeState, stateKey, type GitlabCursor } from './state.js';
import { FakeS3, md5Etag } from '../tests/support/fake-s3.js';

const SCOPE = 'g/p';
const KEY = stateKey('gitlab', SCOPE);
const NOW = new Date('2026-12-03T03:00:00Z');
const TARGET: GitlabCursor = { branch: 'main', sha: 'b'.repeat(40) };
const NOTHING_TO_FETCH: ListOutcome = { done: { kind: 'delta', target: TARGET, refs: [], removals: [] } };

const seedState = (s3: FakeS3, scope: string, patch: Record<string, unknown> = {}): void => {
  const body = new TextEncoder().encode(serializeState({ ...emptyState('gitlab', scope), ...patch }));
  s3.objects.set(stateKey('gitlab', scope), { body, etag: md5Etag(body) });
};

const adapter = (list: () => ListOutcome): ScopeAdapter => ({
  async list() {
    return list();
  },
  async read() {
    throw new Error('no document is read here');
  },
  retryRef: (key) => ({ key, path: key, v: null }),
});

const importCall = (s3: FakeS3, list: () => ListOutcome) =>
  runScope(
    {
      source: 'gitlab',
      invocation: 'call-1',
      states: new StateStore(s3, 'corpus'),
      corpus: new CorpusStore(s3, 'corpus'),
      adapter: adapter(list),
      assertOwner: async () => {},
      clock: () => NOW,
      remainingMs: () => 900_000,
      shouldStop: () => false,
      lastGoodSync: async () => null,
      log: { info: () => {}, error: () => {} },
    },
    { scope: SCOPE, owner: 'import#run-1' },
  ).catch((error: unknown) => error);

const cleanupCall = (s3: FakeS3, removed: string) =>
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
  }).then((result) => ({ result, removed }));

const serverError = (name: string, status: number) =>
  new S3ServiceException({
    name,
    $fault: 'server',
    $metadata: { httpStatusCode: status },
    message: 'the answer is lost',
  });
const timeout = Object.assign(new Error('the request timed out'), { name: 'TimeoutError', code: 'ETIMEDOUT' });
const reset = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });

describe('import: a state write whose file is gone (404 NoSuchKey with If-Match) ends as ScopeOwned', () => {
  it('writes nothing after the refused attempt', async () => {
    const s3 = new FakeS3();
    seedState(s3, SCOPE, { cursor: { branch: 'main', sha: 'a'.repeat(40) } });
    // The state file is deleted between the read and the write (the cleanup removed the scope).
    const error = await importCall(s3, () => {
      s3.objects.delete(KEY);
      return NOTHING_TO_FETCH;
    });
    expect(error).toBeInstanceOf(ScopeOwned);
    expect((error as ScopeOwned).cause).toMatchObject({ name: 'StateConflict' });
    expect(s3.puts).toHaveLength(1);
    expect(s3.objects.has(KEY)).toBe(false);
    expect(s3.deletes).toEqual([]);
  });
});

describe.each([
  ['a 500 InternalError', serverError('InternalError', 500)],
  ['a 503 SlowDown', serverError('SlowDown', 503)],
  ['a request timeout', timeout],
  ['a dropped connection', reset],
])('import: a state write whose answer is lost (%s) ends as ScopeOwned', (_name, lost) => {
  it('writes nothing after it, because the write may have been applied', async () => {
    const s3 = new FakeS3();
    seedState(s3, SCOPE, { cursor: { branch: 'main', sha: 'a'.repeat(40) } });
    s3.loseNextWriteResponse = lost as Error;
    const error = await importCall(s3, () => NOTHING_TO_FETCH);
    expect(error).toBeInstanceOf(ScopeOwned);
    expect((error as ScopeOwned).cause).toBe(lost);
    expect(s3.puts).toHaveLength(1);
    expect(s3.deletes).toEqual([]);
  });
});

describe('cleanup: the owner mark write of a removed scope', () => {
  it('a refused write because the state file is gone defers the scope; nothing is deleted', async () => {
    const s3 = new FakeS3();
    seedState(s3, 'g/removed');
    s3.objects.set('gitlab/g/removed/a.md', { body: new Uint8Array([1]), etag: '"x"' });
    const states = new StateStore(s3, 'corpus');
    const original = states.read.bind(states);
    // The file is read, then deleted before the owner mark write.
    states.read = async (source, scope) => {
      const stored = await original(source, scope);
      s3.objects.delete(stateKey('gitlab', 'g/removed'));
      return stored;
    };
    const { result } = await cleanupByPrefix({
      source: 'gitlab',
      owner: 'import#run-1',
      allowlist: ['g/kept'],
      states,
      corpus: new CorpusStore(s3, 'corpus'),
      assertOwner: async () => {},
      clock: () => NOW,
      remainingMs: () => 120_000,
      shouldStop: () => false,
      log: { info: () => {}, error: () => {} },
    }).then((r) => ({ result: r }));
    expect(result).toEqual({ status: 'done', deferred: 1 });
    expect(s3.puts).toHaveLength(1);
    expect(s3.deleteBatches).toEqual([]);
    expect(s3.objects.has('gitlab/g/removed/a.md')).toBe(true);
  });

  it.each([
    ['a 500 InternalError', serverError('InternalError', 500)],
    ['a request timeout', timeout],
    ['a dropped connection', reset],
  ])('a lost answer (%s) defers the scope; no later state write and no delete', async (_name, lost) => {
    const s3 = new FakeS3();
    seedState(s3, 'g/removed');
    s3.objects.set('gitlab/g/removed/a.md', { body: new Uint8Array([1]), etag: '"x"' });
    s3.loseNextWriteResponse = lost as Error;
    const { result } = await cleanupCall(s3, 'g/removed');
    expect(result).toEqual({ status: 'done', deferred: 1 });
    expect(s3.puts).toHaveLength(1);
    expect(s3.deleteBatches).toEqual([]);
    expect(s3.deletes).toEqual([]);
    expect(s3.objects.has('gitlab/g/removed/a.md')).toBe(true);
  });
});
