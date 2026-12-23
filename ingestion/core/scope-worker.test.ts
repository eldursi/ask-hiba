// The scope worker . 1 call: the
// event is checked, the source lock is checked before any S3 request, `runScope` runs, and its answer is the
// worker's answer. The ports are the real `StateStore` and `CorpusStore` over the fake S3, so a refused write is
// the SDK's own error.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CorpusStore } from '../aws/corpus-store.js';
import { StateStore } from '../aws/state-store.js';
import { ImportRequestInvalid, ListingUnavailable } from './errors.js';
import { serializeMetadata } from './metadata.js';
import type { ListOutcome, ReadResult, Ref, ScopeAdapter } from './scope-adapter.js';
import { OWNER_MARK_MARGIN_MS } from './scope-file.js';
import { BATCH_SIZE, SCOPE_DONE_LOG_TERM, TIME_MARGIN_MS } from '../../contracts/runtime-constants.js';
import { scopeCall, type ImportEvent, type ScopeCallDeps } from './scope-worker.js';
import type { SourceLockPort as ScopeLockPort } from './source-lock-port.js';
import { emptyState, parseState, serializeState, stateKey, type ListingStage, type ScopeState } from './state.js';
import { HeldLock, fixedContext } from '../tests/support/calls.js';
import { FakeS3, md5Etag } from '../tests/support/fake-s3.js';

const SCOPE = 'g/p';
const OWNER = 'import#2026-12-03T03:00:00Z-aaaa';
const START = new Date('2026-12-03T03:00:00Z');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(START);
});
afterEach(() => vi.useRealTimers());
const TARGET = { branch: 'main', sha: 'b'.repeat(40) };
const EVENT: ImportEvent = { source: 'gitlab', projectOrSpace: SCOPE, owner: OWNER };
const ref = (key: string): Ref => ({ key, path: key, v: null });
const done = (refs: Ref[] = []): ListOutcome => ({ done: { kind: 'delta', target: TARGET, refs, removals: [] } });
const okRead = (key: string): ReadResult => ({
  kind: 'read',
  doc: { body: `# ${key}`, metadata: serializeMetadata({ title: key }) },
  v: `blob-${key}`,
});

class FakeAdapter implements ScopeAdapter {
  constructor(
    private readonly listing: () => ListOutcome = () => done(),
    private readonly answer: (ref: Ref) => ReadResult = (r) => okRead(r.key),
  ) {}
  async list(_s: ScopeState, _scope: string, _resume: ListingStage | null): Promise<ListOutcome> {
    return this.listing();
  }
  async read(r: Ref): Promise<ReadResult> {
    return this.answer(r);
  }
  retryRef(key: string): Ref {
    return ref(key);
  }
}

class Lock extends HeldLock implements ScopeLockPort {
  snapshotReads = 0;
  constructor(
    owner: string,
    private readonly snapshot = '',
    draining = false,
  ) {
    super(owner, draining);
  }
  async lastSnapshot(): Promise<string> {
    this.snapshotReads += 1;
    return this.snapshot;
  }
}

interface Setup {
  s3: FakeS3;
  info: string[];
  errors: string[];
  deps: ScopeCallDeps;
}
const setUp = (patch: Partial<ScopeCallDeps> = {}, s3 = new FakeS3()): Setup => {
  const info: string[] = [];
  const errors: string[] = [];
  const deps: ScopeCallDeps = {
    source: 'gitlab',
    allowlist: [SCOPE, 'g/q'],
    adapterFor: () => new FakeAdapter(),
    lock: new Lock(OWNER),
    states: new StateStore(s3, 'corpus'),
    corpus: new CorpusStore(s3, 'corpus'),
    stats: () => ({ calls: 0, http429: 0, rateRemaining: null }),
    log: { info: (l) => info.push(l), error: (l) => errors.push(l) },
    ...patch,
  };
  return { s3, info, errors, deps };
};

const writes = (s3: FakeS3): number => s3.puts.length + s3.deletes.length;
const nothingTouched = (s3: FakeS3): void => {
  expect(s3.gets).toEqual([]);
  expect(s3.heads).toEqual([]);
  expect(writes(s3)).toBe(0);
};

describe('the time constants have 1 home', () => {
  it('the worker and scope run hold their time and batch constants', () => {
    expect(TIME_MARGIN_MS).toBe(120_000);
    expect(BATCH_SIZE).toBe(25);
    expect(OWNER_MARK_MARGIN_MS).toBe(60_000);
  });
});

