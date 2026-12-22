// Cleanup by prefix: no allowlist means no cleanup, a removed scope loses its content, the overlap guard and
// the owner mark rule hold, and the cleanup knows no cursor shape. The ports are the real `StateStore` and `CorpusStore` over the fake S3, so
// every state write and delete carries its real `If-Match` condition.
import { describe, expect, it } from 'vitest';
import { CorpusStore } from '../aws/corpus-store.js';
import { StateStore } from '../aws/state-store.js';
import {
  CleanupUnsafe,
  cleanupByPrefix,
  type CleanupDeps,
  type CleanupResult,
  type CleanupStatePort,
  type CorpusPrefixPort,
} from './cleanup-by-prefix.js';
import { ConfigError } from './env.js';
import { ScopeOwned, StateCorruptError } from './errors.js';
import type { ListOutcome, ScopeAdapter } from './scope-adapter.js';
import { runScope } from './scope-run.js';
import { type ScopeRunResult, type StoredState } from './scope-file.js';
import { LockLost } from './source-record.js';
import { emptyState, parseState, serializeState, stateKey, type OwnerMark } from './state.js';
import { FakeS3, md5Etag, preconditionFailed } from '../tests/support/fake-s3.js';
import type { SyncSource } from '../../contracts/runtime-constants.js';

const OWNER = 'import#2026-12-03T03:00:00Z-ab12';
const OTHER_OWNER = 'import#2026-12-03T12:00:00Z-cd34';
const START = new Date('2026-12-03T03:00:00Z');
const REMAINING_MS = 120_000;
const CLEANUP_EXPIRES = '2026-12-03T03:03:00Z'; // start + 120 s + 60 s
const AFTER = (iso: string) => new Date(Date.parse(iso) + 1000);
const bytes = (text: string) => new TextEncoder().encode(text);

const putObject = (s3: FakeS3, key: string, text = key): void => {
  const body = bytes(text);
  s3.objects.set(key, { body, etag: md5Etag(body) });
};

/** A scope with `n` documents (body and metadata file count as 2 objects each) and its state file. */
const seed = (
  s3: FakeS3,
  source: SyncSource,
  scope: string,
  objects: number,
  ownerMark: OwnerMark | null = null,
): void => {
  for (let i = 0; i < objects; i += 1) putObject(s3, `${source}/${scope}/d${String(i).padStart(5, '0')}.md`);
  putObject(s3, stateKey(source, scope), serializeState({ ...emptyState(source, scope), ownerMark }));
};

const objectsUnder = (s3: FakeS3, prefix: string) => [...s3.objects.keys()].filter((k) => k.startsWith(prefix));
const stateOf = (s3: FakeS3, source: SyncSource, scope: string) => {
  const found = s3.objects.get(stateKey(source, scope));
  return found ? parseState(source, scope, new TextDecoder().decode(found.body)) : null;
};

/** The state port, counting lists and able to fail its delete like a crash. */
class States implements CleanupStatePort {
  lists = 0;
  crashOnDelete = false;
  readonly writes: { scope: string; ownerMark: OwnerMark | null }[] = [];
  constructor(readonly store: StateStore) {}
  read(source: SyncSource, scope: string): Promise<StoredState> {
    return this.store.read(source, scope);
  }
  write(source: SyncSource, scope: string, body: string, etag: string | null): Promise<string> {
    this.writes.push({ scope, ownerMark: (JSON.parse(body) as { ownerMark: OwnerMark | null }).ownerMark });
    return this.store.write(source, scope, body, etag);
  }
  listStateFiles(source: SyncSource) {
    this.lists += 1;
    return this.store.listStateFiles(source);
  }
  deleteIfMatch(source: SyncSource, scope: string, etag: string): Promise<boolean> {
    if (this.crashOnDelete) throw new Error('crash: the Lambda stopped here');
    return this.store.deleteIfMatch(source, scope, etag);
  }
}

/** The corpus port, counting lists and able to crash before its first batch delete. */
class Corpus implements CorpusPrefixPort {
  lists = 0;
  crashOnDelete = false;
  constructor(readonly store: CorpusStore) {}
  listPrefix(prefix: string) {
    this.lists += 1;
    return this.store.listPrefix(prefix);
  }
  deleteMany(keys: string[]): Promise<void> {
    if (this.crashOnDelete) throw new Error('crash: the Lambda stopped here');
    return this.store.deleteMany(keys);
  }
}

