// The planner rules and the write order of 1 document. Pure functions, plain objects.
import { describe, expect, it } from 'vitest';
import { contentSha } from './formats.js';
import { METADATA_MAX_BYTES, fit, serializeMetadata, type Attributes } from './metadata.js';
import {
  classify,
  countFailure,
  finish,
  operationsFor,
  plan,
  planReadResult,
  recordChange,
  removeKeys,
  retryHeldBack,
  settleReadResult,
  type ReadOutcome,
  type Run,
} from './plan.js';
import type { ListOutcome, Listing, Ref } from './scope-adapter.js';
import {
  emptyState,
  type DocRecord,
  type GitlabCursor,
  type HeldBackReason,
  type ListingStage,
  type ScopeState,
} from './state.js';

const RUN_A: Run = { id: 'import#A', at: '2026-12-01T03:00:00Z' };
const RUN_B: Run = { id: 'import#B', at: '2026-12-02T03:00:00Z' };
const RUN_C: Run = { id: 'import#C', at: '2026-12-03T03:00:00Z' };
const RUN_D: Run = { id: 'import#D', at: '2026-12-04T03:00:00Z' };
const OLD: GitlabCursor = { branch: 'main', sha: 'a'.repeat(40) };
const TARGET: GitlabCursor = { branch: 'main', sha: 'b'.repeat(40) };
const COMMIT = `commit:${TARGET.sha}`;

const meta = (attributes: Attributes = { title: 'T' }): string => serializeMetadata(attributes);
const stored = (v: string, body = 'body', metadata = meta()): DocRecord => ({
  v,
  body: { sha: contentSha(body), etag: `e-${body}` },
  meta: { sha: contentSha(metadata), etag: `e-${metadata.length}` },
});
const held = (v: string, reason: HeldBackReason, run = RUN_A.id) => ({ v, reason, at: RUN_A.at, run });
const failure = (v: string, count: number, run: string) => ({ v, count, run });
const state = (patch: Partial<ScopeState> = {}): ScopeState => ({
  ...emptyState('gitlab', 'g/p'),
  cursor: OLD,
  ...patch,
});
const ref = (key: string, v: string | null = null): Ref => ({ key, path: key, v });
const inventory = (refs: Ref[], removals: string[] = []): ListOutcome => ({
  done: { kind: 'inventory', target: TARGET, refs, removals },
});
const delta = (refs: Ref[], removals: string[] = []): ListOutcome => ({
  done: { kind: 'delta', target: TARGET, refs, removals },
});
const saved: ListingStage = {
  stage: 'listing',
  kind: 'inventory',
  target: TARGET,
  phase: 'tree',
  next: 'page-2',
  found: [['a.md', 'blob-a']],
};
const read = (v: string, body = 'body', metadata = meta()): ReadOutcome => ({
  kind: 'read',
  doc: { body, metadata },
  v,
});
const refKeys = (outcome: ReturnType<typeof plan>): string[] => outcome.refs.map((r) => r.key);

describe('rule 1: removal only on a finished listing', () => {
  const before = state({ docs: { 'a.md': stored('blob-a'), 'gone.md': stored('blob-g') } });

  it('removes a key that a finished inventory reports missing', () => {
    const p = plan(before, inventory([], ['gone.md']), RUN_A);
    expect(p.removals).toEqual(['gone.md']);
    expect(Object.keys(p.state.docs)).toEqual(['a.md']);
    expect(p.target).toEqual(TARGET);
  });

  it('removes nothing on a paused listing or a wait, whatever the saved listing found so far', () => {
    for (const outcome of [{ paused: saved }, { wait: 120, saved }] as ListOutcome[]) {
      const p = plan(before, outcome, RUN_A);
      expect(p.removals).toEqual([]);
      expect(p.refs).toEqual([]);
      expect(p.retries).toEqual([]);
      expect(p.target).toBeNull();
      expect(p.state).toBe(before);
    }
  });
});

