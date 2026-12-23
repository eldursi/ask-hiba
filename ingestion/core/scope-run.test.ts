// Scope run A, ownership and state writes.
// Covers: 1 writer per scope, owner mark and in-flight keys in the state file, and the owner check before every write. The state port is the real `StateStore` over the fake S3,
// so every state write carries the real `If-Match` or `If-None-Match` condition.
import { S3ServiceException } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { CorpusStore } from '../aws/corpus-store.js';
import { StateStore } from '../aws/state-store.js';
import { ListingUnavailable, ScopeOwned, StateCorruptError } from './errors.js';
import type { ListOutcome, ReadResult, Ref, ScopeAdapter } from './scope-adapter.js';
import { runScope, type RunScopeDeps } from './scope-run.js';
import {
  OWNER_MARK_MARGIN_MS,
  RECOVERED_LOG_TERM,
  type ScopeRunResult,
  type StateStorePort,
  type StoredState,
} from './scope-file.js';
import { contentSha } from './formats.js';
import { serializeMetadata } from './metadata.js';
import { LockLost } from './source-record.js';
import {
  emptyState,
  parseState,
  serializeState,
  stateKey,
  type DocRecord,
  type GitlabCursor,
  type ListingStage,
  type ScopeState,
} from './state.js';
import { FakeS3, conditionalConflict, md5Etag, preconditionFailed } from '../tests/support/fake-s3.js';
import { PROJECT_STALE_LOG_TERM, SCOPE_DONE_LOG_TERM, type SyncSource } from '../../contracts/runtime-constants.js';

const SCOPE = 'g/p';
const KEY = stateKey('gitlab', SCOPE);
const OWNER = 'import#2026-12-03T03:00:00Z-ab12';
const START = new Date('2026-12-03T03:00:00Z');
const REMAINING_MS = 900_000;
const EXPIRES = '2026-12-03T03:16:00Z'; // start + 900 s + 60 s
const LAST_SYNC = '2026-12-01T03:00:00Z';
const CURSOR: GitlabCursor = { branch: 'main', sha: 'a'.repeat(40) };
const TARGET: GitlabCursor = { branch: 'main', sha: 'b'.repeat(40) };
const doc = (v: string): DocRecord => ({
  v,
  body: { sha: `s-${v}`, etag: `"b-${v}"` },
  meta: { sha: `m-${v}`, etag: `"m-${v}"` },
});
const state = (patch: Partial<ScopeState> = {}): ScopeState => ({
  ...emptyState('gitlab', SCOPE),
  cursor: CURSOR,
  docs: { 'a.md': doc('blob-a') },
  ...patch,
});
const stage = (next: string, found: [string, string][] = [['a.md', 'blob-a']]): ListingStage => ({
  stage: 'listing',
  kind: 'inventory',
  target: TARGET,
  phase: 'tree',
  next,
  found,
});
const unchanged: ListOutcome = { done: { kind: 'delta', target: CURSOR, refs: [], removals: [] } };
const moved: ListOutcome = { done: { kind: 'delta', target: TARGET, refs: [], removals: [] } };
const ref = (key: string, v: string | null = null): Ref => ({ key, path: key, v });

/** The state port, recording each write attempt (body and the ETag it was conditional on). */
class Recorded implements StateStorePort {
  readonly writes: { state: ScopeState; etag: string | null }[] = [];
  reads = 0;
  constructor(private readonly store: StateStore) {}
  read(source: SyncSource, scope: string): Promise<StoredState> {
    this.reads += 1;
    return this.store.read(source, scope);
  }
  write(source: SyncSource, scope: string, body: string, etag: string | null): Promise<string> {
    this.writes.push({ state: JSON.parse(body) as ScopeState, etag });
    return this.store.write(source, scope, body, etag);
  }
}

