// Scope run A, ownership and state writes.
// Covers: 1 writer per scope, lease and in-flight keys in the state file, and the owner check before every write. The state port is the real `StateStore` over the fake S3,
// so every state write carries the real `If-Match` or `If-None-Match` condition.
import { S3ServiceException } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { StateStore } from '../aws/state-store.js';
import { ListingUnavailable, ScopeOwned, StateCorruptError } from '../core/errors.js';
import type { ListOutcome, Ref, ScopeAdapter } from '../core/scope-adapter.js';
import {
  LEASE_MARGIN_MS, RECOVERED_LOG_EVENT, openScope, releaseLease, saveState, startScope, takeLease,
  type ScopeRunDeps, type Started, type StateStorePort, type StoredState,
} from '../core/scope-run.js';
import { LockLost } from '../core/source-record.js';
import {
  emptyState, parseState, serializeState, stateKey,
  type DocRecord, type GitlabCursor, type ListingStage, type ScopeState,
} from '../core/state.js';
import { FakeS3, conditionalConflict, md5Etag, preconditionFailed } from './support/fake-s3.js';
import { LISTING_FAILED_LOG_EVENT, type SyncSource } from '../../contracts/runtime-constants.js';

const SCOPE = 'g/p';
const KEY = stateKey('gitlab', SCOPE);
const OWNER = 'import#2026-12-03T03:00:00Z-ab12';
const START = new Date('2026-12-03T03:00:00Z');
const REMAINING_MS = 900_000;
const EXPIRES = '2026-12-03T03:16:00Z'; // start + 900 s + 60 s
const LAST_SYNC = '2026-12-01T03:00:00Z';
const CURSOR: GitlabCursor = { branch: 'main', sha: 'a'.repeat(40) };
const TARGET: GitlabCursor = { branch: 'main', sha: 'b'.repeat(40) };
const doc = (v: string): DocRecord => ({ v, body: { sha: `s-${v}`, etag: `"b-${v}"` }, meta: { sha: `m-${v}`, etag: `"m-${v}"` } });
const state = (patch: Partial<ScopeState> = {}): ScopeState => ({ ...emptyState('gitlab', SCOPE), cursor: CURSOR, docs: { 'a.md': doc('blob-a') }, ...patch });
const stage = (next: string, found: [string, string][] = [['a.md', 'blob-a']]): ListingStage =>
  ({ stage: 'listing', kind: 'inventory', target: TARGET, phase: 'tree', next, found });
const unchanged: ListOutcome = { done: { kind: 'delta', target: CURSOR, refs: [], removals: [] } };
const moved: ListOutcome = { done: { kind: 'delta', target: TARGET, refs: [], removals: [] } };
const ref = (key: string, v: string | null = null): Ref => ({ key, path: key, v });

/** The state port, recording each write attempt (body and the ETag it was conditional on). */
class Recorded implements StateStorePort {
  readonly writes: { state: ScopeState; etag: string | null }[] = [];
  reads = 0;
  constructor(private readonly store: StateStore) {}
  read(source: SyncSource, scope: string): Promise<StoredState> { this.reads += 1; return this.store.read(source, scope); }
  write(source: SyncSource, scope: string, body: string, etag: string | null): Promise<string> {
    this.writes.push({ state: JSON.parse(body) as ScopeState, etag });
    return this.store.write(source, scope, body, etag);
  }
}

/** A source adapter that answers `list` with a script; `read` is not used here. */
class FakeAdapter implements ScopeAdapter {
  readonly lists: { state: ScopeState; resume: ListingStage | null }[] = [];
  constructor(private readonly answer: (state: ScopeState, resume: ListingStage | null) => ListOutcome | Promise<ListOutcome>) {}
  async list(state: ScopeState, _scope: string, resume: ListingStage | null): Promise<ListOutcome> {
    this.lists.push({ state, resume });
    return this.answer(state, resume);
  }
  async read(): Promise<never> { throw new Error('read is not used here'); }
  retryRef(key: string): Ref { return ref(key); }
}

