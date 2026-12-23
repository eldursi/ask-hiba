// Scope run B, batches, write order and recovery.
// Covers: the gate, conditional writes, write order, recovery by refetch, bounded and resumable calls, a long
// Retry-After, no document text in logs (scope run level), and a third source. The ports are the real `StateStore` and `CorpusStore` over the fake S3, so every write
// carries its real `If-Match` or `If-None-Match` condition, and every refusal is the SDK's own error.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { describe, expect, it, onTestFinished } from 'vitest';
import { CorpusStore } from '../aws/corpus-store.js';
import { StateStore } from '../aws/state-store.js';
import { contentSha } from './formats.js';
import { serializeMetadata } from './metadata.js';
import {
  BATCH_SIZE,
  HELD_BACK_LOG_TERM,
  SCOPE_DONE_LOG_TERM,
  SOURCE_PREFIXES,
  type SyncSource,
} from '../../contracts/runtime-constants.js';
import { WaitRequired } from './retry.js';
import type { ListOutcome, ReadResult, Ref, ScopeAdapter } from './scope-adapter.js';
import { runScope, type CorpusPort, type RunScopeDeps } from './scope-run.js';
import { RECOVERED_LOG_TERM, type ScopeRunResult } from './scope-file.js';
import { LockLost } from './source-record.js';
import {
  emptyState,
  parseState,
  serializeState,
  stateKey,
  type Cursor,
  type DocRecord,
  type ListingStage,
  type ScopeState,
} from './state.js';
import { FakeS3, md5Etag } from '../tests/support/fake-s3.js';

const SCOPE = 'g/p';
const RUN_A = 'import#2026-12-03T03:00:00Z-aaaa';
const START = new Date('2026-12-03T03:00:00Z');
const LATER = new Date('2026-12-03T04:00:00Z'); // past every owner mark of a call that started at START
const CURSOR: Cursor = { branch: 'main', sha: 'a'.repeat(40) };
const TARGET: Cursor = { branch: 'main', sha: 'b'.repeat(40) };
const SENTINEL = 'SENTINEL-7f3a-document-text';

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const meta = (title: string, deprecated = false): string => serializeMetadata({ title, deprecated });
const ref = (key: string, v: string | null = null): Ref => ({ key, path: key, v });
const ok = (text: string, metadata: string, v: string): ReadResult => ({
  kind: 'read',
  doc: { body: text, metadata },
  v,
});
const unread = (v: string): ReadResult => ({ kind: 'unread', v, reason: 'HTTP 503 after retries' });
const delta = (refs: Ref[], removals: string[] = [], target: Cursor = TARGET): ListOutcome => ({
  done: { kind: 'delta', target, refs, removals },
});

/** The object keys of a document of the test scope. */
const bodyKey = (key: string, source: string = 'gitlab', scope: string = SCOPE): string => `${source}/${scope}/${key}`;
const metaKey = (key: string, source?: string, scope?: string): string =>
  `${bodyKey(key, source, scope)}.metadata.json`;
const STATE_KEY = stateKey('gitlab', SCOPE);

/** Put a stored document into the fake S3 and return its state record (the ETags S3 gave). */
const storeDoc = async (s3: FakeS3, key: string, v: string, text: string, metadata: string): Promise<DocRecord> => {
  const b = encode(text);
  const m = encode(metadata);
  s3.objects.set(bodyKey(key), { body: b, etag: md5Etag(b) });
  s3.objects.set(metaKey(key), { body: m, etag: md5Etag(m) });
  return {
    v,
    body: { sha: contentSha(text), etag: md5Etag(b) },
    meta: { sha: contentSha(metadata), etag: md5Etag(m) },
  };
};

const seed = (s3: FakeS3, s: ScopeState, key = STATE_KEY): void => {
  const body = encode(serializeState(s));
  s3.objects.set(key, { body, etag: md5Etag(body) });
};
const stored = (s3: FakeS3, source: SyncSource = 'gitlab', scope = SCOPE): ScopeState =>
  parseState(source, scope, new TextDecoder().decode(s3.objects.get(stateKey(source, scope))!.body));
const text = (s3: FakeS3, key: string): string | undefined => {
  const found = s3.objects.get(key);
  return found ? new TextDecoder().decode(found.body) : undefined;
};
const base = (patch: Partial<ScopeState> = {}): ScopeState => ({
  ...emptyState('gitlab', SCOPE),
  cursor: CURSOR,
  ...patch,
});

/** A source adapter with a scripted listing and scripted reads. */
class FakeAdapter implements ScopeAdapter {
  readonly reads: string[] = [];
  constructor(
    private readonly listing: (state: ScopeState, resume: ListingStage | null) => ListOutcome,
    private readonly answer: (ref: Ref, n: number) => ReadResult,
  ) {}
  async list(state: ScopeState, _scope: string, resume: ListingStage | null): Promise<ListOutcome> {
    return this.listing(state, resume);
  }
  async read(r: Ref): Promise<ReadResult> {
    this.reads.push(r.key);
    return this.answer(r, this.reads.length);
  }
  retryRef(key: string): Ref {
    return ref(key);
  }
}

/** A corpus port that stops the Lambda (throws) after a number of successful corpus puts or deletes. */
class Crashing implements CorpusPort {
  private puts = 0;
  private deletes = 0;
  constructor(
    private readonly inner: CorpusStore,
    private readonly afterPuts = Infinity,
    private readonly afterDeletes = Infinity,
  ) {}
  get(key: string) {
    return this.inner.get(key);
  }
  head(key: string) {
    return this.inner.head(key);
  }
  async put(key: string, bytes: Uint8Array, condition: { ifNoneMatch: true } | { ifMatch: string }) {
    const etag = await this.inner.put(key, bytes, condition);
    if (++this.puts >= this.afterPuts) throw new Error('Lambda stopped (test crash)');
    return etag;
  }
  async delete(key: string, condition: { ifMatch: string }) {
    await this.inner.delete(key, condition);
    if (++this.deletes >= this.afterDeletes) throw new Error('Lambda stopped (test crash)');
  }
}

interface Call {
  readonly deps: RunScopeDeps;
  readonly adapter: FakeAdapter;
  readonly info: string[];
  readonly errors: string[];
  owner: number;
}

const call = (
  s3: FakeS3,
  adapter: FakeAdapter,
  options: {
    invocation?: string;
    now?: Date;
    shouldStop?: () => boolean;
    assertOwner?: (n: number) => void;
    corpus?: (store: CorpusStore) => CorpusPort;
    source?: SyncSource;
  } = {},
): Call => {
  const info: string[] = [];
  const errors: string[] = [];
  const c: Call = { adapter, info, errors, owner: 0, deps: undefined as never };
  const corpus = new CorpusStore(s3, 'corpus');
  (c as { deps: RunScopeDeps }).deps = {
    source: options.source ?? 'gitlab',
    invocation: options.invocation ?? 'call-1',
    states: new StateStore(s3, 'corpus'),
    corpus: options.corpus ? options.corpus(corpus) : corpus,
    adapter,
    assertOwner: async () => {
      c.owner += 1;
      options.assertOwner?.(c.owner);
    },
    clock: () => options.now ?? START,
    remainingMs: () => 900_000,
    shouldStop: options.shouldStop ?? (() => false),
    lastGoodSync: async () => null,
    log: { info: (l) => info.push(l), error: (l) => errors.push(l) },
  };
  return c;
};