/** A source adapter that answers `list` with a script and every `read` with a small document. */
class FakeAdapter implements ScopeAdapter {
  readonly lists: { state: ScopeState; resume: ListingStage | null }[] = [];
  readonly reads: string[] = [];
  constructor(
    private readonly answer: (state: ScopeState, resume: ListingStage | null) => ListOutcome | Promise<ListOutcome>,
  ) {}
  async list(state: ScopeState, _scope: string, resume: ListingStage | null): Promise<ListOutcome> {
    this.lists.push({ state, resume });
    return this.answer(state, resume);
  }
  async read(r: Ref): Promise<ReadResult> {
    this.reads.push(r.key);
    return {
      kind: 'read',
      doc: { body: `text of ${r.key}`, metadata: serializeMetadata({ title: r.key, deprecated: false }) },
      v: r.v ?? 'blob-new',
    };
  }
  retryRef(key: string): Ref {
    return ref(key);
  }
}

interface Call {
  readonly deps: RunScopeDeps;
  readonly states: Recorded;
  readonly adapter: FakeAdapter;
  readonly info: string[];
  readonly errors: string[];
  owner: number;
}

const call = (
  s3: FakeS3,
  answer: ConstructorParameters<typeof FakeAdapter>[0],
  options: {
    invocation?: string;
    now?: Date;
    remainingMs?: number;
    assertOwner?: (n: number) => void;
  } = {},
): Call => {
  const states = new Recorded(new StateStore(s3, 'corpus'));
  const adapter = new FakeAdapter(answer);
  const info: string[] = [];
  const errors: string[] = [];
  const c: Call = { states, adapter, info, errors, owner: 0, deps: undefined as never };
  (c as { deps: RunScopeDeps }).deps = {
    source: 'gitlab',
    invocation: options.invocation ?? 'call-1',
    states,
    adapter,
    corpus: new CorpusStore(s3, 'corpus'),
    assertOwner: async () => {
      c.owner += 1;
      options.assertOwner?.(c.owner);
    },
    clock: () => options.now ?? START,
    remainingMs: () => options.remainingMs ?? REMAINING_MS,
    shouldStop: () => false,
    lastGoodSync: async () => LAST_SYNC,
    log: { info: (l) => info.push(l), error: (l) => errors.push(l) },
  };
  return c;
};

const seed = (s3: FakeS3, s: ScopeState): void => {
  const body = new TextEncoder().encode(serializeState(s));
  s3.objects.set(KEY, { body, etag: md5Etag(body) });
};
const stored = (s3: FakeS3): ScopeState =>
  parseState('gitlab', SCOPE, new TextDecoder().decode(s3.objects.get(KEY)!.body));
const storedBytes = (s3: FakeS3): number => s3.objects.get(KEY)!.body.length;
const run = (c: Call): Promise<ScopeRunResult> => runScope(c.deps, { scope: SCOPE, owner: OWNER });
/** The log lines of a call, without the closing line every call writes. */
const logged = (c: Call): string[] => c.info.filter((l) => !l.startsWith(SCOPE_DONE_LOG_TERM));
const ownerMark = (invocation: string, expiresAt: string) => ({ invocation, expiresAt });
const etagOf = (s: ScopeState): string => md5Etag(new TextEncoder().encode(serializeState(s)));
/** A finished listing with 1 document to fetch: the call takes the owner mark before it writes the batch. */
const withWork: ListOutcome = { done: { kind: 'delta', target: TARGET, refs: [ref('b.md')], removals: [] } };