describe('the event check', () => {
  const refused = async (event: ImportEvent, patch: Partial<ScopeCallDeps> = {}): Promise<void> => {
    const { s3, deps } = setUp(patch);
    await expect(scopeCall(event, fixedContext(900_000), deps)).rejects.toBeInstanceOf(ImportRequestInvalid);
    nothingTouched(s3);
  };

  it('a scope outside the allowlist is ImportRequestInvalid, before any request', async () => {
    await refused({ ...EVENT, projectOrSpace: 'other/project' });
  });

  it('a scope that is only a prefix of an allowlisted one is outside it', async () => {
    await refused({ ...EVENT, projectOrSpace: 'g' });
  });

  it('a missing or non-string scope is refused', async () => {
    await refused({ source: 'gitlab', owner: OWNER });
    await refused({ ...EVENT, projectOrSpace: 7 });
  });

  it("a source that is not this Lambda's source is refused", async () => {
    await refused({ ...EVENT, source: 'confluence' });
  });

  it('an owner that is not an import owner is refused (an index owner, no owner)', async () => {
    await refused({ ...EVENT, owner: 'index#run' }, { lock: new Lock('index#run') });
    await refused({ source: 'gitlab', projectOrSpace: SCOPE });
  });

  // The importer and the cleanup share 1 owner check, so both refuse an owner with no run name.
  it('an import owner with nothing after import# is refused, as the cleanup refuses it', async () => {
    await refused({ ...EVENT, owner: 'import#' }, { lock: new Lock('import#') });
  });

  it('the message names the scope, never anything else', async () => {
    const { deps } = setUp();
    await expect(scopeCall({ ...EVENT, projectOrSpace: 'other/project' }, fixedContext(900_000), deps)).rejects.toThrow(
      /other\/project/,
    );
  });
});

describe('the source lock is checked before any write', () => {
  const lost = async (lock: ScopeLockPort): Promise<void> => {
    const { s3, deps } = setUp({ lock });
    await expect(scopeCall(EVENT, fixedContext(900_000), deps)).rejects.toMatchObject({ name: 'LockLost' });
    nothingTouched(s3);
  };

  it('a lock held by another owner stops the call before any S3 request', async () => {
    await lost(new Lock('import#other'));
  });

  it('a draining lock stops the call before any S3 request', async () => {
    await lost(new Lock(OWNER, '', true));
  });

  it('an expired lock stops the call before any S3 request', async () => {
    await lost({
      holder: async () => ({ lockOwner: OWNER, lockExpiresAt: '2026-12-03T02:59:59Z' }),
      lastSnapshot: async () => '',
    });
    await lost({
      holder: async () => ({ lockOwner: OWNER, lockExpiresAt: '2026-12-03T03:00:00Z' }),
      lastSnapshot: async () => '',
    });
  });

  // The expiry must be whole-second UTC, as the cleanup requires. A string compare alone let these through.
  it('a malformed expiry stops the call before any S3 request, as the cleanup does', async () => {
    for (const lockExpiresAt of [
      'not-a-timestamp',
      '2999-01-01',
      '2999-01-01T00:00:00.000Z',
      '2999-02-30T00:00:00Z',
      123,
    ]) {
      await lost({ holder: async () => ({ lockOwner: OWNER, lockExpiresAt }), lastSnapshot: async () => '' });
    }
  });

  it('a free lock (no record) stops the call', async () => {
    await lost({ holder: async () => ({}), lastSnapshot: async () => '' });
  });

  it('the lock is read again before each state write, so a drain that starts mid-call stops the next write', async () => {
    let reads = 0;
    const lock: ScopeLockPort = {
      holder: async () => {
        reads += 1;
        return { lockOwner: OWNER, lockExpiresAt: '2999-01-01T00:00:00Z', ...(reads > 2 ? { draining: true } : {}) };
      },
      lastSnapshot: async () => '',
    };
    const { s3, deps } = setUp({ lock, adapterFor: () => new FakeAdapter(() => done([ref('a.md')])) });
    await expect(scopeCall(EVENT, fixedContext(900_000), deps)).rejects.toMatchObject({ name: 'LockLost' });
    expect(s3.puts.filter((p) => !p.Key.startsWith('ingestion-state/'))).toEqual([]);
  });
});