describe('rule 2: a removal and a ref never share a key', () => {
  it('a removal clears docs, heldBack, failures and refetch', () => {
    const before = state({
      docs: { 'x.md': stored('blob-x') },
      heldBack: { 'x.md': held('blob-x2', 'not-utf8') },
      failures: { 'x.md': failure(COMMIT, 1, RUN_A.id) },
      refetch: ['x.md'],
    });
    const p = plan(before, delta([], ['x.md']), RUN_B);
    expect(p.removals).toEqual(['x.md']);
    expect(p.state.docs).toEqual({});
    expect(p.state.heldBack).toEqual({});
    expect(p.state.failures).toEqual({});
    expect(p.state.refetch).toEqual([]);
  });

  it('a key that the listing names as both a ref and a removal is a ref only (the safer reading: never remove on doubt)', () => {
    const before = state({ docs: { 'x.md': stored('blob-x') } });
    const p = plan(before, delta([ref('x.md')], ['x.md']), RUN_A);
    expect(refKeys(p)).toEqual(['x.md']);
    expect(p.removals).toEqual([]);
    expect(p.state.docs['x.md']).toBeDefined();
  });

  it('a refetch key with no docs entry that a finished inventory does not report is a removal', () => {
    const before = state({ refetch: ['crashed.md', 'listed.md'] });
    const p = plan(before, inventory([ref('listed.md', 'blob-l')]), RUN_A);
    expect(p.removals).toEqual(['crashed.md']);
    expect(p.state.refetch).toEqual(['listed.md']);
  });
});

describe('rule 1 and 2: physical removals', () => {
  it('a delta removal with no docs entry and no refetch entry is no physical removal, and still clears heldBack and failures', () => {
    const before = state({
      docs: { 'kept.md': stored('blob-k') },
      heldBack: { 'never.md': held('blob-n', 'not-utf8') },
      failures: { 'never.md': failure('blob-n', 1, RUN_A.id) },
    });
    const p = plan(before, delta([], ['already-gone.md', 'never.md']), RUN_B);
    expect(p.removals).toEqual([]);
    expect(p.state.heldBack).toEqual({});
    expect(p.state.failures).toEqual({});
    expect(p.state.docs).toEqual(before.docs);
  });

  it('a delta removal stays a physical removal when the key has a docs entry or a refetch entry', () => {
    const before = state({ docs: { 'stored.md': stored('blob-s') }, refetch: ['crashed.md'] });
    const p = plan(before, delta([], ['stored.md', 'crashed.md', 'never.md']), RUN_B);
    expect(p.removals).toEqual(['stored.md', 'crashed.md']);
    expect(p.state.docs).toEqual({});
    expect(p.state.refetch).toEqual([]);
  });
});

describe('rule 3: a deterministic hold is not read again at the same version', () => {
  for (const reason of ['not-utf8', 'metadata-malformed', 'metadata-over-budget'] as const) {
    it(`${reason}: the same blob id is not read; a different blob id is read`, () => {
      const before = state({ heldBack: { 'h.md': held('blob-1', reason) } });
      expect(refKeys(plan(before, inventory([ref('h.md', 'blob-1')]), RUN_B))).toEqual([]);
      expect(refKeys(plan(before, inventory([ref('h.md', 'blob-2')]), RUN_B))).toEqual(['h.md']);
    });
  }

  it('a skipped key still counts as reported: its record stays after the inventory', () => {
    const before = state({ heldBack: { 'h.md': held('blob-1', 'not-utf8') } });
    const p = plan(before, inventory([ref('h.md', 'blob-1')]), RUN_B);
    expect(p.state.heldBack['h.md']).toEqual(held('blob-1', 'not-utf8'));
  });

  it('an empty or unknown v never matches any listed identity', () => {
    const empty = state({ heldBack: { 'h.md': held('', 'not-utf8') } });
    expect(refKeys(plan(empty, inventory([ref('h.md', '')]), RUN_B))).toEqual(['h.md']);
    const known = state({ heldBack: { 'h.md': held('blob-1', 'not-utf8') } });
    expect(refKeys(plan(known, inventory([ref('h.md', null)]), RUN_B))).toEqual(['h.md']);
  });

  it('a commit: value never equals a listed identity, not even an equal string', () => {
    const before = state({ heldBack: { 'h.md': held(COMMIT, 'not-utf8') } });
    expect(refKeys(plan(before, inventory([ref('h.md', COMMIT)]), RUN_B))).toEqual(['h.md']);
  });
});

