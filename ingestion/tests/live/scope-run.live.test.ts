// Opt-in live suite: the scope run against real S3. It runs only with
//   ASK_HIBA_LIVE_BUCKET=<dev corpus bucket> AWS_PROFILE=<dev profile> pnpm exec vitest run ingestion/tests/live/scope-run
// and is skipped otherwise. Every object sits under `live-test/<uuid>/`, a prefix no KB data source indexes, and the
// suite deletes every version and delete marker under it at the end, then fails if anything is left.
// It needs s3:GetObject, s3:PutObject, s3:DeleteObject, s3:ListBucket, s3:ListBucketVersions, s3:DeleteObjectVersion.
// It uses the real `CorpusStore`, `StateStore` and `runScope` with a scripted adapter (no GitLab, no Confluence).
// Why live: the fake S3 encodes our reading of S3 (ETag = MD5, the 412, 404 and 409 answers, a lost
// response). Only S3 shows that it is right, and that a 10,000-document state file fits a small Lambda.
// Each test prints a line `LIVE-FACT: ...`. Copy them into the notes of the run.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { afterAll, describe, expect, it } from 'vitest';
import { CorpusStore } from '../../aws/corpus-store.js';
import { StateStore } from '../../aws/state-store.js';
import { singlePutEtag } from '../../core/formats.js';
import { serializeMetadata } from '../../core/metadata.js';
import type { ListOutcome, ReadResult, Ref, ScopeAdapter } from '../../core/scope-adapter.js';
import { runScope, type CorpusPort } from '../../core/scope-run.js';
import { RECOVERED_LOG_TERM, type ScopeRunResult } from '../../core/scope-file.js';
import { emptyState, parseState, serializeState, type Cursor, type ScopeState } from '../../core/state.js';
import { FakeS3 } from '../support/fake-s3.js';
import { deleteAllUnder, liveSender, type LiveSender } from './support/live-s3.js';

const BUCKET = process.env.ASK_HIBA_LIVE_BUCKET;
const PREFIX = `live-test/${randomUUID()}/`;
const HERE = dirname(fileURLToPath(import.meta.url));
const OWNER = 'import#live-test';
const CURSOR: Cursor = { branch: 'main', sha: 'a'.repeat(40) };
const TARGET: Cursor = { branch: 'main', sha: 'b'.repeat(40) };

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const meta = (title: string): string => serializeMetadata({ title, deprecated: false });
const ref = (key: string, v: string | null = null): Ref => ({ key, path: key, v });
const ok = (text: string, v: string): ReadResult => ({ kind: 'read', doc: { body: text, metadata: meta(v) }, v });
const delta = (refs: Ref[], removals: string[] = []): ListOutcome => ({
  done: { kind: 'delta', target: TARGET, refs, removals },
});
const fact = (text: string) => console.log(`LIVE-FACT: ${text}`);

/** A scripted adapter: a delta listing, and a read that can run a hook first. */
class Adapter implements ScopeAdapter {
  constructor(
    private readonly outcome: () => ListOutcome,
    private readonly answer: (ref: Ref) => Promise<ReadResult> | ReadResult,
  ) {}
  async list(): Promise<ListOutcome> {
    return this.outcome();
  }
  async read(r: Ref): Promise<ReadResult> {
    return this.answer(r);
  }
  retryRef(key: string): Ref {
    return ref(key);
  }
}

/** The corpus port that stops the Lambda (throws) after some successful corpus puts or deletes. */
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