describe('the fast path: an unchanged scope costs 1 state read and 0 writes', () => {
  it('GitLab form: the head equals the cursor, nothing pending: complete, 0 writes', async () => {
    const s3 = new FakeS3();
    seed(s3, state());
    const c = call(s3, () => unchanged);
    expect(await run(c)).toEqual({ status: 'complete', partial: false });
    expect(c.states.reads).toBe(1);
    expect(s3.puts).toEqual([]);
    expect(c.adapter.lists).toHaveLength(1);
    expect(c.info.at(-1)).toContain(`"stateBytes":${storedBytes(s3)}`);
  });

  it('a held-back document makes the 0-write answer partial', async () => {
    const s3 = new FakeS3();
    seed(
      s3,
      state({
        heldBack: { 'x.md': { v: 'blob-x', reason: 'not-utf8', at: '2026-12-01T03:00:00Z', run: 'import#old' } },
      }),
    );
    expect(await run(call(s3, () => unchanged))).toEqual({ status: 'complete', partial: true });
    expect(s3.puts).toEqual([]);
  });

  it('an expired owner mark of a dead call is left as it is when nothing is to do', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ ownerMark: ownerMark('call-dead', '2026-12-03T02:59:59Z') }));
    expect(await run(call(s3, () => unchanged))).toEqual({ status: 'complete', partial: false });
    expect(s3.puts).toEqual([]);
  });

  it('a finished listing that changes only the state (cursor, unreadable) writes it once, with no owner mark, If-Match on the read ETag', async () => {
    const s3 = new FakeS3();
    const before = state({
      unreadable: { reason: 'HTTP 503', since: '2026-12-02T03:00:00Z', lastGoodSync: LAST_SYNC },
    });
    seed(s3, before);
    const c = call(s3, () => moved);
    expect(await run(c)).toEqual({ status: 'complete', partial: false });
    expect(c.states.writes.map((w) => ({ ownerMark: w.state.ownerMark, etag: w.etag }))).toEqual([
      { ownerMark: null, etag: etagOf(before) },
    ]);
    expect(stored(s3)).toMatchObject({ cursor: TARGET, unreadable: null, ownerMark: null, listing: null });
  });
});

describe('reading the state file', () => {
  it('a missing file is an empty state: the listing sees it and the first write has no ETag', async () => {
    const s3 = new FakeS3();
    const c = call(s3, () => ({ paused: stage('p2') }));
    await run(c);
    expect(c.adapter.lists[0].state).toEqual(emptyState('gitlab', SCOPE));
    expect(c.states.writes[0].etag).toBeNull();
  });

  it('a bad file is StateCorruptError, and nothing is written', async () => {
    const s3 = new FakeS3();
    s3.objects.set(KEY, { body: new TextEncoder().encode('{"source":"gitlab"}'), etag: '"e"' });
    const c = call(s3, () => unchanged);
    await expect(run(c)).rejects.toBeInstanceOf(StateCorruptError);
    expect(s3.puts).toEqual([]);
    expect(c.adapter.lists).toEqual([]);
  });
});