const go = (c: Call, owner = RUN_A, scope = SCOPE): Promise<ScopeRunResult> => runScope(c.deps, { scope, owner });

/** The PutObject requests on corpus keys (not the state file), from index `from` of `s3.puts`. */
const corpusPuts = (s3: FakeS3, from = 0) => s3.puts.slice(from).filter((p) => !p.Key.startsWith('ingestion-state/'));
/** Each PutObject key in order, the state file shown as `STATE`. */
const putOrder = (s3: FakeS3, from = 0) =>
  s3.puts.slice(from).map((p) => (p.Key.startsWith('ingestion-state/') ? 'STATE' : p.Key));
/** Record every state body written (the fake keeps only the last). */
const recordStates = (s3: FakeS3): ScopeState[] => {
  const written: ScopeState[] = [];
  const send = s3.send;
  (s3 as { send: unknown }).send = (async (command: unknown) => {
    const out = await (send as (c: unknown) => Promise<unknown>)(command);
    if (command instanceof PutObjectCommand && command.input.Key!.startsWith('ingestion-state/')) {
      written.push(JSON.parse(String(command.input.Body)) as ScopeState);
    }
    return out;
  }) as unknown;
  return written;
};

const doneLine = (c: Call): Record<string, unknown> => {
  const lines = c.info.filter((l) => l.startsWith(`${SCOPE_DONE_LOG_TERM} `));
  expect(lines).toHaveLength(1);
  return JSON.parse(lines[0]!.slice(SCOPE_DONE_LOG_TERM.length + 1)) as Record<string, unknown>;
};
const heldBackLines = (c: Call): string[] => c.errors.filter((l) => l.startsWith(`${HELD_BACK_LOG_TERM} `));

describe('write order inside 1 document and the gate', () => {
  it('a new document: the in-flight state write, then the body, then the metadata file, both If-None-Match', async () => {
    const s3 = new FakeS3();
    const written = recordStates(s3);
    const c = call(
      s3,
      new FakeAdapter(
        () => delta([ref('a.md')]),
        () => ok('# A', meta('A'), 'blob-a'),
      ),
    );
    expect(await go(c)).toEqual({ status: 'complete', partial: false });
    expect(putOrder(s3)).toEqual(['STATE', 'STATE', bodyKey('a.md'), metaKey('a.md'), 'STATE', 'STATE']);
    expect(written[1]!.inFlight).toEqual(['a.md']); // the keys are in flight before the first corpus write
    expect(corpusPuts(s3).map((p) => [p.IfNoneMatch, p.IfMatch])).toEqual([
      ['*', undefined],
      ['*', undefined],
    ]);
    expect(stored(s3)).toMatchObject({
      cursor: TARGET,
      ownerMark: null,
      inFlight: [],
      listing: null,
      docs: {
        'a.md': { v: 'blob-a', body: { etag: md5Etag(encode('# A')) }, meta: { etag: md5Etag(encode(meta('A'))) } },
      },
    });
  });

  it('a new version that is deprecated: the metadata file first, then the body, each If-Match on its stored ETag', async () => {
    const s3 = new FakeS3();
    const record = await storeDoc(s3, 'a.md', 'blob-1', '# old', meta('A'));
    seed(s3, base({ docs: { 'a.md': record } }));
    const c = call(
      s3,
      new FakeAdapter(
        () => delta([ref('a.md')]),
        () => ok('# new', meta('A', true), 'blob-2'),
      ),
    );
    await go(c);
    expect(corpusPuts(s3).map((p) => [p.Key, p.IfMatch, p.IfNoneMatch])).toEqual([
      [metaKey('a.md'), record.meta.etag, undefined],
      [bodyKey('a.md'), record.body.etag, undefined],
    ]);
  });

  it('a changed version that is not deprecated: the body first, then the metadata file', async () => {
    const s3 = new FakeS3();
    const record = await storeDoc(s3, 'a.md', 'blob-1', '# old', meta('A'));
    seed(s3, base({ docs: { 'a.md': record } }));
    await go(
      call(
        s3,
        new FakeAdapter(
          () => delta([ref('a.md')]),
          () => ok('# new', meta('A2'), 'blob-2'),
        ),
      ),
    );
    expect(corpusPuts(s3).map((p) => p.Key)).toEqual([bodyKey('a.md'), metaKey('a.md')]);
  });

  it('the gate: an unchanged body is not written; only the changed metadata file is', async () => {
    const s3 = new FakeS3();
    const record = await storeDoc(s3, 'a.md', 'blob-1', '# same', meta('A'));
    seed(s3, base({ docs: { 'a.md': record } }));
    await go(
      call(
        s3,
        new FakeAdapter(
          () => delta([ref('a.md')]),
          () => ok('# same', meta('A2'), 'blob-2'),
        ),
      ),
    );
    expect(corpusPuts(s3).map((p) => [p.Key, p.IfMatch])).toEqual([[metaKey('a.md'), record.meta.etag]]);
    expect(stored(s3).docs['a.md']).toMatchObject({ v: 'blob-2', body: record.body });
  });

  it('a removal deletes the body first, then the metadata file, each If-Match on its stored ETag', async () => {
    const s3 = new FakeS3();
    const record = await storeDoc(s3, 'gone.md', 'blob-g', '# gone', meta('G'));
    seed(s3, base({ docs: { 'gone.md': record } }));
    const written = recordStates(s3);
    await go(
      call(
        s3,
        new FakeAdapter(
          () => delta([], ['gone.md']),
          () => {
            throw new Error('no read');
          },
        ),
      ),
    );
    expect(s3.deletes).toEqual([
      { Key: bodyKey('gone.md'), IfMatch: record.body.etag },
      { Key: metaKey('gone.md'), IfMatch: record.meta.etag },
    ]);
    expect(written[1]!.inFlight).toEqual(['gone.md']);
    expect(stored(s3)).toMatchObject({ docs: {}, cursor: TARGET, inFlight: [] });
  });

  it('keys that differ only in case are 2 documents: removing A.md leaves a.md', async () => {
    const s3 = new FakeS3();
    const upper = await storeDoc(s3, 'A.md', 'blob-u', '# upper', meta('U'));
    const lower = await storeDoc(s3, 'a.md', 'blob-l', '# lower', meta('L'));
    seed(s3, base({ docs: { 'A.md': upper, 'a.md': lower } }));
    await go(
      call(
        s3,
        new FakeAdapter(
          () => delta([], ['A.md']),
          () => {
            throw new Error('no read');
          },
        ),
      ),
    );
    expect(text(s3, bodyKey('A.md'))).toBeUndefined();
    expect(text(s3, metaKey('A.md'))).toBeUndefined();
    expect(text(s3, bodyKey('a.md'))).toBe('# lower');
    expect(Object.keys(stored(s3).docs)).toEqual(['a.md']);
  });

  it('.md, .MD and .Md keys are 3 documents with the Markdown content type; 1 removal leaves the others', async () => {
    const s3 = new FakeS3();
    seed(s3, base());
    const keys = ['guide.md', 'guide.MD', 'mixed.Md'];
    const first = await go(
      call(
        s3,
        new FakeAdapter(
          () => delta(keys.map((k) => ref(k))),
          (r) => ok(`# ${r.key}`, meta(r.key), `blob-${r.key}`),
        ),
      ),
    );
    expect(first).toEqual({ status: 'complete', partial: false });
    for (const key of keys) {
      expect(text(s3, bodyKey(key))).toBe(`# ${key}`);
      expect(text(s3, metaKey(key))).toBe(meta(key));
    }
    expect(
      s3.puts
        .filter((p) => !p.Key.startsWith('ingestion-state/') && !p.Key.endsWith('.json'))
        .map((p) => p.ContentType),
    ).toEqual(Array(3).fill('text/markdown; charset=utf-8'));
    await go(
      call(
        s3,
        new FakeAdapter(
          () => ({ done: { kind: 'inventory', target: TARGET, refs: [], removals: ['guide.MD'] } }),
          () => {
            throw new Error('no read');
          },
        ),
        { invocation: 'call-2' },
      ),
      'import#2026-12-03T06:00:00Z-bbbb',
    );
    expect(text(s3, bodyKey('guide.MD'))).toBeUndefined();
    expect(text(s3, bodyKey('guide.md'))).toBe('# guide.md');
    expect(text(s3, bodyKey('mixed.Md'))).toBe('# mixed.Md');
  });

  it('a document whose stored object is already gone is still removed: the delete is adopted', async () => {
    const s3 = new FakeS3();
    const record = await storeDoc(s3, 'gone.md', 'blob-g', '# gone', meta('G'));
    s3.objects.delete(bodyKey('gone.md'));
    seed(s3, base({ docs: { 'gone.md': record } }));
    expect(
      await go(
        call(
          s3,
          new FakeAdapter(
            () => delta([], ['gone.md']),
            () => {
              throw new Error('no read');
            },
          ),
        ),
      ),
    ).toEqual({ status: 'complete', partial: false });
    expect(s3.objects.has(metaKey('gone.md'))).toBe(false);
  });
});

