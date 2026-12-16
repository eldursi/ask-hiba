// Cleanup by prefix: no allowlist means no cleanup, a removed scope loses its content, the overlap guard and
// the lease rule hold, and the cleanup knows no cursor shape. The ports are the real `StateStore` and `CorpusStore` over the fake S3, so
// every state write and delete carries its real `If-Match` condition.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CorpusStore } from '../aws/corpus-store.js';
import { StateStore } from '../aws/state-store.js';
import {
  CleanupUnsafe, cleanupByPrefix, type CleanupDeps, type CleanupResult, type CleanupStatePort, type CorpusPrefixPort,
} from '../core/cleanup-by-prefix.js';
import { ConfigError } from '../core/config.js';
import { ScopeOwned, StateCorruptError } from '../core/errors.js';
import { openScope, takeLease, type LeaseDeps, type StoredState } from '../core/scope-run.js';
import { LockLost } from '../core/source-record.js';
import { emptyState, parseState, serializeState, stateKey, type Lease } from '../core/state.js';
import { FakeS3, md5Etag, preconditionFailed } from './support/fake-s3.js';
import type { SyncSource } from '../../contracts/runtime-constants.js';

const OWNER = 'import#2026-12-03T03:00:00Z-ab12';
const OTHER_OWNER = 'import#2026-12-03T12:00:00Z-cd34';
const START = new Date('2026-12-03T03:00:00Z');
const REMAINING_MS = 120_000;
const CLEANUP_EXPIRES = '2026-12-03T03:03:00Z'; // start + 120 s + 60 s
const AFTER = (iso: string) => new Date(Date.parse(iso) + 1000);
const bytes = (text: string) => new TextEncoder().encode(text);

function putObject(s3: FakeS3, key: string, text = key): void {
  const body = bytes(text);
  s3.objects.set(key, { body, etag: md5Etag(body) });
}

/** A scope with `n` documents (body and metadata file count as 2 objects each) and its state file. */
function seed(s3: FakeS3, source: SyncSource, scope: string, objects: number, lease: Lease | null = null): void {
  for (let i = 0; i < objects; i += 1) putObject(s3, `${source}/${scope}/d${String(i).padStart(5, '0')}.md`);
  putObject(s3, stateKey(source, scope), serializeState({ ...emptyState(source, scope), lease }));
}

const objectsUnder = (s3: FakeS3, prefix: string) => [...s3.objects.keys()].filter((k) => k.startsWith(prefix));
const stateOf = (s3: FakeS3, source: SyncSource, scope: string) => {
  const found = s3.objects.get(stateKey(source, scope));
  return found ? parseState(source, scope, new TextDecoder().decode(found.body)) : null;
};

/** The state port, counting lists and able to fail its delete like a crash. */
class States implements CleanupStatePort {
  lists = 0;
  crashOnDelete = false;
  readonly writes: { scope: string; lease: Lease | null }[] = [];
  constructor(readonly store: StateStore) {}
  read(source: SyncSource, scope: string): Promise<StoredState> { return this.store.read(source, scope); }
  write(source: SyncSource, scope: string, body: string, etag: string | null): Promise<string> {
    this.writes.push({ scope, lease: (JSON.parse(body) as { lease: Lease | null }).lease });
    return this.store.write(source, scope, body, etag);
  }
  listStateFiles(source: SyncSource) { this.lists += 1; return this.store.listStateFiles(source); }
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
  listPrefix(prefix: string) { this.lists += 1; return this.store.listPrefix(prefix); }
  deleteMany(keys: string[]): Promise<void> {
    if (this.crashOnDelete) throw new Error('crash: the Lambda stopped here');
    return this.store.deleteMany(keys);
  }
}

interface Call {
  readonly deps: CleanupDeps; readonly states: States; readonly corpus: Corpus
  readonly info: string[]; readonly errors: string[]
}