describe('the owner mark', () => {
  it('a live owner mark of another invocation is ScopeOwned: no listing, no write', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ ownerMark: ownerMark('call-other', '2026-12-03T03:00:01Z') }));
    const c = call(s3, () => moved);
    const error = await run(c).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ScopeOwned);
    expect(error).toMatchObject({ name: 'ScopeOwned', source: 'gitlab', scope: SCOPE });
    expect(c.adapter.lists).toEqual([]);
    expect(s3.puts).toEqual([]);
  });

  it('an owner mark that ends exactly now is still live', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ ownerMark: ownerMark('call-other', '2026-12-03T03:00:00Z') }));
    await expect(run(call(s3, () => moved))).rejects.toBeInstanceOf(ScopeOwned);
  });

  it('an owner mark past its expiresAt is taken over', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ ownerMark: ownerMark('call-other', '2026-12-03T02:59:59Z') }));
    const c = call(s3, () => withWork);
    expect(await run(c)).toEqual({ status: 'complete', partial: false });
    expect(c.states.writes[0]).toMatchObject({
      state: { ownerMark: ownerMark('call-1', EXPIRES) },
      etag: etagOf(state({ ownerMark: ownerMark('call-other', '2026-12-03T02:59:59Z') })),
    });
    expect(stored(s3).ownerMark).toBeNull();
  });

  it('an owner mark past its expiresAt is cleared by a call with nothing to fetch, in its 1 state write', async () => {
    const s3 = new FakeS3();
    const before = state({ ownerMark: ownerMark('call-other', '2026-12-03T02:59:59Z') });
    seed(s3, before);
    const c = call(s3, () => moved);
    expect(await run(c)).toEqual({ status: 'complete', partial: false });
    expect(c.states.writes).toEqual([
      { state: expect.objectContaining({ ownerMark: null, cursor: TARGET }), etag: etagOf(before) },
    ]);
    expect(stored(s3).ownerMark).toBeNull();
  });

  it('an owner mark of this same invocation is not foreign', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ ownerMark: ownerMark('call-1', '2026-12-03T03:10:00Z') }));
    expect(await run(call(s3, () => moved))).toEqual({ status: 'complete', partial: false });
  });

  it('expiresAt is the call start plus the remaining time plus 60 s, in whole seconds, rounded up, with a Z', async () => {
    const s3 = new FakeS3();
    seed(s3, state());
    const c = call(s3, () => withWork, { remainingMs: 899_001 });
    await run(c);
    expect(OWNER_MARK_MARGIN_MS).toBe(60_000);
    expect(c.states.writes[0].state.ownerMark).toEqual(ownerMark('call-1', EXPIRES));
  });

  it('the first write of a new scope is If-None-Match (no ETag), every later write If-Match on the previous ETag', async () => {
    const s3 = new FakeS3();
    const c = call(s3, () => withWork);
    await run(c);
    expect(c.states.writes.length).toBeGreaterThan(1);
    expect(c.states.writes.map((w) => w.etag)).toEqual([
      null,
      ...c.states.writes.slice(0, -1).map((w) => etagOf(w.state)),
    ]);
    const statePuts = s3.puts.filter((p) => p.Key === KEY);
    expect(statePuts[0]).toMatchObject({ IfNoneMatch: '*', IfMatch: undefined });
    expect(statePuts[1]).toMatchObject({ IfNoneMatch: undefined, IfMatch: etagOf(c.states.writes[0].state) });
  });

  it('a pause on a new scope is 1 If-None-Match write with no owner mark', async () => {
    const s3 = new FakeS3();
    const c = call(s3, () => ({ paused: stage('p2') }));
    expect(await run(c)).toEqual({ status: 'more' });
    expect(c.states.writes).toEqual([
      { state: expect.objectContaining({ ownerMark: null, listing: stage('p2') }), etag: null },
    ]);
    expect(s3.puts).toHaveLength(1);
    expect(s3.puts[0]).toMatchObject({ IfNoneMatch: '*', IfMatch: undefined });
  });

  it.each([
    ['complete', moved, { status: 'complete', partial: false }],
    ['more', { paused: stage('p2') } as ListOutcome, { status: 'more' }],
    ['retry', { wait: 120, saved: stage('p2') } as ListOutcome, { status: 'retry', retryAfterSeconds: 120 }],
  ])('a call clears its own owner mark on a normal exit: %s', async (_name, outcome, result) => {
    const s3 = new FakeS3();
    seed(s3, state({ inFlight: ['a.md'] })); // in-flight keys: the owner mark comes before the listing
    const c = call(s3, () => outcome);
    expect(await run(c)).toEqual(result);
    expect(c.states.writes[0].state.ownerMark).toEqual(ownerMark('call-1', EXPIRES));
    expect(c.states.writes.at(-1)!.state.ownerMark).toBeNull();
    expect(stored(s3).ownerMark).toBeNull();
  });

  it('a call clears its own owner mark on a normal exit: failed (ListingUnavailable)', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ inFlight: ['a.md'] }));
    const c = call(s3, () => {
      throw new ListingUnavailable('HTTP 503');
    });
    expect(await run(c)).toEqual({ status: 'failed', error: 'ListingUnavailable' });
    expect(c.states.writes[0].state.ownerMark).toEqual(ownerMark('call-1', EXPIRES));
    expect(stored(s3).ownerMark).toBeNull();
  });
});