describe('conditional corpus writes and the adopt rule', () => {
  it('an object changed since the state was written: CorpusWriteRefused, nothing more is written, inFlight stays', async () => {
    const s3 = new FakeS3();
    const record = await storeDoc(s3, 'a.md', 'blob-1', '# old', meta('A'));
    seed(s3, base({ docs: { 'a.md': record } }));
    const other = encode('# someone else');
    s3.objects.set(bodyKey('a.md'), { body: other, etag: md5Etag(other) });
    const c = call(
      s3,
      new FakeAdapter(
        () => delta([ref('a.md'), ref('b.md')]),
        (r) => ok(`# new ${r.key}`, meta(r.key), `blob-${r.key}`),
      ),
    );
    await expect(go(c)).rejects.toMatchObject({ name: 'CorpusWriteRefused' });
    expect(corpusPuts(s3).map((p) => p.Key)).toEqual([bodyKey('a.md')]);
    expect(text(s3, bodyKey('a.md'))).toBe('# someone else');
    expect(stored(s3)).toMatchObject({ inFlight: ['a.md', 'b.md'], ownerMark: { invocation: 'call-1' } });
  });

  it('a refused If-Match whose object already holds the new bytes is adopted (no write)', async () => {
    const s3 = new FakeS3();
    const record = await storeDoc(s3, 'a.md', 'blob-1', '# old', meta('A'));
    seed(s3, base({ docs: { 'a.md': record } }));
    const same = encode('# new');
    s3.objects.set(bodyKey('a.md'), { body: same, etag: md5Etag(same) });
    expect(
      await go(
        call(
          s3,
          new FakeAdapter(
            () => delta([ref('a.md')]),
            () => ok('# new', meta('A'), 'blob-2'),
          ),
        ),
      ),
    ).toEqual({ status: 'complete', partial: false });
    expect(stored(s3).docs['a.md']!.body.etag).toBe(md5Etag(same));
  });

  it('a refused If-None-Match whose object already holds the new bytes is adopted', async () => {
    const s3 = new FakeS3();
    const same = encode('# A');
    s3.objects.set(bodyKey('a.md'), { body: same, etag: md5Etag(same) });
    expect(
      await go(
        call(
          s3,
          new FakeAdapter(
            () => delta([ref('a.md')]),
            () => ok('# A', meta('A'), 'blob-a'),
          ),
        ),
      ),
    ).toEqual({ status: 'complete', partial: false });
    expect(corpusPuts(s3).map((p) => p.Key)).toEqual([bodyKey('a.md'), metaKey('a.md')]);
    expect(stored(s3).docs['a.md']!.body.etag).toBe(md5Etag(same));
  });

  it('a delete refused because the object changed is CorpusWriteRefused', async () => {
    const s3 = new FakeS3();
    const record = await storeDoc(s3, 'gone.md', 'blob-g', '# gone', meta('G'));
    seed(s3, base({ docs: { 'gone.md': record } }));
    const other = encode('# rewritten');
    s3.objects.set(bodyKey('gone.md'), { body: other, etag: md5Etag(other) });
    await expect(
      go(
        call(
          s3,
          new FakeAdapter(
            () => delta([], ['gone.md']),
            () => {
              throw new Error('no read');
            },
          ),
        ),
      ),
    ).rejects.toMatchObject({ name: 'CorpusWriteRefused' });
    expect(s3.objects.has(metaKey('gone.md'))).toBe(true);
  });
});