interface Call {
  readonly deps: ScopeRunDeps; readonly states: Recorded; readonly adapter: FakeAdapter
  readonly info: string[]; readonly errors: string[]; owner: number
}

function call(s3: FakeS3, answer: ConstructorParameters<typeof FakeAdapter>[0], options: {
  invocation?: string; now?: Date; remainingMs?: number; assertOwner?: (n: number) => void
} = {}): Call {
  const states = new Recorded(new StateStore(s3, 'corpus'));
  const adapter = new FakeAdapter(answer);
  const info: string[] = [];
  const errors: string[] = [];
  const c: Call = { states, adapter, info, errors, owner: 0, deps: undefined as never };
  (c as { deps: ScopeRunDeps }).deps = {
    source: 'gitlab', invocation: options.invocation ?? 'call-1', states, adapter,
    assertOwner: async () => { c.owner += 1; options.assertOwner?.(c.owner); },
    clock: () => options.now ?? START, remainingMs: () => options.remainingMs ?? REMAINING_MS, shouldStop: () => false,
    lastGoodSync: async () => LAST_SYNC, log: { info: (l) => info.push(l), error: (l) => errors.push(l) },
  };
  return c;
}

const seed = (s3: FakeS3, s: ScopeState): void => {
  const body = new TextEncoder().encode(serializeState(s));
  s3.objects.set(KEY, { body, etag: md5Etag(body) });
};
const stored = (s3: FakeS3): ScopeState => parseState('gitlab', SCOPE, new TextDecoder().decode(s3.objects.get(KEY)!.body));
const storedBytes = (s3: FakeS3): number => s3.objects.get(KEY)!.body.length;
const run = (c: Call): Promise<Started> => startScope(c.deps, { scope: SCOPE, owner: OWNER });
const resultOf = (started: Started) => {
  if (!('result' in started)) throw new Error('expected a result, got work');
  return started.result;
};
const lease = (invocation: string, expiresAt: string) => ({ invocation, expiresAt });

describe('the fast path: an unchanged scope costs 1 state read and 0 writes', () => {
  it('GitLab form: the head equals the cursor, nothing pending: complete, 0 writes', async () => {
    const s3 = new FakeS3();
    seed(s3, state());
    const c = call(s3, () => unchanged);
    const started = await run(c);
    expect(resultOf(started)).toEqual({ status: 'complete', partial: false });
    expect(c.states.reads).toBe(1);
    expect(s3.puts).toEqual([]);
    expect(c.adapter.lists).toHaveLength(1);
    expect(started).toMatchObject({ stateBytes: storedBytes(s3) });
  });

  it('a held-back document makes the 0-write answer partial', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ heldBack: { 'x.md': { v: 'blob-x', reason: 'not-utf8', at: '2026-12-01T03:00:00Z', run: 'import#old' } } }));
    expect(resultOf(await run(call(s3, () => unchanged)))).toEqual({ status: 'complete', partial: true });
    expect(s3.puts).toEqual([]);
  });

  it('an expired lease of a dead call is left as it is when nothing is to do', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ lease: lease('call-dead', '2026-12-03T02:59:59Z') }));
    expect(resultOf(await run(call(s3, () => unchanged)))).toEqual({ status: 'complete', partial: false });
    expect(s3.puts).toEqual([]);
  });

  it('a finished listing that changes only the state (cursor, unreadable) writes the lease, then clears it', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ unreadable: { reason: 'HTTP 503', since: '2026-12-02T03:00:00Z', lastGoodSync: LAST_SYNC } }));
    const c = call(s3, () => moved);
    expect(resultOf(await run(c))).toEqual({ status: 'complete', partial: false });
    expect(c.states.writes.map((w) => w.state.lease)).toEqual([lease('call-1', EXPIRES), null]);
    expect(stored(s3)).toMatchObject({ cursor: TARGET, unreadable: null, lease: null, listing: null });
  });
});