describe('the ETag chain fences a scope', () => {
  it('an old invocation that writes after a takeover fails with ScopeOwned and writes nothing else', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ inFlight: ['a.md'] }));
    let entered!: () => void;
    const inside = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let go!: () => void;
    const gate = new Promise<void>((resolve) => {
      go = resolve;
    });
    // Call A takes the owner mark (in-flight keys), then stalls in its listing past its own expiresAt.
    const a = call(
      s3,
      async () => {
        entered();
        await gate;
        return { paused: stage('a-2') };
      },
      { invocation: 'call-A' },
    );
    const pending = run(a).catch((e: unknown) => e);
    await inside;
    expect(stored(s3).ownerMark).toEqual(ownerMark('call-A', EXPIRES));
    // Call B starts after A's owner mark ended and pauses: its 1 write, with no owner mark, replaces A's owner mark.
    const b = call(s3, () => ({ paused: stage('b-2') }), {
      invocation: 'call-B',
      now: new Date('2026-12-03T03:16:01Z'),
    });
    expect(await run(b)).toEqual({ status: 'more' });
    expect(b.states.writes).toHaveLength(1);
    expect(b.states.writes[0].state.ownerMark).toBeNull();
    const putsBefore = s3.puts.length;
    go();
    const error = await pending;
    expect(error).toBeInstanceOf(ScopeOwned);
    expect(s3.puts.length).toBe(putsBefore + 1); // the 1 refused attempt, nothing after it
    expect(a.states.writes).toHaveLength(2);
    expect(stored(s3)).toMatchObject({ ownerMark: null, listing: stage('b-2') });
  });

  it.each([
    ['412 PreconditionFailed', preconditionFailed()],
    ['409 ConditionalRequestConflict', conditionalConflict()],
  ])('a state write refused by a concurrent writer (%s) is ScopeOwned', async (_name, refusal) => {
    const s3 = new FakeS3();
    seed(s3, state());
    s3.failNextWrite = refusal;
    const c = call(s3, () => moved);
    const error = await run(c).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ScopeOwned);
    expect((error as ScopeOwned).cause).toMatchObject({ name: 'StateConflict' });
    expect(s3.puts).toHaveLength(1);
    expect(stored(s3)).toEqual(state());
  });

  it('a lost answer to a state write stops the call with ScopeOwned; the next call reads the stored file and carries on', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ inFlight: ['a.md'] }));
    const lost = new S3ServiceException({
      name: 'InternalError',
      $fault: 'server',
      $metadata: { httpStatusCode: 500 },
      message: 'lost',
    });
    // The owner mark write lands; the answer to the next write (save the listing, clear the owner mark) is lost.
    const a = call(
      s3,
      () => {
        s3.loseNextWriteResponse = lost;
        return { paused: stage('a-2') };
      },
      { invocation: 'call-A' },
    );
    const error = await run(a).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ScopeOwned);
    expect((error as ScopeOwned).cause).toBe(lost);
    expect(a.states.writes).toHaveLength(2);
    expect(stored(s3)).toMatchObject({ ownerMark: null, listing: stage('a-2'), refetch: ['a.md'], inFlight: [] });
    // The next call resumes the stored listing: nothing is listed or written twice.
    const b = call(s3, () => moved, { invocation: 'call-B' });
    expect(await run(b)).toEqual({ status: 'complete', partial: false });
    expect(b.adapter.lists[0].resume).toEqual(stage('a-2'));
    expect(b.info.filter((l) => l.startsWith(RECOVERED_LOG_TERM))).toEqual([]);
    expect(b.states.writes).toHaveLength(1);
    expect(s3.puts).toHaveLength(3);
  });

  it('a lost answer to the owner mark write: the next call sees the owner mark until it expires, then takes over and recovers', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ inFlight: ['a.md'] }));
    s3.loseNextWriteResponse = new S3ServiceException({
      name: 'InternalError',
      $fault: 'server',
      $metadata: { httpStatusCode: 500 },
      message: 'lost',
    });
    const a = call(s3, () => moved, { invocation: 'call-A' });
    await expect(run(a)).rejects.toBeInstanceOf(ScopeOwned);
    expect(a.adapter.lists).toEqual([]);
    await expect(run(call(s3, () => moved, { invocation: 'call-B' }))).rejects.toBeInstanceOf(ScopeOwned);
    const c = call(s3, () => moved, { invocation: 'call-C', now: new Date('2026-12-03T03:16:01Z') });
    expect(await run(c)).toEqual({ status: 'complete', partial: false });
    expect(stored(s3)).toMatchObject({ ownerMark: null, refetch: ['a.md'], inFlight: [] });
  });
});