describe('the result of the call (contracts/sync-protocol.contract.json)', () => {
  it('complete: an unchanged scope answers complete with partial false', async () => {
    const { deps } = setUp();
    expect(await scopeCall(EVENT, fixedContext(900_000), deps)).toEqual({ status: 'complete', partial: false });
  });

  it('complete: a listing with documents writes them and answers complete', async () => {
    const { s3, deps } = setUp({ adapterFor: () => new FakeAdapter(() => done([ref('a.md')])) });
    expect(await scopeCall(EVENT, fixedContext(900_000), deps)).toEqual({ status: 'complete', partial: false });
    expect(s3.objects.has('gitlab/g/p/a.md')).toBe(true);
    expect(s3.objects.has('gitlab/g/p/a.md.metadata.json')).toBe(true);
  });

  it('more: less than TIME_MARGIN_MS left stops the call before it reads a document', async () => {
    const { deps } = setUp({ adapterFor: () => new FakeAdapter(() => done([ref('a.md')])) });
    expect(await scopeCall(EVENT, fixedContext(TIME_MARGIN_MS), deps)).toEqual({ status: 'more' });
  });

  it('more: with 1 ms more than the margin the call reads', async () => {
    const { deps } = setUp({ adapterFor: () => new FakeAdapter(() => done([ref('a.md')])) });
    expect(await scopeCall(EVENT, fixedContext(TIME_MARGIN_MS + 1), deps)).toEqual({
      status: 'complete',
      partial: false,
    });
  });

  it('retry: a Retry-After that the call cannot sleep becomes retry with the seconds', async () => {
    const { deps } = setUp({ adapterFor: () => new FakeAdapter(() => ({ wait: 90, saved: null })) });
    expect(await scopeCall(EVENT, fixedContext(900_000), deps)).toEqual({ status: 'retry', retryAfterSeconds: 90 });
  });

  it('failed ListingUnavailable: the scope keeps its state and records unreadable; other scopes still run', async () => {
    const s3 = new FakeS3();
    const bad = setUp(
      {
        adapterFor: () =>
          new FakeAdapter(() => {
            throw new ListingUnavailable('HTTP 503 after retries');
          }),
      },
      s3,
    );
    expect(await scopeCall(EVENT, fixedContext(900_000), bad.deps)).toEqual({
      status: 'failed',
      error: 'ListingUnavailable',
    });
    expect(
      parseState('gitlab', SCOPE, new TextDecoder().decode(s3.objects.get(stateKey('gitlab', SCOPE))!.body)).unreadable,
    ).toMatchObject({ reason: 'HTTP 503 after retries' });
    expect(bad.errors.some((l) => l.startsWith('ASK_HIBA_INGEST_PROJECT_STALE '))).toBe(true);
    const good = setUp({}, s3);
    expect(await scopeCall({ ...EVENT, projectOrSpace: 'g/q' }, fixedContext(900_000), good.deps)).toEqual({
      status: 'complete',
      partial: false,
    });
  });

  it('failed DocumentReadFailed: an unread document below 3 runs', async () => {
    const { deps } = setUp({
      adapterFor: () =>
        new FakeAdapter(
          () => done([ref('a.md')]),
          (r) => ({ kind: 'unread', v: `blob-${r.key}`, reason: 'HTTP 503 after retries' }),
        ),
    });
    expect(await scopeCall(EVENT, fixedContext(900_000), deps)).toEqual({
      status: 'failed',
      error: 'DocumentReadFailed',
    });
  });

  it('complete with partial true when a document is held back', async () => {
    const { deps } = setUp({
      adapterFor: () =>
        new FakeAdapter(
          () => done([ref('a.md')]),
          (r) => ({ kind: 'permanent', v: `blob-${r.key}`, reason: 'not-utf8' }),
        ),
    });
    expect(await scopeCall(EVENT, fixedContext(900_000), deps)).toEqual({ status: 'complete', partial: true });
  });

  it('the adapter is built for the scope of the event, once per call', async () => {
    const built: string[] = [];
    const { deps } = setUp({
      adapterFor: (scope) => {
        built.push(scope);
        return new FakeAdapter();
      },
    });
    await scopeCall({ ...EVENT, projectOrSpace: 'g/q' }, fixedContext(900_000), deps);
    expect(built).toEqual(['g/q']);
  });
});

describe('errors that cross to Step Functions keep their name', () => {
  it('CorpusWriteRefused: the object changed under the call; the child ends unsafe on any error', async () => {
    const s3 = new FakeS3();
    const other = new TextEncoder().encode('# someone else');
    s3.objects.set('gitlab/g/p/a.md', { body: other, etag: md5Etag(other) });
    const { deps } = setUp({ adapterFor: () => new FakeAdapter(() => done([ref('a.md')])) }, s3);
    await expect(scopeCall(EVENT, fixedContext(900_000), deps)).rejects.toMatchObject({ name: 'CorpusWriteRefused' });
  });

  it('ScopeOwned: a live owner mark of another call stops the call and writes nothing', async () => {
    const s3 = new FakeS3();
    const held = {
      ...emptyState('gitlab', SCOPE),
      ownerMark: { invocation: 'someone-else', expiresAt: '2026-12-03T05:00:00Z' },
    };
    const body = new TextEncoder().encode(serializeState(held));
    s3.objects.set(stateKey('gitlab', SCOPE), { body, etag: md5Etag(body) });
    const { deps } = setUp({}, s3);
    await expect(scopeCall(EVENT, fixedContext(900_000), deps)).rejects.toMatchObject({ name: 'ScopeOwned' });
    expect(writes(s3)).toBe(0);
  });
});