describe('a compare ref is never skipped', () => {
  it('failure in 3 runs, held back with commit:<sha>, then a new commit fixes the file: the compare ref is read and the record released', () => {
    let s = state({ docs: { 'f.md': stored('blob-old') } });
    for (const run of [RUN_A, RUN_B, RUN_C]) s = countFailure(s, 'f.md', COMMIT, run).state;
    expect(s.heldBack['f.md']).toEqual({ v: COMMIT, reason: 'unread-3-runs', at: RUN_C.at, run: RUN_C.id });

    const p = plan(s, delta([ref('f.md', null)]), RUN_C); // a compare in the same run: not due, still read
    expect(refKeys(p)).toEqual(['f.md']);
    const change = classify('f.md', read('blob-fixed', 'fixed body'), p.state);
    const after = recordChange(p.state, change, RUN_C, { body: { sha: contentSha('fixed body'), etag: 'e1' } }).state;
    expect(after.heldBack).toEqual({});
    expect(after.docs['f.md']?.v).toBe('blob-fixed');
  });

  it('a not-utf8 hold is fixed by a new commit through compare: read and released', () => {
    const s = state({ heldBack: { 'n.md': held('blob-latin1', 'not-utf8') } });
    const p = plan(s, delta([ref('n.md', null)]), RUN_B);
    expect(refKeys(p)).toEqual(['n.md']);
    const change = classify('n.md', read('blob-utf8'), p.state);
    const after = recordChange(p.state, change, RUN_B, { body: stored('x').body, meta: stored('x').meta }).state;
    expect(after.heldBack).toEqual({});
    expect(after.docs['n.md']?.v).toBe('blob-utf8');
  });

  it('a compare ref with a known v equal to a deterministic hold is still read (only an inventory entry may skip)', () => {
    const s = state({ heldBack: { 'n.md': held('blob-1', 'not-utf8') } });
    expect(refKeys(plan(s, delta([ref('n.md', 'blob-1')]), RUN_B))).toEqual(['n.md']);
  });
});

describe('rule 4: inventory drops records, a delta keeps them', () => {
  const records = {
    docs: { 'k.md': stored('blob-k') },
    heldBack: { 'k.md': held('blob-k2', 'metadata-over-budget'), 'h.md': held('blob-h', 'not-utf8') },
    failures: { 'k.md': failure(COMMIT, 1, RUN_A.id), 'f.md': failure(COMMIT, 2, RUN_A.id) },
  };

  it('after a delta that does not name K, its failures and heldBack records stay', () => {
    const p = plan(state(records), delta([ref('other.md')]), RUN_B);
    expect(p.state.heldBack).toEqual(records.heldBack);
    expect(p.state.failures).toEqual(records.failures);
    expect(p.state.docs).toEqual(records.docs);
  });

  it('a record whose key a finished inventory does not report is dropped', () => {
    // k.md is reported unchanged (a docs entry that is not a removal); h.md and f.md are not reported.
    const p = plan(state(records), inventory([]), RUN_B);
    expect(Object.keys(p.state.heldBack)).toEqual(['k.md']);
    expect(Object.keys(p.state.failures)).toEqual([]); // k.md: listed at its stored version
    expect(p.removals).toEqual([]);
  });

  it('an inventory that lists a key at its stored version (not a ref) clears its failure record; a ref keeps it', () => {
    const p = plan(state(records), inventory([]), RUN_B);
    expect(p.state.failures['k.md']).toBeUndefined();
    const again = plan(state(records), inventory([ref('k.md', 'blob-k3')]), RUN_B);
    expect(again.state.failures['k.md']).toEqual(records.failures['k.md']);
  });

  it('a held-back key whose new version failed to read, then reverted to the held version, loses its failure record', () => {
    // k.md: v2 held back (not UTF-8), v3 failed to read once, the source went back to v2. The planner skips the ref
    // (deterministic hold at the same version), so no read can ever clear the failure: the inventory must.
    const stuck = state({
      docs: { 'k.md': stored('blob-k') },
      heldBack: { 'k.md': held('blob-k2', 'not-utf8') },
      failures: { 'k.md': failure('blob-k3', 1, RUN_A.id) },
    });
    const p = plan(stuck, inventory([ref('k.md', 'blob-k2')]), RUN_B);
    expect(refKeys(p)).toEqual([]);
    expect(p.state.heldBack['k.md']).toEqual(stuck.heldBack['k.md']);
    expect(p.state.failures).toEqual({});
  });

  it('a failure of a key that is still planned for a read stays (inventory or delta)', () => {
    const stuck = state({
      docs: { 'k.md': stored('blob-k') },
      heldBack: { 'k.md': held('blob-k2', 'not-utf8') },
      failures: { 'k.md': failure('blob-k3', 1, RUN_A.id) },
    });
    const newer = plan(stuck, inventory([ref('k.md', 'blob-k4')]), RUN_B);
    expect(refKeys(newer)).toEqual(['k.md']);
    expect(newer.state.failures).toEqual(stuck.failures);
    const viaDelta = plan(stuck, delta([ref('k.md', 'blob-k2')]), RUN_B);
    expect(refKeys(viaDelta)).toEqual(['k.md']);
    expect(viaDelta.state.failures).toEqual(stuck.failures);
  });

  it('a delta that does not plan a key keeps its failure, even when the key is held back at the listed version', () => {
    const stuck = state({
      heldBack: { 'k.md': held('blob-k2', 'not-utf8') },
      failures: { 'k.md': failure('blob-k3', 1, RUN_A.id) },
    });
    expect(plan(stuck, delta([ref('other.md')]), RUN_B).state.failures).toEqual(stuck.failures);
  });

  it('records stay while the listing has not finished (a paused listing; a failed one never reaches plan)', () => {
    const p = plan(state(records), { paused: saved }, RUN_B);
    expect(p.state.heldBack).toEqual(records.heldBack);
    expect(p.state.failures).toEqual(records.failures);
  });
});