describe('recovery after a crash', () => {
  it('a crash between body and metadata file: the next call refetches, adopts the body, writes the metadata file, deletes nothing', async () => {
    const s3 = new FakeS3();
    const adapter = (): FakeAdapter =>
      new FakeAdapter(
        () => delta([ref('a.md')]),
        () => ok('# A', meta('A'), 'blob-a'),
      );
    const first = call(s3, adapter(), { corpus: (store) => new Crashing(store, 1) });
    await expect(go(first)).rejects.toThrow('test crash');
    expect(stored(s3)).toMatchObject({ inFlight: ['a.md'], refetch: [] });
    expect(s3.objects.has(metaKey('a.md'))).toBe(false);

    const mark = s3.puts.length;
    const heads = s3.heads.length;
    const second = call(s3, adapter(), { invocation: 'call-2', now: LATER });
    expect(await go(second)).toEqual({ status: 'complete', partial: false });
    expect(second.info.filter((l) => l.startsWith(RECOVERED_LOG_TERM))).toHaveLength(1);
    expect(s3.heads.slice(heads)).toEqual([bodyKey('a.md'), metaKey('a.md')]);
    expect(corpusPuts(s3, mark).map((p) => [p.Key, p.IfNoneMatch])).toEqual([[metaKey('a.md'), '*']]);
    expect(s3.deletes).toEqual([]);
    expect(stored(s3)).toMatchObject({ refetch: [], inFlight: [], cursor: TARGET, docs: { 'a.md': { v: 'blob-a' } } });
  });

  it('a crash after both corpus writes, before the state write: the next call reads 2 equal ETags and writes nothing', async () => {
    const s3 = new FakeS3();
    const adapter = (): FakeAdapter =>
      new FakeAdapter(
        () => delta([ref('a.md')]),
        () => ok('# A', meta('A'), 'blob-a'),
      );
    await expect(go(call(s3, adapter(), { corpus: (store) => new Crashing(store, 2) }))).rejects.toThrow('test crash');
    const mark = s3.puts.length;
    expect(await go(call(s3, adapter(), { invocation: 'call-2', now: LATER }))).toEqual({
      status: 'complete',
      partial: false,
    });
    expect(corpusPuts(s3, mark)).toEqual([]);
    expect(s3.deletes).toEqual([]);
    expect(stored(s3).docs['a.md']).toMatchObject({
      body: { etag: md5Etag(encode('# A')) },
      meta: { etag: md5Etag(encode(meta('A'))) },
    });
  });

  it('a refetch key skips the SHA gate: a crashed write is undone when the source holds the stored version again', async () => {
    const s3 = new FakeS3();
    const record = await storeDoc(s3, 'a.md', 'blob-1', '# one', meta('A'));
    seed(s3, base({ docs: { 'a.md': record } }));
    const versions = ['# two', '# one'];
    const adapter = (): FakeAdapter =>
      new FakeAdapter(
        () => delta([ref('a.md')]),
        () => ok(versions.shift()!, meta('A'), 'blob-x'),
      );
    await expect(go(call(s3, adapter(), { corpus: (store) => new Crashing(store, 1) }))).rejects.toThrow('test crash');
    expect(text(s3, bodyKey('a.md'))).toBe('# two'); // the stored SHA still says "# one"
    expect(await go(call(s3, adapter(), { invocation: 'call-2', now: LATER }))).toEqual({
      status: 'complete',
      partial: false,
    });
    expect(text(s3, bodyKey('a.md'))).toBe('# one');
    expect(stored(s3).refetch).toEqual([]);
  });

  it('a crash in a removal batch: the next call lists again and deletes what is left, body first, by HEAD', async () => {
    const s3 = new FakeS3();
    const record = await storeDoc(s3, 'gone.md', 'blob-g', '# gone', meta('G'));
    seed(s3, base({ docs: { 'gone.md': record } }));
    const adapter = (): FakeAdapter =>
      new FakeAdapter(
        () => delta([], ['gone.md']),
        () => {
          throw new Error('no read');
        },
      );
    await expect(go(call(s3, adapter(), { corpus: (store) => new Crashing(store, Infinity, 1) }))).rejects.toThrow(
      'test crash',
    );
    expect(stored(s3)).toMatchObject({ inFlight: ['gone.md'], docs: { 'gone.md': record } });
    expect(await go(call(s3, adapter(), { invocation: 'call-2', now: LATER }))).toEqual({
      status: 'complete',
      partial: false,
    });
    expect(s3.objects.has(metaKey('gone.md'))).toBe(false);
    expect(stored(s3)).toMatchObject({ docs: {}, refetch: [], inFlight: [], cursor: TARGET });
  });

  it('a call stopped between removal batches: the next call lists the same delta again and deletes only the keys left', async () => {
    const s3 = new FakeS3();
    const keys = Array.from({ length: BATCH_SIZE + 1 }, (_, i) => `gone-${i}.md`);
    const docs: Record<string, DocRecord> = {};
    for (const key of keys) docs[key] = await storeDoc(s3, key, `blob-${key}`, '# gone', meta('G'));
    seed(s3, base({ docs }));
    const adapter = (): FakeAdapter =>
      new FakeAdapter(
        () => delta([], keys),
        () => {
          throw new Error('no read');
        },
      );
    expect(await go(call(s3, adapter(), { shouldStop: () => true }))).toEqual({ status: 'more' });
    expect(s3.deletes).toHaveLength(2 * BATCH_SIZE);
    expect(Object.keys(stored(s3).docs)).toEqual([keys[BATCH_SIZE]]);
    const second = call(s3, adapter(), { invocation: 'call-2', now: LATER });
    expect(await go(second)).toEqual({ status: 'complete', partial: false });
    expect(s3.deletes.slice(2 * BATCH_SIZE)).toEqual([
      { Key: bodyKey(keys[BATCH_SIZE]!), IfMatch: docs[keys[BATCH_SIZE]!]!.body.etag },
      { Key: metaKey(keys[BATCH_SIZE]!), IfMatch: docs[keys[BATCH_SIZE]!]!.meta.etag },
    ]);
    expect(doneLine(second)).toMatchObject({ removed: 1 });
    for (const key of keys) {
      expect(s3.objects.has(bodyKey(key))).toBe(false);
      expect(s3.objects.has(metaKey(key))).toBe(false);
    }
    expect(stored(s3)).toMatchObject({
      docs: {},
      heldBack: {},
      failures: {},
      refetch: [],
      cursor: TARGET,
      inFlight: [],
    });
  });

  it('an object a crash left for a key with no docs entry (a refetch key) is still deleted when the delta removes that key', async () => {
    const s3 = new FakeS3();
    await storeDoc(s3, 'new.md', 'blob-n', '# new', meta('N')); // objects written, then the call stopped before the state recorded them
    seed(s3, base({ inFlight: ['new.md'] }));
    const removal = new FakeAdapter(
      () => delta([], ['new.md']),
      () => {
        throw new Error('no read');
      },
    );
    const removing = call(s3, removal);
    expect(await go(removing)).toEqual({ status: 'complete', partial: false });
    expect(doneLine(removing)).toMatchObject({ removed: 1 }); // the scope counts as changed
    expect(s3.objects.has(bodyKey('new.md'))).toBe(false);
    expect(s3.objects.has(metaKey('new.md'))).toBe(false);
    expect(stored(s3)).toMatchObject({
      docs: {},
      heldBack: {},
      failures: {},
      refetch: [],
      inFlight: [],
      cursor: TARGET,
    });
  });

  it('a held-back key with a stored old version is deleted with both objects when the delta removes it', async () => {
    const s3 = new FakeS3();
    const record = await storeDoc(s3, 'h.md', 'blob-1', '# old', meta('H'));
    seed(
      s3,
      base({
        docs: { 'h.md': record },
        heldBack: { 'h.md': { v: 'blob-2', reason: 'not-utf8', at: '2026-12-02T03:00:00Z', run: 'import#earlier' } },
      }),
    );
    const adapter = new FakeAdapter(
      () => delta([], ['h.md']),
      () => {
        throw new Error('no read');
      },
    );
    const running = call(s3, adapter);
    expect(await go(running)).toEqual({ status: 'complete', partial: false });
    expect(doneLine(running)).toMatchObject({ removed: 1 });
    expect(s3.objects.has(bodyKey('h.md'))).toBe(false);
    expect(s3.objects.has(metaKey('h.md'))).toBe(false);
    expect(stored(s3)).toMatchObject({ docs: {}, heldBack: {}, failures: {}, cursor: TARGET });
  });

  it('a stored key with a failure record and an older stored copy is deleted with both objects when the delta removes it', async () => {
    const s3 = new FakeS3();
    const record = await storeDoc(s3, 'f.md', 'blob-1', '# old', meta('F'));
    seed(
      s3,
      base({ docs: { 'f.md': record }, failures: { 'f.md': { v: 'blob-2', count: 2, run: 'import#earlier' } } }),
    );
    const adapter = new FakeAdapter(
      () => delta([], ['f.md']),
      () => {
        throw new Error('no read');
      },
    );
    const running = call(s3, adapter);
    expect(await go(running)).toEqual({ status: 'complete', partial: false });
    expect(doneLine(running)).toMatchObject({ removed: 1 });
    expect(s3.objects.has(bodyKey('f.md'))).toBe(false);
    expect(s3.objects.has(metaKey('f.md'))).toBe(false);
    expect(stored(s3)).toMatchObject({ docs: {}, heldBack: {}, failures: {}, refetch: [], cursor: TARGET });
  });

  it('a refetch key that is now held back with nothing stored loses what the crash left', async () => {
    const s3 = new FakeS3();
    const answers: ReadResult[] = [
      ok('# A', meta('A'), 'blob-1'),
      { kind: 'permanent', v: 'blob-2', reason: 'not-utf8' },
    ];
    const adapter = (): FakeAdapter =>
      new FakeAdapter(
        () => delta([ref('a.md')]),
        () => answers.shift()!,
      );
    await expect(go(call(s3, adapter(), { corpus: (store) => new Crashing(store, 1) }))).rejects.toThrow('test crash');
    expect(s3.objects.has(bodyKey('a.md'))).toBe(true);
    const second = call(s3, adapter(), { invocation: 'call-2', now: LATER });
    expect(await go(second)).toEqual({ status: 'complete', partial: true });
    expect(s3.objects.has(bodyKey('a.md'))).toBe(false);
    expect(stored(s3)).toMatchObject({
      refetch: [],
      docs: {},
      heldBack: { 'a.md': { v: 'blob-2', reason: 'not-utf8' } },
    });
  });
});