interface Call {
  readonly deps: CleanupDeps;
  readonly states: States;
  readonly corpus: Corpus;
  readonly info: string[];
  readonly errors: string[];
}

const call = (
  s3: FakeS3,
  options: {
    allowlist?: readonly string[];
    owner?: string;
    source?: SyncSource;
    now?: Date;
    shouldStop?: () => boolean;
    assertOwner?: (n: number) => void;
  } = {},
): Call => {
  const states = new States(new StateStore(s3, 'corpus'));
  const corpus = new Corpus(new CorpusStore(s3, 'corpus'));
  const info: string[] = [];
  const errors: string[] = [];
  let owned = 0;
  return {
    states,
    corpus,
    info,
    errors,
    deps: {
      source: options.source ?? 'gitlab',
      owner: options.owner ?? OWNER,
      allowlist: options.allowlist ?? ['g/kept'],
      states,
      corpus,
      assertOwner: async () => {
        owned += 1;
        options.assertOwner?.(owned);
      },
      clock: () => options.now ?? START,
      remainingMs: () => REMAINING_MS,
      shouldStop: options.shouldStop ?? (() => false),
      log: { info: (l) => info.push(l), error: (l) => errors.push(l) },
    },
  };
};

const run = (c: Call): Promise<CleanupResult> => cleanupByPrefix(c.deps);
/** Stops the call once `n` batch deletes went out (the time check between batches). */
const stopAfter = (s3: FakeS3, n: number) => () => s3.deleteBatches.length >= n;

/**
 * An importer call of the scope run (invocation `req-1`) on the scope `g/removed`. It reads the state file, then waits in its
 * listing until `proceed()`; its next state write then carries the ETag it read. `result` settles after `proceed()`.
 */
const lateImporter = (
  s3: FakeS3,
  now: Date,
): { reading: Promise<void>; proceed: () => void; result: Promise<ScopeRunResult | unknown> } => {
  let entered!: () => void;
  const reading = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let proceed!: () => void;
  const gate = new Promise<void>((resolve) => {
    proceed = resolve;
  });
  const adapter: ScopeAdapter = {
    async list(): Promise<ListOutcome> {
      entered();
      await gate;
      return { done: { kind: 'delta', target: { branch: 'main', sha: 'b'.repeat(40) }, refs: [], removals: [] } };
    },
    async read() {
      throw new Error('the importer reads no document here');
    },
    retryRef: (key) => ({ key, path: key, v: null }),
  };
  const result = runScope(
    {
      source: 'gitlab',
      invocation: 'req-1',
      states: new StateStore(s3, 'corpus'),
      corpus: new CorpusStore(s3, 'corpus'),
      adapter,
      assertOwner: async () => {},
      clock: () => now,
      remainingMs: () => REMAINING_MS,
      shouldStop: () => false,
      lastGoodSync: async () => null,
      log: { info: () => {}, error: () => {} },
    },
    { scope: 'g/removed', owner: 'import#late' },
  ).catch((error: unknown) => error);
  return { reading, proceed, result };
};

describe('cleanup by prefix: removed scopes', () => {
  it('a removed scope loses its objects and then its state file; a configured scope is never touched', async () => {
    const s3 = new FakeS3();
    seed(s3, 'gitlab', 'g/removed', 3);
    seed(s3, 'gitlab', 'g/kept', 2);
    const kept = new Map(objectsUnder(s3, 'gitlab/g/kept/').map((k) => [k, s3.objects.get(k)!.etag]));
    const keptState = s3.objects.get(stateKey('gitlab', 'g/kept'))!.etag;
    const c = call(s3);

    expect(await run(c)).toEqual({ status: 'done', deferred: 0 });

    expect(objectsUnder(s3, 'gitlab/g/removed/')).toEqual([]);
    expect(s3.objects.has(stateKey('gitlab', 'g/removed'))).toBe(false);
    // The owner mark came first: 1 conditional state write naming `cleanup:<import owner>`, then the deletes.
    expect(c.states.writes).toEqual([
      { scope: 'g/removed', ownerMark: { invocation: `cleanup:${OWNER}`, expiresAt: CLEANUP_EXPIRES } },
    ]);
    expect(s3.deletes).toEqual([{ Key: stateKey('gitlab', 'g/removed'), IfMatch: expect.any(String) }]);
    // The configured scope: not read, not written, not deleted.
    expect(new Map(objectsUnder(s3, 'gitlab/g/kept/').map((k) => [k, s3.objects.get(k)!.etag]))).toEqual(kept);
    expect(s3.objects.get(stateKey('gitlab', 'g/kept'))!.etag).toBe(keptState);
    expect(s3.gets.map((g) => g.Key)).not.toContain(stateKey('gitlab', 'g/kept'));
    expect(s3.deleteBatches.flat().some((k) => k.startsWith('gitlab/g/kept/'))).toBe(false);
  });

  it('a removed scope with no objects left loses only its state file', async () => {
    const s3 = new FakeS3();
    seed(s3, 'gitlab', 'g/empty', 0);
    expect(await run(call(s3))).toEqual({ status: 'done', deferred: 0 });
    expect(s3.objects.size).toBe(0);
    expect(s3.deleteBatches).toEqual([]);
  });

  it('the source lock is checked before the owner mark and before every batch delete', async () => {
    const s3 = new FakeS3();
    seed(s3, 'gitlab', 'g/removed', 3);
    const c = call(s3, {
      assertOwner: (n) => {
        if (n === 2) throw new LockLost('lost');
      },
    });
    await expect(run(c)).rejects.toBeInstanceOf(LockLost);
    expect(s3.deleteBatches).toEqual([]);
    expect(objectsUnder(s3, 'gitlab/g/removed/')).toHaveLength(3);
  });
});