describe('rule 8: the failure count', () => {
  it('run A counts 1, run A again nothing, run B 2, run C holds back with unread-3-runs', () => {
    let s = state();
    let r = countFailure(s, 'x.md', 'blob-x', RUN_A);
    expect(r.state.failures['x.md']).toEqual(failure('blob-x', 1, RUN_A.id));
    expect(r.heldBack).toBe(false);
    s = r.state;
    r = countFailure(s, 'x.md', 'blob-x', RUN_A);
    expect(r.state).toBe(s);
    r = countFailure(r.state, 'x.md', 'blob-x', RUN_B);
    expect(r.state.failures['x.md']).toEqual(failure('blob-x', 2, RUN_B.id));
    r = countFailure(r.state, 'x.md', 'blob-x', RUN_C);
    expect(r.state.failures).toEqual({});
    expect(r.state.heldBack['x.md']).toEqual({ v: 'blob-x', reason: 'unread-3-runs', at: RUN_C.at, run: RUN_C.id });
    expect(r.heldBack).toBe(true);
  });

  it('a success resets the count', () => {
    const s = countFailure(countFailure(state(), 'x.md', 'blob-x', RUN_A).state, 'x.md', 'blob-x', RUN_B).state;
    const after = recordChange(s, classify('x.md', read('blob-x'), s), RUN_C, {
      body: stored('b').body,
      meta: stored('b').meta,
    }).state;
    expect(after.failures).toEqual({});
    expect(countFailure(after, 'x.md', 'blob-x', RUN_D).state.failures['x.md']?.count).toBe(1);
  });

  it('a failed listing neither counts nor resets: run A 1, run B fails to list, run C 2', () => {
    const afterA = countFailure(state(), 'x.md', 'blob-x', RUN_A).state;
    // Run B: the adapter throws ListingUnavailable, so no plan and no read happen; the state is kept as it is.
    const afterC = countFailure(afterA, 'x.md', 'blob-x', RUN_C).state;
    expect(afterC.failures['x.md']).toEqual(failure('blob-x', 2, RUN_C.id));
  });

  it('takes the v of an unread outcome from the result, and rejects an empty or bare commit: v', () => {
    expect(countFailure(state(), 'x.md', COMMIT, RUN_A).state.failures['x.md']?.v).toBe(COMMIT);
    expect(() => countFailure(state(), 'x.md', '', RUN_A)).toThrow(RangeError);
    expect(() => countFailure(state(), 'x.md', 'commit:', RUN_A)).toThrow(RangeError);
  });
});