describe('openScope: read the state with its ETag', () => {
  it('a missing file is an empty state with no ETag', async () => {
    const file = await openScope(call(new FakeS3(), () => unchanged).deps, SCOPE);
    expect(file).toMatchObject({ scope: SCOPE, state: emptyState('gitlab', SCOPE), etag: null, bytes: 0, leased: false });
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

describe('the lease', () => {
  it('a live lease of another invocation is ScopeOwned: no listing, no write', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ lease: lease('call-other', '2026-12-03T03:00:01Z') }));
    const c = call(s3, () => moved);
    const error = await run(c).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ScopeOwned);
    expect(error).toMatchObject({ name: 'ScopeOwned', source: 'gitlab', scope: SCOPE });
    expect(c.adapter.lists).toEqual([]);
    expect(s3.puts).toEqual([]);
  });

  it('a lease that ends exactly now is still live', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ lease: lease('call-other', '2026-12-03T03:00:00Z') }));
    await expect(run(call(s3, () => moved))).rejects.toBeInstanceOf(ScopeOwned);
  });

  it('a lease past its expiresAt is taken over', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ lease: lease('call-other', '2026-12-03T02:59:59Z') }));
    const c = call(s3, () => moved);
    expect(resultOf(await run(c))).toEqual({ status: 'complete', partial: false });
    expect(c.states.writes[0]).toMatchObject({ state: { lease: lease('call-1', EXPIRES) }, etag: md5Etag(new TextEncoder().encode(serializeState(state({ lease: lease('call-other', '2026-12-03T02:59:59Z') })))) });
    expect(stored(s3).lease).toBeNull();
  });

  it('a lease of this same invocation is not foreign', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ lease: lease('call-1', '2026-12-03T03:10:00Z') }));
    expect(resultOf(await run(call(s3, () => moved)))).toEqual({ status: 'complete', partial: false });
  });

  it('expiresAt is the call start plus the remaining time plus 60 s, in whole seconds, rounded up, with a Z', async () => {
    const s3 = new FakeS3();
    seed(s3, state());
    const c = call(s3, () => moved, { remainingMs: 899_001 });
    await run(c);
    expect(LEASE_MARGIN_MS).toBe(60_000);
    expect(c.states.writes[0].state.lease).toEqual(lease('call-1', EXPIRES));
  });

  it('the first write of a new scope is If-None-Match (no ETag), every later write If-Match on the previous ETag', async () => {
    const s3 = new FakeS3();
    const c = call(s3, () => ({ paused: stage('p2') }));
    await run(c);
    const etagOf = (s: ScopeState): string => md5Etag(new TextEncoder().encode(serializeState(s)));
    expect(c.states.writes.map((w) => w.etag)).toEqual([null, etagOf(c.states.writes[0].state)]);
    expect(s3.puts[0]).toMatchObject({ IfNoneMatch: '*', IfMatch: undefined });
    expect(s3.puts[1]).toMatchObject({ IfNoneMatch: undefined, IfMatch: etagOf(c.states.writes[0].state) });
  });

  it.each([
    ['complete', moved, { status: 'complete', partial: false }],
    ['more', { paused: stage('p2') } as ListOutcome, { status: 'more' }],
    ['retry', { wait: 120, saved: stage('p2') } as ListOutcome, { status: 'retry', retryAfterSeconds: 120 }],
  ])('a call clears its own lease on a normal exit: %s', async (_name, outcome, result) => {
    const s3 = new FakeS3();
    seed(s3, state({ inFlight: ['a.md'] })); // in-flight keys: the lease comes before the listing
    const c = call(s3, () => outcome);
    expect(resultOf(await run(c))).toEqual(result);
    expect(c.states.writes[0].state.lease).toEqual(lease('call-1', EXPIRES));
    expect(c.states.writes.at(-1)!.state.lease).toBeNull();
    expect(stored(s3).lease).toBeNull();
  });

  it('a call clears its own lease on a normal exit: failed (ListingUnavailable)', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ inFlight: ['a.md'] }));
    const c = call(s3, () => { throw new ListingUnavailable('HTTP 503'); });
    expect(resultOf(await run(c))).toEqual({ status: 'failed', error: 'ListingUnavailable' });
    expect(c.states.writes[0].state.lease).toEqual(lease('call-1', EXPIRES));
    expect(stored(s3).lease).toBeNull();
  });
});