function call(s3: FakeS3, options: {
  allowlist?: readonly string[]; owner?: string; source?: SyncSource; now?: Date
  shouldStop?: () => boolean; assertOwner?: (n: number) => void
} = {}): Call {
  const states = new States(new StateStore(s3, 'corpus'));
  const corpus = new Corpus(new CorpusStore(s3, 'corpus'));
  const info: string[] = [];
  const errors: string[] = [];
  let owned = 0;
  return {
    states, corpus, info, errors,
    deps: {
      source: options.source ?? 'gitlab', owner: options.owner ?? OWNER, allowlist: options.allowlist ?? ['g/kept'],
      states, corpus,
      assertOwner: async () => { owned += 1; options.assertOwner?.(owned); },
      clock: () => options.now ?? START, remainingMs: () => REMAINING_MS, shouldStop: options.shouldStop ?? (() => false),
      log: { info: (l) => info.push(l), error: (l) => errors.push(l) },
    },
  };
}

const run = (c: Call): Promise<CleanupResult> => cleanupByPrefix(c.deps);
/** Stops the call once `n` batch deletes went out (the time check between batches). */
const stopAfter = (s3: FakeS3, n: number) => () => s3.deleteBatches.length >= n;

/** An importer call of the scope run: its own lease helpers, invocation `req-1`. */
const importer = (s3: FakeS3, now: Date): LeaseDeps => ({
  source: 'gitlab', invocation: 'req-1', states: new StateStore(s3, 'corpus'), assertOwner: async () => {},
  clock: () => now, remainingMs: () => REMAINING_MS, log: { info: () => {}, error: () => {} },
});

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
    // The lease came first: 1 conditional state write naming `cleanup:<import owner>`, then the deletes.
    expect(c.states.writes).toEqual([{ scope: 'g/removed', lease: { invocation: `cleanup:${OWNER}`, expiresAt: CLEANUP_EXPIRES } }]);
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

  it('the source lock is checked before the lease and before every batch delete', async () => {
    const s3 = new FakeS3();
    seed(s3, 'gitlab', 'g/removed', 3);
    const c = call(s3, { assertOwner: (n) => { if (n === 2) throw new LockLost('lost'); } });
    await expect(run(c)).rejects.toBeInstanceOf(LockLost);
    expect(s3.deleteBatches).toEqual([]);
    expect(objectsUnder(s3, 'gitlab/g/removed/')).toHaveLength(3);
  });
});