describe('rule 9: the held-back retry', () => {
  const s = state({
    docs: { 'kept.md': stored('blob-k') },
    heldBack: {
      'kept.md': held(COMMIT, 'unread-3-runs', RUN_A.id),
      'det.md': held('blob-d', 'not-utf8', RUN_A.id),
      'now.md': held(COMMIT, 'unread-3-runs', RUN_B.id),
    },
  });

  it('is due once per run id: only unread-3-runs records whose run differs', () => {
    expect(retryHeldBack(s, RUN_B)).toEqual(['kept.md']);
    expect(retryHeldBack(s, RUN_C).sort()).toEqual(['kept.md', 'now.md']);
  });

  it('plan lists the due keys as retries after a delta and after an inventory that reports them', () => {
    expect([...plan(s, delta([]), RUN_C).retries].sort()).toEqual(['kept.md', 'now.md']);
    // The inventory reports kept.md (unchanged docs entry) and not now.md: now.md is dropped, not retried.
    const p = plan(s, inventory([]), RUN_C);
    expect(p.retries).toEqual(['kept.md']);
    expect(p.state.heldBack['now.md']).toBeUndefined();
  });

  it('a success releases the document', () => {
    const change = classify('kept.md', read('blob-k2', 'new'), s);
    const after = recordChange(s, change, RUN_B, { body: stored('new').body }).state;
    expect(after.heldBack['kept.md']).toBeUndefined();
    expect(after.docs['kept.md']?.v).toBe('blob-k2');
  });

  it('a failure keeps the record, sets its run, produces no held-back event and does not block the cursor', () => {
    const r = countFailure(s, 'kept.md', `commit:${'c'.repeat(40)}`, RUN_B);
    expect(r.heldBack).toBe(false);
    expect(r.state.heldBack['kept.md']).toEqual({ ...held(COMMIT, 'unread-3-runs', RUN_A.id), run: RUN_B.id });
    expect(r.state.failures).toEqual({});
    expect(retryHeldBack(r.state, RUN_B)).toEqual([]);
    const end = finish(r.state, TARGET, ['kept.md']);
    expect(end.complete).toBe(true);
    expect(end.state.cursor).toEqual(TARGET);
  });

  it('combined (a): a key named by a compare and due for retry is exactly 1 ref; its failed read keeps it held, no event, import complete', () => {
    const p = plan(s, delta([ref('kept.md', null)]), RUN_B);
    expect(refKeys(p)).toEqual(['kept.md']);
    expect(p.retries).toEqual([]);
    const r = countFailure(p.state, 'kept.md', COMMIT, RUN_B);
    expect(r.heldBack).toBe(false);
    expect(r.state.heldBack['kept.md']?.reason).toBe('unread-3-runs');
    expect(r.state.heldBack['kept.md']?.run).toBe(RUN_B.id);
    expect(finish(r.state, TARGET, ['kept.md']).complete).toBe(true);
  });

  it('combined (b): a key that a delta names as removed and that is due for retry is a removal only', () => {
    const before = state({
      docs: { 'kept.md': stored('blob-k') },
      heldBack: { 'kept.md': held(COMMIT, 'unread-3-runs', RUN_A.id) },
      failures: { 'kept.md': failure(COMMIT, 1, RUN_A.id) },
    });
    const p = plan(before, delta([], ['kept.md']), RUN_B);
    expect(p.removals).toEqual(['kept.md']);
    expect(p.refs).toEqual([]);
    expect(p.retries).toEqual([]);
    expect(p.state.docs).toEqual({});
    expect(p.state.heldBack).toEqual({});
    expect(p.state.failures).toEqual({});
  });
});

describe('rule 9 and a call that lists again inside the same import', () => {
  const tried = state({ heldBack: { 'kept.md': held(COMMIT, 'unread-3-runs', RUN_B.id) } });

  it('an inventory ref of an unread-3-runs key already tried by this import is not read again', () => {
    expect(refKeys(plan(tried, inventory([ref('kept.md', 'blob-k'), ref('new.md', 'blob-n')]), RUN_B))).toEqual([
      'new.md',
    ]);
    expect(plan(tried, inventory([ref('kept.md', 'blob-k')]), RUN_B).retries).toEqual([]);
  });

  it("a listed version that differs from the record's real one is a new version: read at once; a commit: record cannot tell, so it waits", () => {
    const real = state({ heldBack: { 'kept.md': held('blob-k', 'unread-3-runs', RUN_B.id) } });
    expect(refKeys(plan(real, inventory([ref('kept.md', 'blob-k')]), RUN_B))).toEqual([]);
    expect(refKeys(plan(real, inventory([ref('kept.md', 'blob-k2')]), RUN_B))).toEqual(['kept.md']);
  });

  it('the next import reads it once (the record names an older run)', () => {
    expect(refKeys(plan(tried, inventory([ref('kept.md', 'blob-k')]), RUN_C))).toEqual(['kept.md']);
  });

  it('a path that a compare names is always read, even inside the same import', () => {
    expect(refKeys(plan(tried, delta([ref('kept.md')]), RUN_B))).toEqual(['kept.md']);
  });
});