describe('a held-back new version of a stored document (rule 7)', () => {
  it('deprecates the stored metadata file (If-Match on its ETag) and keeps the body', async () => {
    const s3 = new FakeS3();
    const record = await storeDoc(s3, 'a.md', 'blob-1', '# one', meta('A'));
    seed(s3, base({ docs: { 'a.md': record } }));
    const c = call(
      s3,
      new FakeAdapter(
        () => delta([ref('a.md')]),
        () => ({ kind: 'permanent', v: 'blob-2', reason: 'not-utf8' }),
      ),
    );
    expect(await go(c)).toEqual({ status: 'complete', partial: true });
    expect(corpusPuts(s3).map((p) => [p.Key, p.IfMatch])).toEqual([[metaKey('a.md'), record.meta.etag]]);
    expect(text(s3, metaKey('a.md'))).toBe(meta('A', true));
    expect(text(s3, bodyKey('a.md'))).toBe('# one');
    expect(stored(s3).docs['a.md']!.meta.etag).toBe(md5Etag(encode(meta('A', true))));
    expect(heldBackLines(c)).toHaveLength(1);
  });

  it('an already deprecated stored metadata file is not written again', async () => {
    const s3 = new FakeS3();
    const record = await storeDoc(s3, 'a.md', 'blob-1', '# one', meta('A', true));
    seed(s3, base({ docs: { 'a.md': record } }));
    await go(
      call(
        s3,
        new FakeAdapter(
          () => delta([ref('a.md')]),
          () => ({ kind: 'permanent', v: 'blob-2', reason: 'not-utf8' }),
        ),
      ),
    );
    expect(corpusPuts(s3)).toEqual([]);
  });

  it('a stored metadata file that is missing is left missing', async () => {
    const s3 = new FakeS3();
    const record = await storeDoc(s3, 'a.md', 'blob-1', '# one', meta('A'));
    s3.objects.delete(metaKey('a.md'));
    seed(s3, base({ docs: { 'a.md': record } }));
    await go(
      call(
        s3,
        new FakeAdapter(
          () => delta([ref('a.md')]),
          () => ({ kind: 'permanent', v: 'blob-2', reason: 'not-utf8' }),
        ),
      ),
    );
    expect(corpusPuts(s3)).toEqual([]);
    expect(stored(s3).docs['a.md']).toEqual(record);
  });
});

describe('the read result carries the version identity', () => {
  it('an unread result stores its v in failures; a permanent one in heldBack', async () => {
    const s3 = new FakeS3();
    seed(s3, base());
    const c = call(
      s3,
      new FakeAdapter(
        () => delta([ref('x.md'), ref('y.md')]),
        (r) =>
          r.key === 'x.md'
            ? unread(`commit:${'b'.repeat(40)}`)
            : { kind: 'permanent', v: 'blob-y', reason: 'not-utf8' },
      ),
    );
    expect(await go(c)).toEqual({ status: 'failed', error: 'DocumentReadFailed' });
    expect(stored(s3)).toMatchObject({
      failures: { 'x.md': { v: `commit:${'b'.repeat(40)}`, count: 1, run: RUN_A } },
      heldBack: { 'y.md': { v: 'blob-y', reason: 'not-utf8', run: RUN_A } },
      cursor: CURSOR,
      listing: null,
      ownerMark: null,
    });
  });
});