describe('the ETag chain fences a scope', () => {
  it('an old invocation that writes after a takeover fails with ScopeOwned and writes nothing else', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ inFlight: ['a.md'] }));
    let entered!: () => void;
    const inside = new Promise<void>((resolve) => { entered = resolve; });
    let go!: () => void;
    const gate = new Promise<void>((resolve) => { go = resolve; });
    // Call A takes the lease (in-flight keys), then stalls in its listing past its own expiresAt.
    const a = call(s3, async () => { entered(); await gate; return { paused: stage('a-2') }; }, { invocation: 'call-A' });
    const pending = run(a).catch((e: unknown) => e);
    await inside;
    expect(stored(s3).lease).toEqual(lease('call-A', EXPIRES));
    // Call B starts after A's lease ended: it takes over (its lease write succeeds) and pauses.
    const b = call(s3, () => ({ paused: stage('b-2') }), { invocation: 'call-B', now: new Date('2026-12-03T03:16:01Z') });
    expect(resultOf(await run(b))).toEqual({ status: 'more' });
    expect(b.states.writes[0].state.lease).toEqual(lease('call-B', '2026-12-03T03:32:01Z'));
    const putsBefore = s3.puts.length;
    go();
    const error = await pending;
    expect(error).toBeInstanceOf(ScopeOwned);
    expect(s3.puts.length).toBe(putsBefore + 1); // the 1 refused attempt, nothing after it
    expect(a.states.writes).toHaveLength(2);
    expect(stored(s3)).toMatchObject({ lease: null, listing: stage('b-2') });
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
    const lost = new S3ServiceException({ name: 'InternalError', $fault: 'server', $metadata: { httpStatusCode: 500 }, message: 'lost' });
    // The lease write lands; the answer to the next write (save the listing, clear the lease) is lost.
    const a = call(s3, () => { s3.loseNextWriteResponse = lost; return { paused: stage('a-2') }; }, { invocation: 'call-A' });
    const error = await run(a).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ScopeOwned);
    expect((error as ScopeOwned).cause).toBe(lost);
    expect(a.states.writes).toHaveLength(2);
    expect(stored(s3)).toMatchObject({ lease: null, listing: stage('a-2'), refetch: ['a.md'], inFlight: [] });
    // The next call resumes the stored listing: nothing is listed or written twice.
    const b = call(s3, () => moved, { invocation: 'call-B' });
    expect(resultOf(await run(b))).toEqual({ status: 'complete', partial: false });
    expect(b.adapter.lists[0].resume).toEqual(stage('a-2'));
    expect(b.info.filter((l) => l.startsWith(RECOVERED_LOG_EVENT))).toEqual([]);
    expect(s3.puts).toHaveLength(4);
  });

  it('a lost answer to the lease write: the next call sees the lease until it expires, then takes over and recovers', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ inFlight: ['a.md'] }));
    s3.loseNextWriteResponse = new S3ServiceException({ name: 'InternalError', $fault: 'server', $metadata: { httpStatusCode: 500 }, message: 'lost' });
    const a = call(s3, () => moved, { invocation: 'call-A' });
    await expect(run(a)).rejects.toBeInstanceOf(ScopeOwned);
    expect(a.adapter.lists).toEqual([]);
    await expect(run(call(s3, () => moved, { invocation: 'call-B' }))).rejects.toBeInstanceOf(ScopeOwned);
    const c = call(s3, () => moved, { invocation: 'call-C', now: new Date('2026-12-03T03:16:01Z') });
    expect(resultOf(await run(c))).toEqual({ status: 'complete', partial: false });
    expect(stored(s3)).toMatchObject({ lease: null, refetch: ['a.md'], inFlight: [] });
  });

  it('saveState writes If-Match on the ETag of the previous write and keeps the lease', async () => {
    const s3 = new FakeS3();
    seed(s3, state());
    const c = call(s3, () => moved);
    const file = await openScope(c.deps, SCOPE);
    await takeLease(c.deps, file);
    const bytes = await saveState(c.deps, file, { ...file.state, inFlight: ['a.md'] });
    expect(bytes).toBe(storedBytes(s3));
    expect(stored(s3)).toMatchObject({ lease: lease('call-1', EXPIRES), inFlight: ['a.md'] });
    const etagOf = (s: ScopeState): string => md5Etag(new TextEncoder().encode(serializeState(s)));
    expect(c.states.writes.map((w) => w.etag)).toEqual([etagOf(state()), etagOf(c.states.writes[0].state)]);
    expect(await releaseLease(c.deps, file)).toBe(storedBytes(s3));
    expect(stored(s3)).toMatchObject({ lease: null, inFlight: ['a.md'] });
  });

  it('saveState before takeLease is refused: the lease comes before the first state write', async () => {
    const s3 = new FakeS3();
    const c = call(s3, () => moved);
    const file = await openScope(c.deps, SCOPE);
    await expect(saveState(c.deps, file, file.state)).rejects.toThrow(/lease/);
    expect(s3.puts).toEqual([]);
  });
});