describe('rules 10 and 11: the cursor and partial', () => {
  it('the cursor moves only when no ref is left unread', () => {
    const s = countFailure(state(), 'x.md', 'blob-x', RUN_A).state;
    const blocked = finish(s, TARGET, ['x.md']);
    expect(blocked.complete).toBe(false);
    expect(blocked.state.cursor).toEqual(OLD);
    const clear = finish(s, TARGET, []);
    expect(clear.complete).toBe(true);
    expect(clear.state.cursor).toEqual(TARGET);
  });

  it('held-back documents do not block it, and make the scope partial', () => {
    const s = state({ heldBack: { 'h.md': held('blob-h', 'not-utf8') } });
    const end = finish(s, TARGET, []);
    expect(end).toMatchObject({ complete: true, partial: true });
    expect(end.state.cursor).toEqual(TARGET);
    expect(finish(state(), TARGET, []).partial).toBe(false);
  });

  it('an unread new version of a document held back for a deterministic reason still blocks the cursor', () => {
    const s = countFailure(state({ heldBack: { 'h.md': held('blob-1', 'not-utf8') } }), 'h.md', 'blob-2', RUN_B).state;
    expect(finish(s, TARGET, ['h.md']).complete).toBe(false);
  });

  it('drops the saved listing either way', () => {
    const s = state({ listing: { stage: 'fetching', kind: 'delta', target: TARGET, pending: [] } });
    expect(finish(s, TARGET, []).state.listing).toBeNull();
    expect(finish(countFailure(s, 'x.md', 'v', RUN_A).state, TARGET, ['x.md']).state.listing).toBeNull();
  });
});

describe('rule 5: the write gate, per object', () => {
  it('a new version with the same body writes only the metadata file', () => {
    const s = state({ docs: { 'd.md': stored('blob-1', 'same', meta({ title: 'Old' })) } });
    const change = classify('d.md', read('blob-2', 'same', meta({ title: 'New' })), s);
    expect(operationsFor(change)).toEqual([
      { action: 'put', object: 'meta', text: meta({ title: 'New' }), sha: contentSha(meta({ title: 'New' })) },
    ]);
  });

  it('a changed body with the same metadata writes only the body; nothing changed writes nothing but records the new v', () => {
    const s = state({ docs: { 'd.md': stored('blob-1', 'old') } });
    expect(operationsFor(classify('d.md', read('blob-2', 'new'), s)).map((o) => o.object)).toEqual(['body']);
    const same = classify('d.md', read('blob-2', 'old'), s);
    expect(operationsFor(same)).toEqual([]);
    expect(recordChange(s, same, RUN_A, {}).state.docs['d.md']).toEqual({ ...stored('blob-1', 'old'), v: 'blob-2' });
  });

  it('a new document writes both; a refetch key writes both without the gate', () => {
    expect(operationsFor(classify('n.md', read('blob-1'), state())).map((o) => o.object)).toEqual(['body', 'meta']);
    const s = state({ docs: { 'd.md': stored('blob-1') }, refetch: ['d.md'] });
    const change = classify('d.md', read('blob-1'), s);
    expect(operationsFor(change).map((o) => o.object)).toEqual(['body', 'meta']);
    const etags = { body: { sha: contentSha('body'), etag: 'e9' }, meta: { sha: contentSha(meta()), etag: 'e8' } };
    expect(recordChange(s, change, RUN_A, etags).state.refetch).toEqual([]);
  });

  it('refuses to record a new document whose objects the run did not report as written', () => {
    const change = classify('n.md', read('blob-1'), state());
    expect(() => recordChange(state(), change, RUN_A, { body: stored('x').body })).toThrow(/no meta object/);
  });
});