describe('cleanup by prefix: owner marks', () => {
  it('an allowlist removal while an import call is live is deferred, then cleaned after the owner mark ends; the late importer fails with ScopeOwned', async () => {
    const s3 = new FakeS3();
    const importerOwnerMark: OwnerMark = { invocation: 'req-1', expiresAt: '2026-12-03T03:10:00Z' };
    seed(s3, 'gitlab', 'g/removed', 1500, importerOwnerMark);

    const first = call(s3);
    expect(await run(first)).toEqual({ status: 'done', deferred: 1 });
    expect(s3.deleteBatches).toEqual([]);
    expect(first.states.writes).toEqual([]);
    expect(objectsUnder(s3, 'gitlab/g/removed/')).toHaveLength(1500);

    // After the importer's owner mark ended: the importer read its file, then cleanup takes the owner mark.
    const later = AFTER(importerOwnerMark.expiresAt);
    const late = lateImporter(s3, later);
    await late.reading;
    expect(await run(call(s3, { now: later, shouldStop: stopAfter(s3, 1) }))).toEqual({ status: 'more', deferred: 0 });
    expect(stateOf(s3, 'gitlab', 'g/removed')!.ownerMark!.invocation).toBe(`cleanup:${OWNER}`);
    const holdsOwnerMark = s3.objects.get(stateKey('gitlab', 'g/removed'))!.etag;

    // The late importer call: its write with the old ETag is refused, and a fresh call meets the live owner mark.
    late.proceed();
    expect(await late.result).toBeInstanceOf(ScopeOwned);
    const fresh = lateImporter(s3, later);
    fresh.proceed();
    expect(await fresh.result).toBeInstanceOf(ScopeOwned);
    expect(s3.objects.get(stateKey('gitlab', 'g/removed'))!.etag).toBe(holdsOwnerMark);

    expect(await run(call(s3, { now: later }))).toEqual({ status: 'done', deferred: 0 });
    expect(objectsUnder(s3, 'gitlab/g/removed/')).toEqual([]);
    expect(s3.objects.has(stateKey('gitlab', 'g/removed'))).toBe(false);
  });

  it('cleanup takes the owner mark, then a late importer state write with the old ETag is refused (also after the file is gone)', async () => {
    const s3 = new FakeS3();
    seed(s3, 'gitlab', 'g/removed', 1500);
    const late = lateImporter(s3, START);
    const lateAfterDelete = lateImporter(s3, START);
    await Promise.all([late.reading, lateAfterDelete.reading]);
    expect(await run(call(s3, { shouldStop: stopAfter(s3, 1) }))).toEqual({ status: 'more', deferred: 0 });
    late.proceed();
    expect(await late.result).toBeInstanceOf(ScopeOwned);
    expect(stateOf(s3, 'gitlab', 'g/removed')!.ownerMark!.invocation).toBe(`cleanup:${OWNER}`);

    expect(await run(call(s3))).toEqual({ status: 'done', deferred: 0 });
    lateAfterDelete.proceed();
    expect(await lateAfterDelete.result).toBeInstanceOf(ScopeOwned);
    expect(s3.objects.size).toBe(0);
  });

  it('a removal that needs more than 1 call: the same import owner resumes at once; another owner is deferred meanwhile', async () => {
    const s3 = new FakeS3();
    seed(s3, 'gitlab', 'g/removed', 2500);

    expect(await run(call(s3, { shouldStop: stopAfter(s3, 1) }))).toEqual({ status: 'more', deferred: 0 });
    expect(s3.deleteBatches.map((b) => b.length)).toEqual([1000]);
    expect(stateOf(s3, 'gitlab', 'g/removed')!.ownerMark).toEqual({
      invocation: `cleanup:${OWNER}`,
      expiresAt: CLEANUP_EXPIRES,
    });

    // Another import owner during the pause: the live owner mark is not its own.
    expect(await run(call(s3, { owner: OTHER_OWNER }))).toEqual({ status: 'done', deferred: 1 });
    expect(s3.deleteBatches).toHaveLength(1);

    // The very next call of the same owner, a little later: resumes, renews the owner mark, finishes.
    const next = call(s3, { now: new Date('2026-12-03T03:01:00Z') });
    expect(await run(next)).toEqual({ status: 'done', deferred: 0 });
    expect(next.states.writes).toEqual([
      { scope: 'g/removed', ownerMark: { invocation: `cleanup:${OWNER}`, expiresAt: '2026-12-03T03:04:00Z' } },
    ]);
    expect(s3.deleteBatches.map((b) => b.length)).toEqual([1000, 1000, 500]);
    expect(s3.objects.size).toBe(0);
  });

  it('a deferred scope gives done (not more) and is not touched; the other removed scopes are still cleaned', async () => {
    const s3 = new FakeS3();
    seed(s3, 'gitlab', 'g/busy', 2, { invocation: 'req-9', expiresAt: '2026-12-03T03:10:00Z' });
    seed(s3, 'gitlab', 'g/gone', 2);
    const c = call(s3);
    expect(await run(c)).toEqual({ status: 'done', deferred: 1 });
    expect(objectsUnder(s3, 'gitlab/g/busy/')).toHaveLength(2);
    expect(stateOf(s3, 'gitlab', 'g/busy')!.ownerMark!.invocation).toBe('req-9');
    expect(objectsUnder(s3, 'gitlab/g/gone/')).toEqual([]);
    expect(s3.objects.has(stateKey('gitlab', 'g/gone'))).toBe(false);
    expect(c.info.join('\n')).toContain('g/busy');
  });

  it('a refused owner mark write defers the scope and deletes nothing', async () => {
    const s3 = new FakeS3();
    seed(s3, 'gitlab', 'g/removed', 2);
    s3.failNextWrite = preconditionFailed();
    expect(await run(call(s3))).toEqual({ status: 'done', deferred: 1 });
    expect(objectsUnder(s3, 'gitlab/g/removed/')).toHaveLength(2);
  });

  it('a 412 on the state file delete defers the scope; the file stays for the next call', async () => {
    const s3 = new FakeS3();
    seed(s3, 'gitlab', 'g/removed', 2);
    s3.failNextDelete = preconditionFailed();
    expect(await run(call(s3))).toEqual({ status: 'done', deferred: 1 });
    expect(objectsUnder(s3, 'gitlab/g/removed/')).toEqual([]);
    expect(s3.objects.has(stateKey('gitlab', 'g/removed'))).toBe(true);
  });

  it('the state file is deleted last: a crash after the objects go leaves it with the cleanup owner mark, and the next call finishes', async () => {
    const s3 = new FakeS3();
    seed(s3, 'gitlab', 'g/removed', 3);
    const crashed = call(s3);
    crashed.states.crashOnDelete = true;
    await expect(run(crashed)).rejects.toThrow('crash');
    expect(objectsUnder(s3, 'gitlab/g/removed/')).toEqual([]);
    expect(stateOf(s3, 'gitlab', 'g/removed')!.ownerMark!.invocation).toBe(`cleanup:${OWNER}`);

    // The next import, after the crashed call's owner mark expired.
    expect(await run(call(s3, { owner: OTHER_OWNER, now: AFTER(CLEANUP_EXPIRES) }))).toEqual({
      status: 'done',
      deferred: 0,
    });
    expect(s3.objects.size).toBe(0);
  });

  it('a crash before the first object delete leaves the state file, so the scope stays visible', async () => {
    const s3 = new FakeS3();
    seed(s3, 'gitlab', 'g/removed', 3);
    const crashed = call(s3);
    crashed.corpus.crashOnDelete = true;
    await expect(run(crashed)).rejects.toThrow('crash');
    expect(s3.objects.has(stateKey('gitlab', 'g/removed'))).toBe(true);
    expect(await run(call(s3))).toEqual({ status: 'done', deferred: 0 });
    expect(s3.objects.size).toBe(0);
  });
});