describe('the source lock is checked before every state write (importer side)', () => {
  it('assertOwner throwing LockLost at the start stops the call before it reads or writes', async () => {
    const s3 = new FakeS3();
    seed(s3, state());
    const c = call(s3, () => moved, { assertOwner: () => { throw new LockLost('lost'); } });
    await expect(run(c)).rejects.toBeInstanceOf(LockLost);
    expect(c.states.reads).toBe(0);
    expect(s3.puts).toEqual([]);
  });

  it('assertOwner throwing LockLost after the listing stops the call before the lease write', async () => {
    const s3 = new FakeS3();
    seed(s3, state());
    const c = call(s3, () => moved, { assertOwner: (n) => { if (n > 1) throw new LockLost('drained'); } });
    await expect(run(c)).rejects.toBeInstanceOf(LockLost);
    expect(c.adapter.lists).toHaveLength(1);
    expect(s3.puts).toEqual([]);
  });

  it('assertOwner throwing LockLost before the last write leaves the lease to expire and writes nothing', async () => {
    const s3 = new FakeS3();
    seed(s3, state());
    const c = call(s3, () => ({ paused: stage('p2') }), { assertOwner: (n) => { if (n > 2) throw new LockLost('expired'); } });
    await expect(run(c)).rejects.toBeInstanceOf(LockLost);
    expect(s3.puts).toHaveLength(1);
    expect(stored(s3).lease).toEqual(lease('call-1', EXPIRES));
  });
});