describe('rule 6: held back for the metadata budget', () => {
  const base = Buffer.byteLength(meta({ title: '' }), 'utf8');
  const sized = (bytes: number): string => meta({ title: 'x'.repeat(bytes - base) });

  it.each([
    [920, 'write'],
    [921, 'write'],
    [922, 'hold'],
  ])('metadata of %i bytes: %s', (bytes, kind) => {
    const text = sized(bytes);
    expect(Buffer.byteLength(text, 'utf8')).toBe(bytes);
    const change = classify('m.md', read('blob-1', 'b', text), state());
    expect(change.kind).toBe(kind);
    if (change.kind === 'hold') expect(change.reason).toBe('metadata-over-budget');
  });

  it('counts bytes, not characters: a multi-byte title of 922 bytes and fewer characters is held back', () => {
    const title = 'é'.repeat(Math.ceil((METADATA_MAX_BYTES + 1 - base) / 2));
    const text = meta({ title });
    expect(text.length).toBeLessThanOrEqual(METADATA_MAX_BYTES);
    expect(Buffer.byteLength(text, 'utf8')).toBeGreaterThan(METADATA_MAX_BYTES);
    expect(classify('m.md', read('blob-1', 'b', text), state())).toMatchObject({
      kind: 'hold',
      reason: 'metadata-over-budget',
    });
  });

  it('identifiers dropped by fit never hold a document back', () => {
    const identifiers = Array.from({ length: 10 }, (_, i) => `jira-key#PROJ-${i}-${'z'.repeat(80)}`);
    const text = fit({ title: 'T', identifiers }, 'identifiers');
    expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(METADATA_MAX_BYTES);
    expect(classify('m.md', read('v', 'b', text), state()).kind).toBe('write');
  });

  it('a malformed metadata file is held back', () => {
    expect(classify('m.md', read('v', 'b', '{"metadataAttributes":{"a":"flat"}}'), state())).toMatchObject({
      kind: 'hold',
      reason: 'metadata-malformed',
    });
    expect(classify('m.md', read('v', 'b', 'not json'), state())).toMatchObject({
      kind: 'hold',
      reason: 'metadata-malformed',
    });
  });

  it('not UTF-8 (raised by the reader) is held back with the v of the result; an empty v is rejected', () => {
    const permanent: ReadOutcome = { kind: 'permanent', v: 'blob-latin1', reason: 'not-utf8' };
    expect(classify('n.md', permanent, state())).toEqual({
      kind: 'hold',
      key: 'n.md',
      v: 'blob-latin1',
      reason: 'not-utf8',
    });
    expect(() => classify('n.md', { ...permanent, v: '' }, state())).toThrow(RangeError);
    expect(() => classify('n.md', read(''), state())).toThrow(RangeError);
  });

  it('a held-back document gets a record with the run, and an event only when it becomes held back', () => {
    const change = classify('n.md', { kind: 'permanent', v: 'blob-1', reason: 'not-utf8' }, state());
    const first = recordChange(state({ failures: { 'n.md': failure(COMMIT, 1, RUN_A.id) } }), change, RUN_B, {});
    expect(first.heldBack).toBe(true);
    expect(first.state.heldBack['n.md']).toEqual({ v: 'blob-1', reason: 'not-utf8', at: RUN_B.at, run: RUN_B.id });
    expect(first.state.failures).toEqual({});
    expect(recordChange(first.state, change, RUN_C, {}).heldBack).toBe(false);
    expect(operationsFor(change)).toEqual([]);
  });
});

describe('rule 7: withdrawal', () => {
  const s = state({ docs: { 'w.md': stored('blob-1') } });

  it('a held-back new version of a stored document yields 1 metadata-only operation that marks it deprecated', () => {
    for (const result of [
      { kind: 'permanent', v: 'blob-2', reason: 'not-utf8' },
      read('blob-2', 'b', 'not json'),
    ] as ReadOutcome[]) {
      const change = classify('w.md', result, s);
      expect(change).toMatchObject({ kind: 'withdraw', key: 'w.md', v: 'blob-2' });
      expect(operationsFor(change)).toEqual([{ action: 'deprecate', object: 'meta' }]);
    }
  });

  it('keeps the stored body and records the new meta object; the held record names the new version', () => {
    const change = classify('w.md', { kind: 'permanent', v: 'blob-2', reason: 'not-utf8' }, s);
    const deprecatedMeta = { sha: contentSha(meta({ title: 'T', deprecated: true })), etag: 'e-dep' };
    const r = recordChange(s, change, RUN_A, { meta: deprecatedMeta });
    expect(r.heldBack).toBe(true);
    expect(r.state.docs['w.md']).toEqual({ ...stored('blob-1'), meta: deprecatedMeta });
    expect(r.state.heldBack['w.md']).toMatchObject({ v: 'blob-2', reason: 'not-utf8' });
  });

  it('a readable version turns the flag off: the metadata file is written again, the record released', () => {
    const withdrawn = state({
      docs: { 'w.md': stored('blob-1', 'body', meta({ title: 'T', deprecated: true })) },
      heldBack: { 'w.md': held('blob-2', 'not-utf8') },
    });
    const change = classify('w.md', read('blob-3', 'body', meta({ title: 'T' })), withdrawn);
    expect(change).toMatchObject({ kind: 'write', deprecated: false });
    expect(operationsFor(change)).toEqual([
      { action: 'put', object: 'meta', text: meta({ title: 'T' }), sha: contentSha(meta({ title: 'T' })) },
    ]);
    expect(recordChange(withdrawn, change, RUN_B, { meta: stored('x').meta }).state.heldBack).toEqual({});
  });
});