describe('cleanup by prefix: guards', () => {
  it.each([
    ['a removed scope inside a configured one', ['g'], 'g/x'],
    ['a configured scope inside a removed one', ['g/a/b'], 'g/a'],
  ])('%s: CleanupUnsafe, nothing deleted', async (_name, allowlist, removed) => {
    const s3 = new FakeS3();
    seed(s3, 'gitlab', removed, 2);
    seed(s3, 'gitlab', 'g/other', 2);
    const c = call(s3, { allowlist });
    await expect(run(c)).rejects.toBeInstanceOf(CleanupUnsafe);
    expect(s3.deleteBatches).toEqual([]);
    expect(s3.deletes).toEqual([]);
    expect(c.states.writes).toEqual([]);
  });

  it('a shared name start is not an overlap: g/ab is removed while g/a stays', async () => {
    const s3 = new FakeS3();
    seed(s3, 'gitlab', 'g/a', 2);
    seed(s3, 'gitlab', 'g/ab', 2);
    expect(await run(call(s3, { allowlist: ['g/a'] }))).toEqual({ status: 'done', deferred: 0 });
    expect(objectsUnder(s3, 'gitlab/g/ab/')).toEqual([]);
    expect(objectsUnder(s3, 'gitlab/g/a/')).toHaveLength(2);
  });

  it('an empty allowlist stops before any list', async () => {
    const s3 = new FakeS3();
    seed(s3, 'gitlab', 'g/removed', 2);
    const c = call(s3, { allowlist: [] });
    await expect(run(c)).rejects.toBeInstanceOf(ConfigError);
    expect(c.states.lists).toBe(0);
    expect(c.corpus.lists).toBe(0);
    expect(s3.objects.size).toBe(3);
  });

  it('a state file name that does not decode is ignored and logged, never deleted', async () => {
    const s3 = new FakeS3();
    putObject(s3, 'ingestion-state/gitlab/bad%ZZ.json');
    putObject(s3, 'ingestion-state/gitlab/notes.txt');
    seed(s3, 'gitlab', 'g/removed', 2);
    const c = call(s3);
    expect(await run(c)).toEqual({ status: 'done', deferred: 0 });
    expect(s3.objects.has('ingestion-state/gitlab/bad%ZZ.json')).toBe(true);
    expect(s3.objects.has('ingestion-state/gitlab/notes.txt')).toBe(true);
    expect(c.errors.join('\n')).toContain('ingestion-state/gitlab/bad%ZZ.json');
    expect(c.errors.join('\n')).toContain('ingestion-state/gitlab/notes.txt');
    expect(objectsUnder(s3, 'gitlab/g/removed/')).toEqual([]);
  });

  it('a corrupt state file of a removed scope stops the call (StateCorruptError) and deletes nothing', async () => {
    const s3 = new FakeS3();
    seed(s3, 'gitlab', 'g/removed', 2);
    putObject(s3, stateKey('gitlab', 'g/removed'), '{"source":"gitlab"}');
    await expect(run(call(s3))).rejects.toBeInstanceOf(StateCorruptError);
    expect(s3.deleteBatches).toEqual([]);
    expect(s3.objects.size).toBe(3);
  });

  it("the 2 sources never see each other's prefixes", async () => {
    const s3 = new FakeS3();
    seed(s3, 'gitlab', 'ENG', 2);
    seed(s3, 'confluence', 'ENG', 2);
    seed(s3, 'confluence', 'OPS', 2);
    expect(await run(call(s3, { source: 'gitlab', allowlist: ['g/kept'] }))).toEqual({ status: 'done', deferred: 0 });
    expect(objectsUnder(s3, 'gitlab/')).toEqual([]);
    expect(objectsUnder(s3, 'confluence/')).toHaveLength(4);
    expect(objectsUnder(s3, 'ingestion-state/confluence/')).toHaveLength(2);

    expect(await run(call(s3, { source: 'confluence', allowlist: ['ENG'] }))).toEqual({ status: 'done', deferred: 0 });
    expect(objectsUnder(s3, 'confluence/ENG/')).toHaveLength(2);
    expect(objectsUnder(s3, 'confluence/OPS/')).toEqual([]);
    expect([...s3.objects.keys()].filter((k) => k.startsWith('ingestion-state/'))).toEqual([
      stateKey('confluence', 'ENG'),
    ]);
  });
});