describe('unread documents and the cursor', () => {
  it('resume after an earlier batch recorded an unread document: not counted again, the rest written, cursor kept, failed', async () => {
    const s3 = new FakeS3();
    seed(s3, base());
    let reads = 0;
    const answer = (r: Ref): ReadResult =>
      r.key === 'x.md' ? unread('commit:c1') : ok(`# ${r.key}`, meta(r.key), `blob-${r.key}`);
    const adapter = new FakeAdapter(
      () => delta([ref('x.md'), ref('a.md'), ref('b.md')]),
      (r) => {
        reads += 1;
        return answer(r);
      },
    );
    const first = call(s3, adapter, { shouldStop: () => reads >= 2 });
    expect(await go(first)).toEqual({ status: 'more' });
    expect(stored(s3)).toMatchObject({
      failures: { 'x.md': { count: 1 } },
      listing: { stage: 'fetching', pending: [ref('b.md')] },
      ownerMark: null,
    });

    const second = call(
      s3,
      new FakeAdapter(() => {
        throw new Error('no listing on resume');
      }, answer),
      { invocation: 'call-2' },
    );
    expect(await go(second)).toEqual({ status: 'failed', error: 'DocumentReadFailed' });
    expect(second.adapter.reads).toEqual(['b.md']);
    expect(stored(s3)).toMatchObject({ cursor: CURSOR, listing: null, failures: { 'x.md': { count: 1, run: RUN_A } } });
    expect(Object.keys(stored(s3).docs).sort()).toEqual(['a.md', 'b.md']);
  });

  it('the 3-run flow: A, B and C leave X unread; C holds it back, complete and partial; D retries it once and releases it', async () => {
    const s3 = new FakeS3();
    const listing = (s: ScopeState): ListOutcome =>
      s.cursor === null || (s.cursor as { sha: string }).sha === CURSOR.sha
        ? delta([ref('x.md')])
        : delta([], [], TARGET);
    seed(s3, base());
    const runs = ['import#A', 'import#B', 'import#C'];
    const results: ScopeRunResult[] = [];
    const held: number[] = [];
    for (const owner of runs) {
      const c = call(s3, new FakeAdapter(listing, () => unread('commit:c1')));
      results.push(await go(c, owner));
      held.push(heldBackLines(c).length);
    }
    expect(results).toEqual([
      { status: 'failed', error: 'DocumentReadFailed' },
      { status: 'failed', error: 'DocumentReadFailed' },
      { status: 'complete', partial: true },
    ]);
    expect(held).toEqual([0, 0, 1]);
    expect(stored(s3)).toMatchObject({
      cursor: TARGET,
      failures: {},
      heldBack: { 'x.md': { reason: 'unread-3-runs', run: 'import#C' } },
    });

    const d = call(s3, new FakeAdapter(listing, () => ok('# X', meta('X'), 'blob-x')));
    expect(await go(d, 'import#D')).toEqual({ status: 'complete', partial: false });
    expect(d.adapter.reads).toEqual(['x.md']);
    expect(stored(s3)).toMatchObject({ heldBack: {}, failures: {}, docs: { 'x.md': { v: 'blob-x' } } });
  });

  it('stored doc hitting unread-3-runs on run 3 deprecates stored metadata and logs ASK_HIBA_INGEST_HELD_BACK exactly once', async () => {
    const s3 = new FakeS3();
    const record = await storeDoc(s3, 'x.md', 'blob-1', '# old', meta('X'));
    seed(s3, base({ docs: { 'x.md': record }, failures: { 'x.md': { v: 'commit:c1', count: 2, run: 'import#B' } } }));
    const c = call(
      s3,
      new FakeAdapter(
        () => delta([ref('x.md')]),
        () => unread('commit:c2'),
      ),
    );
    expect(await go(c, 'import#C')).toEqual({ status: 'complete', partial: true });
    expect(corpusPuts(s3).map((p) => [p.Key, p.IfMatch])).toEqual([[metaKey('x.md'), record.meta.etag]]);
    expect(text(s3, metaKey('x.md'))).toBe(meta('X', true));
    expect(text(s3, bodyKey('x.md'))).toBe('# old');
    expect(heldBackLines(c)).toHaveLength(1);
    expect(doneLine(c)).toMatchObject({ unread: 1, heldBack: 1 });
    expect(stored(s3)).toMatchObject({
      cursor: TARGET,
      failures: {},
      heldBack: { 'x.md': { v: 'commit:c2', reason: 'unread-3-runs', run: 'import#C' } },
      docs: { 'x.md': { v: 'blob-1', meta: { etag: md5Etag(encode(meta('X', true))) } } },
    });
  });

  it('combined case (a): a held-back key that a compare names and that is due for retry is read once; a failure keeps it held, no alarm, complete', async () => {
    const s3 = new FakeS3();
    seed(
      s3,
      base({
        heldBack: {
          'r.md': { v: 'commit:c0', reason: 'unread-3-runs', at: '2026-12-01T03:00:00Z', run: 'import#old' },
        },
      }),
    );
    const c = call(
      s3,
      new FakeAdapter(
        () => delta([ref('r.md')]),
        () => unread('commit:c1'),
      ),
    );
    expect(await go(c)).toEqual({ status: 'complete', partial: true });
    expect(c.adapter.reads).toEqual(['r.md']);
    expect(heldBackLines(c)).toEqual([]);
    expect(stored(s3)).toMatchObject({
      cursor: TARGET,
      failures: {},
      heldBack: { 'r.md': { reason: 'unread-3-runs', run: RUN_A } },
    });
  });

  it('combined case (b): a delta that names the held-back key as removed deletes both objects, body first, and does not read it', async () => {
    const s3 = new FakeS3();
    const record = await storeDoc(s3, 'r.md', 'blob-r', '# r', meta('R'));
    seed(
      s3,
      base({
        docs: { 'r.md': record },
        heldBack: {
          'r.md': { v: 'commit:c0', reason: 'unread-3-runs', at: '2026-12-01T03:00:00Z', run: 'import#old' },
        },
      }),
    );
    const c = call(
      s3,
      new FakeAdapter(
        () => delta([], ['r.md']),
        () => {
          throw new Error('no read');
        },
      ),
    );
    expect(await go(c)).toEqual({ status: 'complete', partial: false });
    expect(c.adapter.reads).toEqual([]);
    expect(s3.deletes.map((d) => d.Key)).toEqual([bodyKey('r.md'), metaKey('r.md')]);
    expect(stored(s3)).toMatchObject({ docs: {}, heldBack: {}, failures: {} });
  });
});

describe('the source lock before each batch', () => {
  it('assertOwner throwing LockLost stops the call before the in-flight write of the batch: no corpus write', async () => {
    const s3 = new FakeS3();
    const written = recordStates(s3);
    // 1: the start of the call; 2: the owner mark write; 3: the in-flight write of the first batch.
    const c = call(
      s3,
      new FakeAdapter(
        () => delta([ref('a.md')]),
        () => ok('# A', meta('A'), 'blob-a'),
      ),
      {
        assertOwner: (n) => {
          if (n === 3) throw new LockLost('lock#gitlab changed hands');
        },
      },
    );
    await expect(go(c)).rejects.toBeInstanceOf(LockLost);
    expect(written.map((s) => s.inFlight)).toEqual([[]]);
    expect(corpusPuts(s3)).toEqual([]);
  });

  it('every batch checks the owner: a second batch stops before its in-flight write', async () => {
    const s3 = new FakeS3();
    const refs = Array.from({ length: BATCH_SIZE + 1 }, (_, i) => ref(`d${String(i).padStart(2, '0')}.md`));
    let checks = 0;
    const c = call(
      s3,
      new FakeAdapter(
        () => delta(refs),
        (r) => ok(`# ${r.key}`, meta(r.key), `blob-${r.key}`),
      ),
      {
        assertOwner: (n) => {
          checks = n;
          if (n === 5) throw new LockLost('lock#gitlab changed hands');
        },
      },
    );
    await expect(go(c)).rejects.toBeInstanceOf(LockLost);
    expect(checks).toBe(5); // start, owner mark, batch 1 in flight, batch 1 result, batch 2 in flight
    expect(corpusPuts(s3)).toHaveLength(BATCH_SIZE * 2);
    expect(stored(s3).inFlight).toEqual([]);
  });
});