describe('cleanup by prefix: leases', () => {
  it('an allowlist removal while an import call is live is deferred, then cleaned after the lease ends; the late importer fails with ScopeOwned', async () => {
    const s3 = new FakeS3();
    const importerLease: Lease = { invocation: 'req-1', expiresAt: '2026-12-03T03:10:00Z' };
    seed(s3, 'gitlab', 'g/removed', 1500, importerLease);

    const first = call(s3);
    expect(await run(first)).toEqual({ status: 'done', deferred: 1 });
    expect(s3.deleteBatches).toEqual([]);
    expect(first.states.writes).toEqual([]);
    expect(objectsUnder(s3, 'gitlab/g/removed/')).toHaveLength(1500);

    // After the importer's lease ended: the importer read its file, then cleanup takes the lease.
    const later = AFTER(importerLease.expiresAt);
    const late = await openScope(importer(s3, later), 'g/removed');
    expect(await run(call(s3, { now: later, shouldStop: stopAfter(s3, 1) }))).toEqual({ status: 'more', deferred: 0 });
    expect(stateOf(s3, 'gitlab', 'g/removed')!.lease!.invocation).toBe(`cleanup:${OWNER}`);
    const leased = s3.objects.get(stateKey('gitlab', 'g/removed'))!.etag;

    // The late importer call: its write with the old ETag is refused, and a fresh open meets the live lease.
    await expect(takeLease(importer(s3, later), late)).rejects.toBeInstanceOf(ScopeOwned);
    await expect(openScope(importer(s3, later), 'g/removed')).rejects.toBeInstanceOf(ScopeOwned);
    expect(s3.objects.get(stateKey('gitlab', 'g/removed'))!.etag).toBe(leased);

    expect(await run(call(s3, { now: later }))).toEqual({ status: 'done', deferred: 0 });
    expect(objectsUnder(s3, 'gitlab/g/removed/')).toEqual([]);
    expect(s3.objects.has(stateKey('gitlab', 'g/removed'))).toBe(false);
  });

  it('cleanup takes the lease, then a late importer state write with the old ETag is refused (also after the file is gone)', async () => {
    const s3 = new FakeS3();
    seed(s3, 'gitlab', 'g/removed', 1500);
    const late = await openScope(importer(s3, START), 'g/removed');
    expect(await run(call(s3, { shouldStop: stopAfter(s3, 1) }))).toEqual({ status: 'more', deferred: 0 });
    await expect(takeLease(importer(s3, START), late)).rejects.toBeInstanceOf(ScopeOwned);
    expect(stateOf(s3, 'gitlab', 'g/removed')!.lease!.invocation).toBe(`cleanup:${OWNER}`);

    expect(await run(call(s3))).toEqual({ status: 'done', deferred: 0 });
    await expect(takeLease(importer(s3, START), late)).rejects.toBeInstanceOf(ScopeOwned);
    expect(s3.objects.size).toBe(0);
  });

  it('a removal that needs more than 1 call: the same import owner resumes at once; another owner is deferred meanwhile', async () => {
    const s3 = new FakeS3();
    seed(s3, 'gitlab', 'g/removed', 2500);

    expect(await run(call(s3, { shouldStop: stopAfter(s3, 1) }))).toEqual({ status: 'more', deferred: 0 });
    expect(s3.deleteBatches.map((b) => b.length)).toEqual([1000]);
    expect(stateOf(s3, 'gitlab', 'g/removed')!.lease).toEqual({ invocation: `cleanup:${OWNER}`, expiresAt: CLEANUP_EXPIRES });

    // Another import owner during the pause: the live lease is not its own.
    expect(await run(call(s3, { owner: OTHER_OWNER }))).toEqual({ status: 'done', deferred: 1 });
    expect(s3.deleteBatches).toHaveLength(1);

    // The very next call of the same owner, a little later: resumes, renews the lease, finishes.
    const next = call(s3, { now: new Date('2026-12-03T03:01:00Z') });
    expect(await run(next)).toEqual({ status: 'done', deferred: 0 });
    expect(next.states.writes).toEqual([{ scope: 'g/removed', lease: { invocation: `cleanup:${OWNER}`, expiresAt: '2026-12-03T03:04:00Z' } }]);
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
    expect(stateOf(s3, 'gitlab', 'g/busy')!.lease!.invocation).toBe('req-9');
    expect(objectsUnder(s3, 'gitlab/g/gone/')).toEqual([]);
    expect(s3.objects.has(stateKey('gitlab', 'g/gone'))).toBe(false);
    expect(c.info.join('\n')).toContain('g/busy');
  });

  it('a refused lease write defers the scope and deletes nothing', async () => {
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

  it('the state file is deleted last: a crash after the objects go leaves it with the cleanup lease, and the next call finishes', async () => {
    const s3 = new FakeS3();
    seed(s3, 'gitlab', 'g/removed', 3);
    const crashed = call(s3);
    crashed.states.crashOnDelete = true;
    await expect(run(crashed)).rejects.toThrow('crash');
    expect(objectsUnder(s3, 'gitlab/g/removed/')).toEqual([]);
    expect(stateOf(s3, 'gitlab', 'g/removed')!.lease!.invocation).toBe(`cleanup:${OWNER}`);

    // The next import, after the crashed call's lease expired.
    expect(await run(call(s3, { owner: OTHER_OWNER, now: AFTER(CLEANUP_EXPIRES) }))).toEqual({ status: 'done', deferred: 0 });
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

  it('the 2 sources never see each other\'s prefixes', async () => {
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
    expect([...s3.objects.keys()].filter((k) => k.startsWith('ingestion-state/'))).toEqual([stateKey('confluence', 'ENG')]);
  });

  it('the cleanup knows no cursor shape and names no source module', () => {
    for (const file of ['core/cleanup-by-prefix.ts', 'handlers/cleanup-removed-content.ts']) {
      const text = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
      expect(text, file).not.toMatch(/cursorFields/);
      expect(text, file).not.toMatch(/from '[^']*(gitlab|confluence)-[^']*'/);
      expect(text, file).not.toMatch(/engine-state|checkpoint/);
    }
  });
});