describe('the owner mark follows the Lambda request id and the call start', () => {
  it('the owner mark invocation is awsRequestId and expiresAt is now + remaining + 60 s', async () => {
    const s3 = new FakeS3();
    const states: ScopeState[] = [];
    const inner = new StateStore(s3, 'corpus');
    const { deps } = setUp(
      {
        states: {
          read: (a, b) => inner.read(a, b),
          write: (a, b, body, etag) => {
            states.push(JSON.parse(body) as ScopeState);
            return inner.write(a, b, body, etag);
          },
        },
        adapterFor: () => new FakeAdapter(() => done([ref('a.md')])),
      },
      s3,
    );
    await scopeCall(EVENT, fixedContext(600_000, 'request-77'), deps);
    expect(states[0]!.ownerMark).toEqual({ invocation: 'request-77', expiresAt: '2026-12-03T03:11:00Z' });
    expect(states[states.length - 1]!.ownerMark).toBeNull();
  });
});

describe('the last good sync is read only for a failed listing', () => {
  const failing = (): FakeAdapter =>
    new FakeAdapter(() => {
      throw new ListingUnavailable('HTTP 500');
    });
  const unreadable = (s3: FakeS3) =>
    parseState('gitlab', SCOPE, new TextDecoder().decode(s3.objects.get(stateKey('gitlab', SCOPE))!.body)).unreadable;

  it('"" (no sync yet) becomes null', async () => {
    const s3 = new FakeS3();
    const lock = new Lock(OWNER, '');
    await scopeCall(EVENT, fixedContext(900_000), setUp({ lock, adapterFor: failing }, s3).deps);
    expect(unreadable(s3)).toMatchObject({ lastGoodSync: null });
    expect(lock.snapshotReads).toBe(1);
  });

  it('a recorded snapshot is kept as the last good sync', async () => {
    const s3 = new FakeS3();
    await scopeCall(
      EVENT,
      fixedContext(900_000),
      setUp({ lock: new Lock(OWNER, '2026-12-01T03:00:00Z'), adapterFor: failing }, s3).deps,
    );
    expect(unreadable(s3)).toMatchObject({ lastGoodSync: '2026-12-01T03:00:00Z' });
  });

  it('a call that lists fine never reads it', async () => {
    const lock = new Lock(OWNER, 'x');
    await scopeCall(EVENT, fixedContext(900_000), setUp({ lock }).deps);
    expect(lock.snapshotReads).toBe(0);
  });
});

describe('ASK_HIBA_INGEST_SCOPE_DONE', () => {
  const payload = (lines: string[]) =>
    lines
      .filter((l) => l.startsWith(`${SCOPE_DONE_LOG_TERM} `))
      .map((l) => JSON.parse(l.slice(SCOPE_DONE_LOG_TERM.length + 1)) as Record<string, unknown>);

  it('1 line per call with the request counters and the state size', async () => {
    const { info, deps } = setUp({
      adapterFor: () => new FakeAdapter(() => done([ref('a.md')])),
      stats: () => ({ calls: 7, http429: 2, rateRemaining: '9' }),
    });
    await scopeCall(EVENT, fixedContext(900_000), deps);
    const lines = payload(info);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      source: 'gitlab',
      projectOrSpace: SCOPE,
      status: 'complete',
      partial: false,
      calls: 7,
      http429: 2,
      rateRemaining: '9',
    });
    expect(lines[0]!.stateBytes).toBeGreaterThan(0);
  });

  it('the counters are read when the line is written, after the requests', async () => {
    let calls = 0;
    const { info, deps } = setUp({
      adapterFor: () =>
        new FakeAdapter(() => {
          calls = 3;
          return done();
        }),
      stats: () => ({ calls, http429: 0, rateRemaining: null }),
    });
    await scopeCall(EVENT, fixedContext(900_000), deps);
    expect(payload(info)[0]).toMatchObject({ calls: 3, http429: 0, rateRemaining: null });
  });
});