describe('listing outcomes', () => {
  it('a pause saves the listing and clears the lease (more); the next call resumes it', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ docs: { 'a.md': doc('blob-a'), 'b.md': doc('blob-b') } }));
    const first = call(s3, () => ({ paused: stage('p2') }));
    expect(resultOf(await run(first))).toEqual({ status: 'more' });
    expect(first.adapter.lists[0].resume).toBeNull();
    // A paused listing removes nothing: b.md is not in the saved `found`, and stays.
    expect(stored(s3)).toMatchObject({ listing: stage('p2'), lease: null, cursor: CURSOR });
    expect(Object.keys(stored(s3).docs)).toEqual(['a.md', 'b.md']);
    const second = call(s3, () => moved, { invocation: 'call-2' });
    expect(resultOf(await run(second))).toEqual({ status: 'complete', partial: false });
    expect(second.adapter.lists[0].resume).toEqual(stage('p2'));
    expect(stored(s3)).toMatchObject({ listing: null, cursor: TARGET, lease: null });
  });

  it('a wait for a source Retry-After (WaitRequired 120) saves the listing and returns retry with 120', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ listing: stage('p2') }));
    const c = call(s3, () => ({ wait: 120, saved: stage('p3') }));
    expect(resultOf(await run(c))).toEqual({ status: 'retry', retryAfterSeconds: 120 });
    expect(c.adapter.lists[0].resume).toEqual(stage('p2'));
    expect(stored(s3)).toMatchObject({ listing: stage('p3'), lease: null, cursor: CURSOR, docs: { 'a.md': doc('blob-a') } });
  });

  it('ListingUnavailable keeps docs, heldBack, cursor and the saved listing, records unreadable and logs PROJECT_STALE', async () => {
    const s3 = new FakeS3();
    const heldBack = { 'x.md': { v: 'blob-x', reason: 'not-utf8' as const, at: '2026-12-01T03:00:00Z', run: 'import#old' } };
    const failures = { 'f.md': { v: 'blob-f', count: 1, run: 'import#old' } };
    const before = state({ heldBack, failures, listing: stage('p2') });
    seed(s3, before);
    const c = call(s3, () => { throw new ListingUnavailable('HTTP 503 after retries'); });
    expect(resultOf(await run(c))).toEqual({ status: 'failed', error: 'ListingUnavailable' });
    expect(stored(s3)).toEqual({
      ...before, unreadable: { reason: 'HTTP 503 after retries', since: '2026-12-03T03:00:00Z', lastGoodSync: LAST_SYNC },
    });
    expect(c.errors).toEqual([
      `${LISTING_FAILED_LOG_EVENT} ${JSON.stringify({ source: 'gitlab', projectOrSpace: SCOPE, reason: 'HTTP 503 after retries', lastGoodSync: LAST_SYNC })}`,
    ]);
  });

  it('a second failed listing keeps the first `since` and lastGoodSync', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ unreadable: { reason: 'HTTP 503', since: '2026-12-02T03:00:00Z', lastGoodSync: null } }));
    const c = call(s3, () => { throw new ListingUnavailable('HTTP 502'); });
    expect(resultOf(await run(c))).toEqual({ status: 'failed', error: 'ListingUnavailable' });
    expect(stored(s3).unreadable).toEqual({ reason: 'HTTP 502', since: '2026-12-02T03:00:00Z', lastGoodSync: null });
  });

  it('a last good sync of "never" is recorded as null', async () => {
    const s3 = new FakeS3();
    const c = call(s3, () => { throw new ListingUnavailable('HTTP 404'); });
    (c.deps as { lastGoodSync: () => Promise<string | null> }).lastGoodSync = async () => null;
    await run(c);
    expect(stored(s3).unreadable).toEqual({ reason: 'HTTP 404', since: '2026-12-03T03:00:00Z', lastGoodSync: null });
  });

  it('any other listing error ends the call as an error, and the lease stays until it expires', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ inFlight: ['a.md'] }));
    const c = call(s3, () => { throw new TypeError('bug'); });
    await expect(run(c)).rejects.toBeInstanceOf(TypeError);
    expect(stored(s3).lease).toEqual(lease('call-1', EXPIRES));
  });
});

describe('recovery in the lease write', () => {
  it('the lease write moves inFlight to refetch, logs RAG_INGEST_RECOVERED, and comes before the listing', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ refetch: ['z.md'], inFlight: ['a.md', 'b.md', 'z.md'] }));
    const c = call(s3, () => ({ paused: stage('p2') }));
    await run(c);
    expect(c.states.writes[0].state).toMatchObject({ lease: lease('call-1', EXPIRES), inFlight: [], refetch: ['z.md', 'a.md', 'b.md'] });
    expect(c.adapter.lists[0].state).toMatchObject({ inFlight: [], refetch: ['z.md', 'a.md', 'b.md'] });
    expect(c.info).toEqual([`${RECOVERED_LOG_EVENT} ${JSON.stringify({ source: 'gitlab', projectOrSpace: SCOPE, refetch: ['a.md', 'b.md', 'z.md'] })}`]);
  });

  it('a lease write with no in-flight keys logs nothing', async () => {
    const s3 = new FakeS3();
    seed(s3, state());
    const c = call(s3, () => ({ paused: stage('p2') }));
    await run(c);
    expect(c.info).toEqual([]);
  });
});