describe('a listing as the port returns it', () => {
  it('passes the refs through in listing order and reports the target', () => {
    const listing: Listing = {
      kind: 'inventory',
      target: TARGET,
      refs: [ref('b.md', 'blob-b'), ref('a.md', 'blob-a')],
      removals: [],
    };
    const p = plan(state(), { done: listing }, RUN_A);
    expect(p.refs).toEqual(listing.refs);
    expect(p.target).toBe(TARGET);
  });
});

describe('removeKeys and explicit batch settlement helpers', () => {
  it('removeKeys removes specified keys from docs, heldBack, failures and refetch only', () => {
    const before = state({
      docs: { 'a.md': stored('blob-a'), 'b.md': stored('blob-b') },
      heldBack: { 'a.md': held('blob-a2', 'not-utf8'), 'b.md': held('blob-b2', 'not-utf8') },
      failures: { 'a.md': failure('blob-a2', 1, RUN_A.id), 'b.md': failure('blob-b2', 1, RUN_A.id) },
      refetch: ['a.md', 'b.md'],
    });
    const after = removeKeys(before, ['a.md']);
    expect(Object.keys(after.docs)).toEqual(['b.md']);
    expect(Object.keys(after.heldBack)).toEqual(['b.md']);
    expect(Object.keys(after.failures)).toEqual(['b.md']);
    expect(after.refetch).toEqual(['b.md']);
    expect(removeKeys(before, [])).toBe(before);
  });

  it('run-3 unread on a stored doc plans withdraw-unread with deprecate op and settles once', () => {
    const before = state({
      docs: { 'x.md': stored('blob-1') },
      failures: { 'x.md': failure('commit:c1', 2, RUN_B.id) },
    });
    const item = planReadResult(before, 'x.md', { kind: 'unread', v: 'commit:c2', reason: 'HTTP 503' }, RUN_C);
    expect(item).toEqual({
      kind: 'withdraw-unread',
      key: 'x.md',
      v: 'commit:c2',
      ops: [{ action: 'deprecate', object: 'meta' }],
    });
    const deprecatedMeta = { sha: contentSha(meta({ title: 'T', deprecated: true })), etag: 'e-dep' };
    const settled = settleReadResult(before, item, RUN_C, { meta: deprecatedMeta });
    expect(settled.heldBackReason).toBe('unread-3-runs');
    expect(settled.state.failures).toEqual({});
    expect(settled.state.docs['x.md']).toEqual({ ...stored('blob-1'), meta: deprecatedMeta });
    expect(settled.state.heldBack['x.md']).toEqual({
      v: 'commit:c2',
      reason: 'unread-3-runs',
      at: RUN_C.at,
      run: RUN_C.id,
    });
  });

  it('held-back refetch key with no stored doc plans clean-held-refetch and clears refetch on settle', () => {
    const before = state({ refetch: ['a.md', 'keep.md'] });
    const item = planReadResult(before, 'a.md', { kind: 'permanent', v: 'blob-2', reason: 'not-utf8' }, RUN_B);
    expect(item).toEqual({
      kind: 'clean-held-refetch',
      key: 'a.md',
      change: { kind: 'hold', key: 'a.md', v: 'blob-2', reason: 'not-utf8' },
      ops: [
        { action: 'delete', object: 'body' },
        { action: 'delete', object: 'meta' },
      ],
    });
    const settled = settleReadResult(before, item, RUN_B, {});
    expect(settled.heldBackReason).toBe('not-utf8');
    expect(settled.state.refetch).toEqual(['keep.md']);
    expect(settled.state.heldBack['a.md']).toEqual({
      v: 'blob-2',
      reason: 'not-utf8',
      at: RUN_B.at,
      run: RUN_B.id,
    });
  });
});