describe('time and waits', () => {
  it('shouldStop true after 2 reads saves the listing and returns more; the next call writes the rest once', async () => {
    const s3 = new FakeS3();
    seed(s3, base());
    let reads = 0;
    const answer = (r: Ref): ReadResult => {
      reads += 1;
      return ok(`# ${r.key}`, meta(r.key), `blob-${r.key}`);
    };
    const first = call(s3, new FakeAdapter(() => delta([ref('a.md'), ref('b.md'), ref('c.md')]), answer), {
      shouldStop: () => reads >= 2,
    });
    expect(await go(first)).toEqual({ status: 'more' });
    expect(stored(s3)).toMatchObject({
      cursor: CURSOR,
      ownerMark: null,
      inFlight: [],
      listing: { stage: 'fetching', kind: 'delta', target: TARGET, pending: [ref('c.md')] },
    });
    const second = call(
      s3,
      new FakeAdapter(() => {
        throw new Error('no listing on resume');
      }, answer),
      { invocation: 'call-2' },
    );
    expect(await go(second)).toEqual({ status: 'complete', partial: false });
    expect(second.adapter.reads).toEqual(['c.md']);
    const bodies = corpusPuts(s3)
      .filter((p) => !p.Key.endsWith('.metadata.json'))
      .map((p) => p.Key);
    expect(bodies).toEqual([bodyKey('a.md'), bodyKey('b.md'), bodyKey('c.md')]);
    expect(stored(s3)).toMatchObject({ cursor: TARGET, listing: null });
  });

  it('a stop before the first read writes the planned listing once, with the owner mark cleared', async () => {
    const s3 = new FakeS3();
    const record = await storeDoc(s3, 'gone.md', 'blob-g', '# gone', meta('G'));
    seed(s3, base({ docs: { 'gone.md': record } }));
    const c = call(
      s3,
      new FakeAdapter(
        () => delta([ref('a.md')], ['gone.md']),
        () => {
          throw new Error('no read');
        },
      ),
      { shouldStop: () => true },
    );
    expect(await go(c)).toEqual({ status: 'more' });
    expect(stored(s3)).toMatchObject({
      docs: {},
      ownerMark: null,
      listing: { stage: 'fetching', pending: [ref('a.md')] },
    });
  });

  it('WaitRequired(120) in the middle of a batch returns retry 120 and keeps what was fetched', async () => {
    const s3 = new FakeS3();
    const c = call(
      s3,
      new FakeAdapter(
        () => delta([ref('a.md'), ref('b.md'), ref('c.md')]),
        (r, n) => {
          if (n === 2) throw new WaitRequired(120);
          return ok(`# ${r.key}`, meta(r.key), `blob-${r.key}`);
        },
      ),
    );
    expect(await go(c)).toEqual({ status: 'retry', retryAfterSeconds: 120 });
    expect(stored(s3)).toMatchObject({
      ownerMark: null,
      docs: { 'a.md': { v: 'blob-a.md' } },
      listing: { pending: [ref('b.md'), ref('c.md')] },
    });
  });

  it('any other read error ends the call as an error and leaves the owner mark and the in-flight keys', async () => {
    const s3 = new FakeS3();
    const c = call(
      s3,
      new FakeAdapter(
        () => delta([ref('a.md')]),
        () => {
          throw new Error('adapter bug');
        },
      ),
    );
    await expect(go(c)).rejects.toThrow('adapter bug');
    expect(stored(s3).ownerMark).toMatchObject({ invocation: 'call-1' });
  });

  it('removals stop between batches when the time is up; the next call lists again and removes the rest', async () => {
    const s3 = new FakeS3();
    const keys = Array.from({ length: BATCH_SIZE + 2 }, (_, i) => `g${String(i).padStart(2, '0')}.md`);
    const docs: Record<string, DocRecord> = {};
    for (const key of keys) docs[key] = await storeDoc(s3, key, `blob-${key}`, `# ${key}`, meta(key));
    seed(s3, base({ docs }));
    const adapter = (): FakeAdapter =>
      new FakeAdapter(
        (s) => delta([], Object.keys(s.docs)),
        () => {
          throw new Error('no read');
        },
      );
    const first = call(s3, adapter(), { shouldStop: () => true }); // the first batch always runs
    expect(await go(first)).toEqual({ status: 'more' });
    expect(Object.keys(stored(s3).docs)).toHaveLength(2);
    expect(stored(s3)).toMatchObject({ cursor: CURSOR, ownerMark: null });
    expect(await go(call(s3, adapter(), { invocation: 'call-2' }))).toEqual({ status: 'complete', partial: false });
    expect(stored(s3)).toMatchObject({ docs: {}, cursor: TARGET });
    expect([...s3.objects.keys()].filter((k) => !k.startsWith('ingestion-state/'))).toEqual([]);
  });
});

describe('batches of 25', () => {
  it('26 refs make 2 batches, each with its own in-flight write before its corpus writes', async () => {
    const s3 = new FakeS3();
    const written = recordStates(s3);
    const refs = Array.from({ length: BATCH_SIZE + 1 }, (_, i) => ref(`d${String(i).padStart(2, '0')}.md`));
    const c = call(
      s3,
      new FakeAdapter(
        () => delta(refs),
        (r) => ok(`# ${r.key}`, meta(r.key), `blob-${r.key}`),
      ),
    );
    expect(await go(c)).toEqual({ status: 'complete', partial: false });
    expect(written.map((s) => s.inFlight.length)).toEqual([0, BATCH_SIZE, 0, 1, 0, 0]);
    expect(Object.keys(stored(s3).docs)).toHaveLength(BATCH_SIZE + 1);
  });

  it('a batch with only unread documents writes the state once, with no in-flight write', async () => {
    const s3 = new FakeS3();
    const written = recordStates(s3);
    await go(
      call(
        s3,
        new FakeAdapter(
          () => delta([ref('x.md')]),
          () => unread('commit:c1'),
        ),
      ),
    );
    expect(written.map((s) => s.inFlight)).toEqual([[], [], []]);
    expect(corpusPuts(s3)).toEqual([]);
  });
});