describe('the source lock is checked before every state write (importer side)', () => {
  it('assertOwner throwing LockLost at the start stops the call before it reads or writes', async () => {
    const s3 = new FakeS3();
    seed(s3, state());
    const c = call(s3, () => moved, {
      assertOwner: () => {
        throw new LockLost('lost');
      },
    });
    await expect(run(c)).rejects.toBeInstanceOf(LockLost);
    expect(c.states.reads).toBe(0);
    expect(s3.puts).toEqual([]);
  });

  it('assertOwner throwing LockLost after the listing stops the call before its state write', async () => {
    const s3 = new FakeS3();
    seed(s3, state());
    const c = call(s3, () => moved, {
      assertOwner: (n) => {
        if (n > 1) throw new LockLost('drained');
      },
    });
    await expect(run(c)).rejects.toBeInstanceOf(LockLost);
    expect(c.adapter.lists).toHaveLength(1);
    expect(s3.puts).toEqual([]);
  });

  it('assertOwner throwing LockLost before the last write leaves the owner mark to expire and writes nothing', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ inFlight: ['a.md'] })); // in-flight keys: the owner mark comes before the listing
    const c = call(s3, () => ({ paused: stage('p2') }), {
      assertOwner: (n) => {
        if (n > 2) throw new LockLost('expired');
      },
    });
    await expect(run(c)).rejects.toBeInstanceOf(LockLost);
    expect(s3.puts).toHaveLength(1);
    expect(stored(s3).ownerMark).toEqual(ownerMark('call-1', EXPIRES));
  });
});

describe('listing outcomes', () => {
  it('a pause saves the listing and clears the owner mark (more); the next call resumes it', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ docs: { 'a.md': doc('blob-a'), 'b.md': doc('blob-b') } }));
    const first = call(s3, () => ({ paused: stage('p2') }));
    expect(await run(first)).toEqual({ status: 'more' });
    expect(first.adapter.lists[0].resume).toBeNull();
    // A paused listing removes nothing: b.md is not in the saved `found`, and stays.
    expect(stored(s3)).toMatchObject({ listing: stage('p2'), ownerMark: null, cursor: CURSOR });
    expect(Object.keys(stored(s3).docs)).toEqual(['a.md', 'b.md']);
    const second = call(s3, () => moved, { invocation: 'call-2' });
    expect(await run(second)).toEqual({ status: 'complete', partial: false });
    expect(second.adapter.lists[0].resume).toEqual(stage('p2'));
    expect(stored(s3)).toMatchObject({ listing: null, cursor: TARGET, ownerMark: null });
  });

  it('a wait for a source Retry-After (WaitRequired 120) saves the listing and returns retry with 120', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ listing: stage('p2') }));
    const c = call(s3, () => ({ wait: 120, saved: stage('p3') }));
    expect(await run(c)).toEqual({ status: 'retry', retryAfterSeconds: 120 });
    expect(c.adapter.lists[0].resume).toEqual(stage('p2'));
    expect(stored(s3)).toMatchObject({
      listing: stage('p3'),
      ownerMark: null,
      cursor: CURSOR,
      docs: { 'a.md': doc('blob-a') },
    });
  });

  it('ListingUnavailable keeps docs, heldBack, cursor and the saved listing, records unreadable and logs PROJECT_STALE', async () => {
    const s3 = new FakeS3();
    const heldBack = {
      'x.md': { v: 'blob-x', reason: 'not-utf8' as const, at: '2026-12-01T03:00:00Z', run: 'import#old' },
    };
    const failures = { 'f.md': { v: 'blob-f', count: 1, run: 'import#old' } };
    const before = state({ heldBack, failures, listing: stage('p2') });
    seed(s3, before);
    const c = call(s3, () => {
      throw new ListingUnavailable('HTTP 503 after retries');
    });
    expect(await run(c)).toEqual({ status: 'failed', error: 'ListingUnavailable' });
    expect(stored(s3)).toEqual({
      ...before,
      unreadable: { reason: 'HTTP 503 after retries', since: '2026-12-03T03:00:00Z', lastGoodSync: LAST_SYNC },
    });
    expect(c.errors).toEqual([
      `${PROJECT_STALE_LOG_TERM} ${JSON.stringify({ source: 'gitlab', projectOrSpace: SCOPE, reason: 'HTTP 503 after retries', lastGoodSync: LAST_SYNC })}`,
    ]);
  });

  it('a second failed listing keeps the first `since` and lastGoodSync', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ unreadable: { reason: 'HTTP 503', since: '2026-12-02T03:00:00Z', lastGoodSync: null } }));
    const c = call(s3, () => {
      throw new ListingUnavailable('HTTP 502');
    });
    expect(await run(c)).toEqual({ status: 'failed', error: 'ListingUnavailable' });
    expect(stored(s3).unreadable).toEqual({ reason: 'HTTP 502', since: '2026-12-02T03:00:00Z', lastGoodSync: null });
  });

  it('a last good sync of "never" is recorded as null', async () => {
    const s3 = new FakeS3();
    const c = call(s3, () => {
      throw new ListingUnavailable('HTTP 404');
    });
    (c.deps as { lastGoodSync: () => Promise<string | null> }).lastGoodSync = async () => null;
    await run(c);
    expect(stored(s3).unreadable).toEqual({ reason: 'HTTP 404', since: '2026-12-03T03:00:00Z', lastGoodSync: null });
  });

  it('any other listing error ends the call as an error, and the owner mark stays until it expires', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ inFlight: ['a.md'] }));
    const c = call(s3, () => {
      throw new TypeError('bug');
    });
    await expect(run(c)).rejects.toBeInstanceOf(TypeError);
    expect(stored(s3).ownerMark).toEqual(ownerMark('call-1', EXPIRES));
  });
});