describe('the lease is held and the listing is reused', () => {
  it('Confluence form: the listing comes first, then the lease; the same listing is planned (no second listing)', async () => {
    const s3 = new FakeS3();
    const heldBack = { 'r.md': { v: 'commit:c', reason: 'unread-3-runs' as const, at: '2026-12-01T03:00:00Z', run: 'import#old' } };
    const before = state({ docs: { 'a.md': doc('blob-a'), 'gone.md': doc('blob-g') }, heldBack });
    seed(s3, before);
    const c = call(s3, () => ({ done: { kind: 'inventory', target: TARGET, refs: [ref('a.md', 'blob-a2'), ref('r.md', 'blob-r')], removals: ['gone.md'] } }));
    const started = await run(c);
    if (!('work' in started)) throw new Error('expected work');
    expect(c.adapter.lists).toHaveLength(1);
    expect(c.states.writes).toHaveLength(1);
    expect(stored(s3)).toEqual({ ...before, lease: lease('call-1', EXPIRES) }); // removals not written yet
    expect(started.work).toEqual({ kind: 'inventory', target: TARGET, removals: ['gone.md'], pending: [ref('a.md', 'blob-a2'), ref('r.md', 'blob-r')] });
    expect(Object.keys(started.planned.docs)).toEqual(['a.md']);
    expect(started.run).toEqual({ id: OWNER, at: '2026-12-03T03:00:00Z' });
    expect(started.file).toMatchObject({ leased: true, etag: s3.objects.get(KEY)!.etag });
  });

  it('due held-back retries that no ref names become pending refs built by the adapter', async () => {
    const s3 = new FakeS3();
    const heldBack = { 'r.md': { v: 'commit:c', reason: 'unread-3-runs' as const, at: '2026-12-01T03:00:00Z', run: 'import#old' } };
    seed(s3, state({ heldBack, unreadable: { reason: 'HTTP 503', since: '2026-12-02T03:00:00Z', lastGoodSync: null } }));
    const started = await run(call(s3, () => unchanged));
    if (!('work' in started)) throw new Error('expected work');
    expect(started.work).toEqual({ kind: 'delta', target: CURSOR, removals: [], pending: [ref('r.md')] });
    expect(started.planned.unreadable).toBeNull(); // a finished listing clears unreadable
  });

  it('a call with in-flight keys and work takes the lease once, before the listing', async () => {
    const s3 = new FakeS3();
    seed(s3, state({ inFlight: ['a.md'] }));
    const c = call(s3, (s) => ({ done: { kind: 'inventory', target: TARGET, refs: s.refetch.map((key) => ref(key, 'blob-a')), removals: [] } }));
    const started = await run(c);
    if (!('work' in started)) throw new Error('expected work');
    expect(c.states.writes).toHaveLength(1);
    expect(started.work.pending).toEqual([ref('a.md', 'blob-a')]);
    expect(started.file.state).toMatchObject({ lease: lease('call-1', EXPIRES), refetch: ['a.md'], inFlight: [] });
  });

  it('a saved fetching stage with in-flight keys: 1 lease write recovers them, no listing', async () => {
    const s3 = new FakeS3();
    const fetching = { stage: 'fetching' as const, kind: 'inventory' as const, target: TARGET, pending: [ref('a.md', 'blob-a2')] };
    seed(s3, state({ listing: fetching, inFlight: ['a.md'] }));
    const c = call(s3, () => moved);
    const started = await run(c);
    if (!('work' in started)) throw new Error('expected work');
    expect(c.adapter.lists).toEqual([]);
    expect(c.states.writes).toHaveLength(1);
    expect(started.planned).toMatchObject({ refetch: ['a.md'], inFlight: [], listing: fetching });
    expect(c.info).toHaveLength(1);
  });

  it('a saved fetching stage is resumed without a listing', async () => {
    const s3 = new FakeS3();
    const fetching = { stage: 'fetching' as const, kind: 'delta' as const, target: TARGET, pending: [ref('n.md')] };
    seed(s3, state({ listing: fetching }));
    const c = call(s3, () => moved);
    const started = await run(c);
    if (!('work' in started)) throw new Error('expected work');
    expect(c.adapter.lists).toEqual([]);
    expect(started.work).toEqual({ kind: 'delta', target: TARGET, removals: [], pending: [ref('n.md')] });
    expect(stored(s3).lease).toEqual(lease('call-1', EXPIRES));
  });
});