describe('the ASK_HIBA_INGEST_SCOPE_DONE line with stateBytes', () => {
  it('a state of 10,000 documents writes and reads, and its size is logged', async () => {
    const s3 = new FakeS3();
    const docs: Record<string, DocRecord> = {};
    const record = {
      v: 'f'.repeat(40),
      body: { sha: 'e'.repeat(64), etag: `"${'d'.repeat(32)}"` },
      meta: { sha: 'c'.repeat(64), etag: `"${'b'.repeat(32)}"` },
    };
    for (let i = 0; i < 10_000; i += 1) docs[`docs/page-${String(i).padStart(5, '0')}.md`] = record;
    seed(s3, base({ docs }));
    const c = call(
      s3,
      new FakeAdapter(
        () => delta([ref('a.md')]),
        () => ok('# A', meta('A'), 'blob-a'),
      ),
    );
    expect(await go(c)).toEqual({ status: 'complete', partial: false });
    const state = stored(s3);
    expect(Object.keys(state.docs)).toHaveLength(10_001);
    const line = doneLine(c);
    expect(line).toMatchObject({ source: 'gitlab', projectOrSpace: SCOPE, status: 'complete', partial: false });
    expect(line.stateBytes).toBe(s3.objects.get(STATE_KEY)!.body.length);
    expect(line.stateBytes as number).toBeGreaterThan(2_000_000);
  });

  it('the 0-write fast path logs the size of the file it read', async () => {
    const s3 = new FakeS3();
    seed(s3, base());
    const c = call(
      s3,
      new FakeAdapter(
        () => delta([], [], CURSOR),
        () => {
          throw new Error('no read');
        },
      ),
    );
    expect(await go(c)).toEqual({ status: 'complete', partial: false });
    expect(doneLine(c)).toEqual({
      source: 'gitlab',
      projectOrSpace: SCOPE,
      status: 'complete',
      partial: false,
      written: 0,
      removed: 0,
      unread: 0,
      heldBack: 0,
      stateBytes: s3.objects.get(STATE_KEY)!.body.length,
    });
  });

  it('the line counts the written, removed, unread and held-back documents of the call', async () => {
    const s3 = new FakeS3();
    const record = await storeDoc(s3, 'gone.md', 'blob-g', '# gone', meta('G'));
    seed(s3, base({ docs: { 'gone.md': record } }));
    const c = call(
      s3,
      new FakeAdapter(
        () => delta([ref('a.md'), ref('u.md'), ref('p.md')], ['gone.md']),
        (r) => {
          if (r.key === 'u.md') return unread('commit:c1');
          if (r.key === 'p.md') return { kind: 'permanent', v: 'blob-p', reason: 'not-utf8' };
          return ok('# A', meta('A'), 'blob-a');
        },
      ),
    );
    await go(c);
    expect(doneLine(c)).toMatchObject({ written: 1, removed: 1, unread: 1, heldBack: 1 });
  });
});

describe('no document text in any log line or error message (scope run level)', () => {
  it('a run with an unread, a not-UTF-8, an over-budget and a refused document logs no document text', async () => {
    const s3 = new FakeS3();
    const record = await storeDoc(s3, 'w.md', 'blob-w1', `# ${SENTINEL} old`, meta(`${SENTINEL} title`));
    seed(s3, base({ docs: { 'w.md': record } }));
    const other = encode(`changed ${SENTINEL}`);
    s3.objects.set(bodyKey('w.md'), { body: other, etag: md5Etag(other) });
    const huge = serializeMetadata({ title: SENTINEL.repeat(40) });
    const c = call(
      s3,
      new FakeAdapter(
        () => delta([ref('u.md'), ref('p.md'), ref('o.md'), ref('w.md')]),
        (r) => {
          if (r.key === 'u.md') return unread('commit:c1');
          if (r.key === 'p.md') return { kind: 'permanent', v: 'blob-p', reason: 'not-utf8' };
          if (r.key === 'o.md') return ok(`# ${SENTINEL}`, huge, 'blob-o');
          return ok(`# ${SENTINEL} new`, meta(`${SENTINEL} title`), 'blob-w2');
        },
      ),
    );
    const error = await go(c).then(
      () => null,
      (e: Error) => e,
    );
    expect(error).toMatchObject({ name: 'CorpusWriteRefused' });
    const everything = [...c.info, ...c.errors, error!.message, String(error!.stack)];
    expect(heldBackLines(c)).toHaveLength(2);
    for (const line of everything) expect(line).not.toContain(SENTINEL);
  });
});

describe('a third source needs an adapter and its corpus prefix only', () => {
  it('an invented source runs a whole call through the unchanged scope run', async () => {
    const s3 = new FakeS3();
    const source = 'notes' as SyncSource;
    // The prefix entry a new source adds to SOURCE_PREFIXES.
    const prefixes = SOURCE_PREFIXES as Record<string, string>;
    prefixes[source] = 'notes/';
    onTestFinished(() => {
      delete prefixes[source];
    });
    const target = { spaceId: 'n-1' };
    const adapter = new FakeAdapter(
      () => ({
        done: {
          kind: 'inventory',
          target,
          refs: [{ key: '7.html', pageId: '7', title: 'T', v: '1:0:abcd' }],
          removals: [],
        },
      }),
      () => ok('<p>7</p>', meta('Seven'), '1:0:abcd'),
    );
    const c = call(s3, adapter, { source });
    expect(await go(c, RUN_A, 'NOTES')).toEqual({ status: 'complete', partial: false });
    expect(text(s3, 'notes/NOTES/7.html')).toBe('<p>7</p>');
    expect(text(s3, 'notes/NOTES/7.html.metadata.json')).toBe(meta('Seven'));
    expect(stored(s3, source, 'NOTES')).toMatchObject({
      source: 'notes',
      cursor: target,
      docs: { '7.html': { v: '1:0:abcd' } },
    });
  });

  it('the import graph: scope-run.ts, plan.ts and state.ts reach no source file, no source package and no SDK', () => {
    const core = fileURLToPath(new URL('../core', import.meta.url));
    const seen = new Set<string>();
    const imports: string[] = [];
    const visit = (file: string): void => {
      if (seen.has(file)) return;
      seen.add(file);
      const source = readFileSync(file, 'utf8');
      for (const [, spec] of source.matchAll(/(?:import|export)[^'"]*?from\s+['"]([^'"]+)['"]/g)) {
        imports.push(spec!);
        if (spec!.startsWith('.')) visit(join(dirname(file), spec!.replace(/\.js$/, '.ts')));
      }
    };
    for (const root of ['scope-run.ts', 'plan.ts', 'state.ts']) visit(join(core, root));
    const files = [...seen].map((f) => f.slice(core.length + 1));
    expect(files).toContain('scope-adapter.ts');
    expect(files.filter((f) => /^(gitlab|confluence)-/.test(f) || f.includes('/'))).toEqual([]);
    expect(imports.filter((s) => !s.startsWith('.') && !s.startsWith('node:'))).toEqual([]);
    const code = readFileSync(join(core, 'scope-run.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    expect(code).not.toMatch(/process\.env|gitlab|confluence/i);
  });
});