describe('recovery in the owner mark write', () => {
  it('the owner mark write moves inFlight to refetch, logs ASK_HIBA_INGEST_RECOVERED, and comes before the listing', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ refetch: ['z.md'], inFlight: ['a.md', 'b.md', 'z.md'] }));
    const c = call(s3, () => ({ paused: stage('p2') }));
    await run(c);
    expect(c.states.writes[0].state).toMatchObject({
      ownerMark: ownerMark('call-1', EXPIRES),
      inFlight: [],
      refetch: ['z.md', 'a.md', 'b.md'],
    });
    expect(c.adapter.lists[0].state).toMatchObject({ inFlight: [], refetch: ['z.md', 'a.md', 'b.md'] });
    expect(logged(c)).toEqual([
      `${RECOVERED_LOG_TERM} ${JSON.stringify({ source: 'gitlab', projectOrSpace: SCOPE, refetch: ['a.md', 'b.md', 'z.md'] })}`,
    ]);
  });

  it('an owner mark write with no in-flight keys logs nothing', async () => {
    const s3 = new FakeS3();
    seed(s3, state());
    const c = call(s3, () => withWork);
    await run(c);
    expect(c.states.writes[0].state.ownerMark).toEqual(ownerMark('call-1', EXPIRES));
    expect(logged(c).filter((l) => l.startsWith(RECOVERED_LOG_TERM))).toEqual([]);
  });
});