describe.skipIf(!BUCKET)('the scope run on real S3', () => {
  const s3 = new S3Client({ region: process.env.AWS_REGION ?? 'eu-west-1' });
  let n = 0;

  afterAll(async () => {
    const left = await deleteAllUnder(s3, BUCKET!, PREFIX);
    if (left.length > 0)
      throw new Error(`live-test clean-up of ${PREFIX} left ${left.length} object(s): delete them by hand`);
  }, 300_000);

  /** 1 scope per test, so tests never share a state file. */
  const scopeName = (): string => {
    n += 1;
    return `live/s${n}`;
  };
  const keys = (scope: string, key: string) => ({
    body: `gitlab/${scope}/${key}`,
    meta: `gitlab/${scope}/${key}.metadata.json`,
  });

  interface Call {
    readonly sender: LiveSender;
    readonly info: string[];
    readonly errors: string[];
    run(): Promise<ScopeRunResult>;
  }
  /** 1 call of the real scope run. `later` puts the clock past every earlier owner mark. */
  const call = (
    scope: string,
    adapter: ScopeAdapter,
    options: {
      invocation?: string;
      later?: boolean;
      corpus?: (store: CorpusStore) => CorpusPort;
      sender?: (inner: LiveSender) => LiveSender;
    } = {},
  ): Call => {
    const info: string[] = [];
    const errors: string[] = [];
    const sender = options.sender ? options.sender(liveSender(s3, PREFIX)) : liveSender(s3, PREFIX);
    const store = new CorpusStore(sender, BUCKET!);
    const skew = options.later ? 3_600_000 : 0;
    return {
      sender,
      info,
      errors,
      run: () =>
        runScope(
          {
            source: 'gitlab',
            invocation: options.invocation ?? `call-${randomUUID()}`,
            states: new StateStore(sender, BUCKET!),
            corpus: options.corpus ? options.corpus(store) : store,
            adapter,
            assertOwner: async () => {},
            clock: () => new Date(Date.now() + skew),
            remainingMs: () => 900_000,
            shouldStop: () => false,
            lastGoodSync: async () => null,
            log: { info: (l) => info.push(l), error: (l) => errors.push(l) },
          },
          { scope, owner: OWNER },
        ),
    };
  };

  const stateOf = async (scope: string): Promise<ScopeState> => {
    const stored = await new StateStore(liveSender(s3, PREFIX), BUCKET!).read('gitlab', scope);
    return parseState('gitlab', scope, stored.body!);
  };
  const head = async (key: string): Promise<string | null> =>
    new CorpusStore(liveSender(s3, PREFIX), BUCKET!).head(key);
  const text = async (key: string): Promise<string | null> => {
    const bytes = await new CorpusStore(liveSender(s3, PREFIX), BUCKET!).get(key);
    return bytes === null ? null : new TextDecoder().decode(bytes);
  };
  const deletesOf = (c: Call): number =>
    c.sender.requests.filter((r) => r.command === 'DeleteObjectCommand' || r.command === 'DeleteObjectsCommand').length;
  const corpusPutsOf = (c: Call) =>
    c.sender.requests.filter((r) => r.command === 'PutObjectCommand' && !r.key!.startsWith('ingestion-state/'));

  it('a single-PUT ETag equals singlePutEtag of the same bytes (adopt rule), also for multibyte text', async () => {
    const store = new CorpusStore(liveSender(s3, PREFIX), BUCKET!);
    const samples = ['# plain\n', '# Grüße 日本語 \u{1F600}\n', ''];
    for (const [i, sample] of samples.entries()) {
      const bytes = encode(sample);
      const etag = await store.put(`gitlab/live/etag/d${i}.md`, bytes, { ifNoneMatch: true });
      expect(etag).toBe(singlePutEtag(bytes));
      expect(await store.head(`gitlab/live/etag/d${i}.md`)).toBe(etag);
    }
    fact(
      `singlePutEtag equals the real PutObject and HEAD ETag for ${samples.length} samples (ASCII, multibyte UTF-8, empty)`,
    );
  });

  it('crash between body and metadata file: the next call refetches, adopts the body, writes the metadata file, deletes nothing', async () => {
    const scope = scopeName();
    const k = keys(scope, 'a.md');
    const adapter = () =>
      new Adapter(
        () => delta([ref('a.md')]),
        () => ok('# A', 'blob-a'),
      );
    const first = call(scope, adapter(), { corpus: (store) => new Crashing(store, 1) });
    await expect(first.run()).rejects.toThrow('test crash');

    const crashed = await stateOf(scope);
    expect(crashed.inFlight).toEqual(['a.md']);
    expect(crashed.ownerMark).not.toBeNull();
    expect(await head(k.body)).toBe(singlePutEtag(encode('# A')));
    expect(await head(k.meta)).toBeNull();

    const second = call(scope, adapter(), { later: true });
    expect(await second.run()).toEqual({ status: 'complete', partial: false });
    expect(second.info.filter((l) => l.startsWith(RECOVERED_LOG_TERM))).toHaveLength(1);
    expect(deletesOf(second)).toBe(0);
    expect(corpusPutsOf(second).map((r) => [r.key, r.ifNoneMatch])).toEqual([[k.meta, '*']]); // the body was adopted, not rewritten
    const heads = second.sender.requests.filter((r) => r.command === 'HeadObjectCommand').map((r) => r.key);
    expect(heads).toEqual(expect.arrayContaining([k.body, k.meta]));

    const done = await stateOf(scope);
    expect(done).toMatchObject({ refetch: [], inFlight: [], ownerMark: null, cursor: TARGET });
    expect(done.docs['a.md']).toMatchObject({
      v: 'blob-a',
      body: { etag: await head(k.body) },
      meta: { etag: await head(k.meta) },
    });
    expect(await text(k.meta)).toBe(meta('blob-a'));
    fact(
      `crash after the body put: state had inFlight [a.md]; the recovery call made ${heads.length} HEAD request(s), 1 corpus put (If-None-Match * on the metadata file), 0 deletes; final ETags equal the real HEAD ETags`,
    );
  }, 120_000);

  it('crash after both corpus writes, before the state write: the next call reads 2 equal ETags and writes nothing', async () => {
    const scope = scopeName();
    const k = keys(scope, 'a.md');
    const adapter = () =>
      new Adapter(
        () => delta([ref('a.md')]),
        () => ok('# A', 'blob-a'),
      );
    await expect(call(scope, adapter(), { corpus: (store) => new Crashing(store, 2) }).run()).rejects.toThrow(
      'test crash',
    );
    const bodyEtag = await head(k.body);
    const metaEtag = await head(k.meta);

    const second = call(scope, adapter(), { later: true });
    expect(await second.run()).toEqual({ status: 'complete', partial: false });
    expect(corpusPutsOf(second)).toEqual([]);
    expect(deletesOf(second)).toBe(0);
    expect((await stateOf(scope)).docs['a.md']).toMatchObject({ body: { etag: bodyEtag }, meta: { etag: metaEtag } });
    expect(bodyEtag).toBe(singlePutEtag(encode('# A')));
    fact('crash after both puts: the recovery call adopted both objects with 0 corpus writes and 0 deletes');
  }, 120_000);

  it('crash in a removal batch: the next call lists again and deletes what is left, body first, with real If-Match deletes', async () => {
    const scope = scopeName();
    const k = keys(scope, 'gone.md');
    await call(
      scope,
      new Adapter(
        () => delta([ref('gone.md')]),
        () => ok('# G', 'blob-g'),
      ),
    ).run();
    expect(await head(k.meta)).not.toBeNull();

    const removal = () =>
      new Adapter(
        () => delta([], ['gone.md']),
        () => {
          throw new Error('no read');
        },
      );
    await expect(call(scope, removal(), { corpus: (store) => new Crashing(store, Infinity, 1) }).run()).rejects.toThrow(
      'test crash',
    );
    expect(await head(k.body)).toBeNull();
    expect(await head(k.meta)).not.toBeNull();
    expect((await stateOf(scope)).inFlight).toEqual(['gone.md']);

    const second = call(scope, removal(), { later: true });
    expect(await second.run()).toEqual({ status: 'complete', partial: false });
    expect(await head(k.meta)).toBeNull();
    expect(await stateOf(scope)).toMatchObject({
      docs: {},
      refetch: [],
      inFlight: [],
      ownerMark: null,
      cursor: TARGET,
    });
    fact('crash after the body delete of a removal: the next call deleted the metadata file and emptied docs');
  }, 120_000);

  it('a refused conditional corpus write: CorpusWriteRefused, the object keeps the out-of-band bytes, the state keeps inFlight', async () => {
    const scope = scopeName();
    const k = keys(scope, 'a.md');
    await call(
      scope,
      new Adapter(
        () => delta([ref('a.md')]),
        () => ok('# one', 'blob-1'),
      ),
    ).run();
    const stored = (await stateOf(scope)).docs['a.md']!;
    expect(stored.body.etag).toBe(singlePutEtag(encode('# one')));

    // The object changes after the state read and before the write: the adapter's read runs between them.
    const tampered = encode('# changed out of band');
    const adapter = new Adapter(
      () => delta([ref('a.md')]),
      async () => {
        await s3.send(
          new PutObjectCommand({
            Bucket: BUCKET,
            Key: PREFIX + k.body,
            Body: tampered,
            ContentType: 'text/markdown; charset=utf-8',
          }),
        );
        return ok('# two', 'blob-2');
      },
    );
    const refused = call(scope, adapter);
    const error = await refused.run().catch((e: unknown) => e as Error);
    expect(error).toMatchObject({ name: 'CorpusWriteRefused' });
    const raw = refused.sender.requests.find((r) => r.command === 'PutObjectCommand' && r.key === k.body);
    expect(raw).toMatchObject({ ifMatch: stored.body.etag, outcome: 'PreconditionFailed 412' });

    expect(await text(k.body)).toBe('# changed out of band');
    const after = await stateOf(scope);
    expect(after.inFlight).toEqual(['a.md']);
    expect(after.docs['a.md']).toEqual(stored);

    // The next call refetches the key, sees the changed ETag by HEAD, and overwrites it with the source's bytes.
    const next = call(
      scope,
      new Adapter(
        () => delta([ref('a.md')]),
        () => ok('# two', 'blob-2'),
      ),
      { later: true },
    );
    expect(await next.run()).toEqual({ status: 'complete', partial: false });
    expect(await text(k.body)).toBe('# two');
    expect(await stateOf(scope)).toMatchObject({ inFlight: [], refetch: [], docs: { 'a.md': { v: 'blob-2' } } });
    fact(
      `out-of-band change: the If-Match put answered ${raw!.outcome}; the call threw CorpusWriteRefused; the next call recovered by refetch`,
    );
  }, 120_000);

  it('a lost state-write response: the write is stored, the call fails with ScopeOwned, and the next call carries on', async () => {
    const scope = scopeName();
    const k = keys(scope, 'a.md');
    const adapter = () =>
      new Adapter(
        () => delta([ref('a.md')]),
        () => ok('# A', 'blob-a'),
      );
    const lost = new Error('socket hang up (test: the response of a successful put was lost)');
    const first = call(scope, adapter(), {
      invocation: 'call-lost',
      // The 1st state put (the owner mark) is stored by S3; its answer never reaches the caller.
      sender: (inner) => ({
        requests: inner.requests,
        send: (async (command: unknown) => {
          const out = await inner.send(command as never);
          if (command instanceof PutObjectCommand && command.input.Key!.startsWith('ingestion-state/')) throw lost;
          return out;
        }) as LiveSender['send'],
      }),
    });
    await expect(first.run()).rejects.toMatchObject({ name: 'ScopeOwned' });
    const written = await stateOf(scope);
    expect(written.ownerMark).toMatchObject({ invocation: 'call-lost' });
    expect(await head(k.body)).toBeNull(); // the call wrote nothing more

    // A new invocation inside the owner mark is refused: the live owner mark holds.
    await expect(call(scope, adapter(), { invocation: 'call-early' }).run()).rejects.toMatchObject({
      name: 'ScopeOwned',
    });
    // After the owner mark the next call carries on and finishes.
    const next = call(scope, adapter(), { invocation: 'call-next', later: true });
    expect(await next.run()).toEqual({ status: 'complete', partial: false });
    expect(await stateOf(scope)).toMatchObject({
      ownerMark: null,
      inFlight: [],
      cursor: TARGET,
      docs: { 'a.md': { v: 'blob-a' } },
    });
    expect(await text(k.body)).toBe('# A');
    fact(
      'lost state-write response: the real object held the owner mark of the lost call; an early call got ScopeOwned; a call past the owner mark finished the scope',
    );
  }, 120_000);

  it('the fake S3 answers like S3: the same requests give the same outcomes', async () => {
    const run = async (send: (command: unknown) => Promise<{ ETag?: string }>, key: (name: string) => string) => {
      const outcomes: string[] = [];
      const doing = async (label: string, command: unknown): Promise<string | undefined> => {
        try {
          const out = await send(command);
          outcomes.push(`${label}: ok`);
          return out.ETag;
        } catch (e) {
          const { name, $metadata } = e as { name: string; $metadata?: { httpStatusCode?: number } };
          outcomes.push(`${label}: ${name} ${$metadata?.httpStatusCode}`);
          return undefined;
        }
      };
      const Bucket = BUCKET ?? 'fake';
      const put = (Key: string, text: string, extra: object) =>
        new PutObjectCommand({ Bucket, Key, Body: encode(text), ...extra });
      const k = key('fake-vs-real.md');
      await doing('HEAD missing', new HeadObjectCommand({ Bucket, Key: k }));
      await doing('GET missing', new GetObjectCommand({ Bucket, Key: k }));
      await doing('PUT If-Match on missing', put(k, 'x', { IfMatch: '"00000000000000000000000000000000"' }));
      await doing(
        'DELETE If-Match on missing',
        new DeleteObjectCommand({ Bucket, Key: k, IfMatch: '"00000000000000000000000000000000"' }),
      );
      await doing('DELETE unconditional on missing', new DeleteObjectCommand({ Bucket, Key: k }));
      const first = await doing('PUT If-None-Match new', put(k, 'one', { IfNoneMatch: '*' }));
      await doing('PUT If-None-Match existing', put(k, 'two', { IfNoneMatch: '*' }));
      await doing('PUT If-Match stale', put(k, 'two', { IfMatch: '"00000000000000000000000000000000"' }));
      const second = await doing('PUT If-Match current', put(k, 'two', { IfMatch: first }));
      await doing('DELETE If-Match stale', new DeleteObjectCommand({ Bucket, Key: k, IfMatch: first }));
      await doing('DELETE If-Match current', new DeleteObjectCommand({ Bucket, Key: k, IfMatch: second }));
      await doing('PUT If-Match after delete', put(k, 'three', { IfMatch: second }));
      await doing('PUT If-None-Match after delete', put(k, 'three', { IfNoneMatch: '*' }));
      await doing(
        'DeleteObjects of missing keys',
        new DeleteObjectsCommand({
          Bucket,
          Delete: { Objects: [{ Key: key('no-1') }, { Key: key('no-2') }], Quiet: true },
        }),
      );
      await doing(
        'DeleteObjects of 1,001 keys',
        new DeleteObjectsCommand({
          Bucket,
          Delete: { Objects: Array.from({ length: 1001 }, (_, i) => ({ Key: key(`many/${i}`) })), Quiet: true },
        }),
      );
      return outcomes;
    };
    const fake = new FakeS3();
    const fakeOutcomes = await run(
      (c) => (fake.send as (c: unknown) => Promise<{ ETag?: string }>)(c),
      (name) => name,
    );
    const sender = liveSender(s3, PREFIX);
    const realOutcomes = await run(
      (c) => (sender.send as (c: unknown) => Promise<{ ETag?: string }>)(c),
      (name) => `gitlab/live/fake-vs-real/${name}`,
    );
    expect(realOutcomes).toEqual(fakeOutcomes);
    fact(`fake vs real S3, ${realOutcomes.length} requests: ${realOutcomes.join(' | ')}`);
  }, 120_000);

  it('a 10,000-document state file is written and read, and a call runs at --max-old-space-size=300', async () => {
    const scope = 'live/big';
    const docs: ScopeState['docs'] = Object.fromEntries(
      Array.from({ length: 10_000 }, (_, i) => {
        const id = String(i).padStart(5, '0');
        const hex = (seed: string, size: number) => seed.repeat(Math.ceil(size / seed.length)).slice(0, size);
        return [
          `docs/section-${id.slice(0, 3)}/page-${id}.md`,
          {
            v: hex(id, 40),
            body: { sha: hex(id, 64), etag: `"${hex(id, 32)}"` },
            meta: { sha: hex(`m${id}`, 64), etag: `"${hex(`m${id}`, 32)}"` },
          },
        ];
      }),
    );
    const body = serializeState({ ...emptyState('gitlab', scope), cursor: CURSOR, docs });
    const states = new StateStore(liveSender(s3, PREFIX), BUCKET!);
    const writeStart = performance.now();
    await states.write('gitlab', scope, body, null);
    const writeMs = Math.round(performance.now() - writeStart);
    const readStart = performance.now();
    const read = await states.read('gitlab', scope);
    const parsed = parseState('gitlab', scope, read.body!);
    const readMs = Math.round(performance.now() - readStart);
    const bytes = new TextEncoder().encode(body).length;
    expect(Object.keys(parsed.docs)).toHaveLength(10_000);

    const { stdout } = await promisify(execFile)(
      process.execPath,
      ['--max-old-space-size=300', '--import', 'tsx', join(HERE, 'support/scope-memory-child.ts')],
      {
        env: {
          ...process.env,
          ASK_HIBA_LIVE_BUCKET: BUCKET,
          LIVE_PREFIX: PREFIX,
          LIVE_SCOPE: scope,
          LIVE_CURSOR: JSON.stringify(CURSOR),
        },
        cwd: join(HERE, '../../..'),
        timeout: 240_000,
        maxBuffer: 10_000_000,
      },
    );
    const report = JSON.parse(stdout.trim().split('\n').pop()!) as {
      calls: { name: string; result: ScopeRunResult; ms: number; stateBytes: number; stateWrites: number }[];
      peakHeapUsedMb: number;
      maxRssMb: number;
      heapLimitMb: number;
    };
    expect(report.calls.map((c) => c.result.status)).toEqual(['complete', 'complete']);
    expect(report.calls[0]).toMatchObject({ stateWrites: 0, stateBytes: bytes });
    expect(report.calls[1]!.stateBytes).toBeGreaterThan(bytes);
    const after = await stateOf(scope);
    expect(Object.keys(after.docs)).toHaveLength(10_030);
    fact(
      `state file: 10,000 documents = ${bytes} bytes (${Math.round(bytes / 10_000)} bytes per document); write ${writeMs} ms, read and parse ${readMs} ms (vitest process)`,
    );
    fact(
      `call at --max-old-space-size=300: ${report.calls.map((c) => `${c.name}: ${c.ms} ms, ${c.stateWrites} state write(s), stateBytes ${c.stateBytes}`).join('; ')}; peak heap ${report.peakHeapUsedMb} MB, max RSS ${report.maxRssMb} MB`,
    );
  }, 300_000);
});