describe('the owner mark is held and the listing is reused', () => {
  it('the listing comes first, then the owner mark; the same listing is planned, and the removal is written with the first batch', async () => {
    const s3 = new FakeS3();
    const heldBack = {
      'r.md': { v: 'commit:c', reason: 'unread-3-runs' as const, at: '2026-12-01T03:00:00Z', run: 'import#old' },
    };
    const storedDoc = (key: string, v: string): DocRecord => {
      const [body, metadata] = [`old ${key}`, serializeMetadata({ title: key, deprecated: false })].map((t) =>
        new TextEncoder().encode(t),
      );
      s3.objects.set(`gitlab/${SCOPE}/${key}`, { body: body!, etag: md5Etag(body!) });
      s3.objects.set(`gitlab/${SCOPE}/${key}.metadata.json`, { body: metadata!, etag: md5Etag(metadata!) });
      return {
        v,
        body: { sha: contentSha(`old ${key}`), etag: md5Etag(body!) },
        meta: { sha: contentSha(new TextDecoder().decode(metadata!)), etag: md5Etag(metadata!) },
      };
    };
    const before = state({
      docs: { 'a.md': storedDoc('a.md', 'blob-a'), 'gone.md': storedDoc('gone.md', 'blob-g') },
      heldBack,
    });
    seed(s3, before);
    const c = call(s3, () => ({
      done: {
        kind: 'inventory',
        target: TARGET,
        refs: [ref('a.md', 'blob-a2'), ref('r.md', 'blob-r')],
        removals: ['gone.md'],
      },
    }));
    expect(await run(c)).toEqual({ status: 'complete', partial: false });
    expect(c.adapter.lists).toHaveLength(1);
    expect(c.states.writes[0].state).toEqual({ ...before, ownerMark: ownerMark('call-1', EXPIRES) }); // removals not written yet
    expect(c.adapter.reads).toEqual(['a.md', 'r.md']);
    expect(Object.keys(stored(s3).docs)).toEqual(['a.md', 'r.md']);
    expect(s3.objects.has(`gitlab/${SCOPE}/gone.md`)).toBe(false);
    expect(stored(s3)).toMatchObject({ cursor: TARGET, heldBack: {}, ownerMark: null, listing: null });
  });

  it('due held-back retries that no ref names become pending refs built by the adapter', async () => {
    const s3 = new FakeS3();
    const heldBack = {
      'r.md': { v: 'commit:c', reason: 'unread-3-runs' as const, at: '2026-12-01T03:00:00Z', run: 'import#old' },
    };
    seed(
      s3,
      state({ heldBack, unreadable: { reason: 'HTTP 503', since: '2026-12-02T03:00:00Z', lastGoodSync: null } }),
    );
    const c = call(s3, () => unchanged);
    expect(await run(c)).toEqual({ status: 'complete', partial: false });
    expect(c.adapter.reads).toEqual(['r.md']);
    expect(stored(s3)).toMatchObject({ unreadable: null, heldBack: {} }); // a finished listing clears unreadable
  });

  it('a call with in-flight keys and work takes the owner mark once, before the listing', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ inFlight: ['a.md'] }));
    const c = call(s3, (s) => ({
      done: { kind: 'inventory', target: TARGET, refs: s.refetch.map((key) => ref(key, 'blob-a')), removals: [] },
    }));
    expect(await run(c)).toEqual({ status: 'complete', partial: false });
    expect(c.states.writes[0].state).toMatchObject({
      ownerMark: ownerMark('call-1', EXPIRES),
      refetch: ['a.md'],
      inFlight: [],
    });
    expect(
      c.states.writes.filter(
        (w) =>
          w.state.inFlight.length === 0 &&
          w.state.ownerMark !== null &&
          w.etag === md5Etag(new TextEncoder().encode(serializeState(state({ inFlight: ['a.md'] })))),
      ),
    ).toHaveLength(1);
    expect(c.adapter.reads).toEqual(['a.md']);
    expect(stored(s3)).toMatchObject({ ownerMark: null, refetch: [], inFlight: [] });
  });

  it('a saved fetching stage with in-flight keys: 1 owner mark write recovers them, no listing', async () => {
    const s3 = new FakeS3();
    const fetching = {
      stage: 'fetching' as const,
      kind: 'inventory' as const,
      target: TARGET,
      pending: [ref('a.md', 'blob-a2')],
    };
    seed(s3, state({ listing: fetching, inFlight: ['a.md'] }));
    const c = call(s3, () => moved);
    expect(await run(c)).toEqual({ status: 'complete', partial: false });
    expect(c.adapter.lists).toEqual([]);
    expect(c.states.writes[0].state).toMatchObject({ refetch: ['a.md'], inFlight: [], listing: fetching });
    expect(logged(c)).toHaveLength(1);
  });

  it('a saved fetching stage is resumed without a listing', async () => {
    const s3 = new FakeS3();
    const fetching = { stage: 'fetching' as const, kind: 'delta' as const, target: TARGET, pending: [ref('n.md')] };
    seed(s3, state({ listing: fetching }));
    const c = call(s3, () => moved);
    expect(await run(c)).toEqual({ status: 'complete', partial: false });
    expect(c.adapter.lists).toEqual([]);
    expect(c.adapter.reads).toEqual(['n.md']);
    expect(c.states.writes[0].state.ownerMark).toEqual(ownerMark('call-1', EXPIRES));
    expect(stored(s3)).toMatchObject({ cursor: TARGET, ownerMark: null, listing: null });
  });
});
