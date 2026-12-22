// A Retry-After over 1 hour fails its project or space at once (GitLab and Confluence, a listing and a read).
// Real HTTP clients over fake APIs, the real adapters and the real scope run over a fake bucket. Exactly 3,600 s still waits.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfluenceScopeAdapter } from './confluence-scope-adapter.js';
import { GitLabScopeAdapter } from './gitlab-scope-adapter.js';
import { noSleepRetry, noWaitRetry, errorResponse } from '../tests/support/fake-http.js';
import type { ScopeAdapter } from './scope-adapter.js';
import { WaitRequired } from './retry.js';
import { serializeMetadata } from './metadata.js';
import type { ListOutcome, ReadResult, Ref } from './scope-adapter.js';
import type { ScopeState } from './state.js';
import { ConfluenceHttpSource } from '../sources/confluence-client.js';
import { GitLabHttpSource } from '../sources/gitlab-client.js';
import { Bucket } from '../tests/support/adapter-run.js';
import { ConfluenceApi, type FakePage } from '../tests/support/confluence-api.js';
import { GitLabApi, type FileContent } from '../tests/support/gitlab-api.js';
import { PROJECT_STALE_LOG_TERM, type SyncSource } from '../../contracts/runtime-constants.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Where = 'listing' | 'read';
type Intercept = (url: URL) => Response | undefined;

interface Harness {
  readonly source: SyncSource;
  readonly scope: string;
  readonly changed: string;
  readonly gone: string;
  adapter(version: 'before' | 'after', block?: { where: Where; retryAfter: string }): ScopeAdapter;
}

const blockWith =
  (block: { where: Where; retryAfter: string } | undefined, matches: Record<Where, (url: URL) => boolean>): Intercept =>
  (url) =>
    block && matches[block.where](url) ? errorResponse(429, block.retryAfter) : undefined;

const gitlab = (): Harness => {
  const project = 'team/repo';
  const files: Record<'before' | 'after', Record<string, FileContent>> = {
    before: { 'a.md': '# A\nold', 'gone.md': '# G\nx', 'keep.md': '# K\nk' },
    after: { 'a.md': '# A\nnew', 'keep.md': '# K\nk' },
  };
  return {
    source: 'gitlab',
    scope: project,
    changed: 'a.md',
    gone: 'gone.md',
    adapter(version, block) {
      const api = new GitLabApi({ [project]: files[version] });
      const intercept = blockWith(block, {
        listing: (u) => u.pathname.endsWith('/repository/tree'),
        read: (u) => u.pathname.includes('/repository/files/'),
      });
      vi.stubGlobal(
        'fetch',
        (async (input: string | URL | Request, init?: RequestInit) =>
          intercept(new URL(String(input))) ?? api.fetch(input, init)) as typeof fetch,
      );
      const retry = block ? noSleepRetry() : noWaitRetry();
      return new GitLabScopeAdapter(
        new GitLabHttpSource({ baseUrl: 'https://gitlab.example.com', token: 't', retry }),
        project,
      );
    },
  };
};

const confluence = (): Harness => {
  const space = 'ENG';
  const page = (title: string, version: number, extra: Partial<FakePage> = {}): FakePage => ({
    title,
    version,
    ...extra,
  });
  const spaces = {
    before: { ENG: { id: '99', pages: { '101': page('Alpha', 1), '102': page('Gone', 1), '103': page('Keep', 1) } } },
    after: { ENG: { id: '99', pages: { '101': page('Alpha', 2), '103': page('Keep', 1) } } },
  };
  return {
    source: 'confluence',
    scope: space,
    changed: '101.html',
    gone: '102.html',
    adapter(version, block) {
      const api = new ConfluenceApi(spaces[version]);
      const intercept = blockWith(block, {
        listing: (u) => /\/spaces\/[^/]+\/pages$/.test(u.pathname),
        read: (u) => /\/pages\/\d+$/.test(u.pathname),
      });
      vi.stubGlobal(
        'fetch',
        (async (input: string | URL | Request, init?: RequestInit) =>
          intercept(new URL(String(input))) ?? api.fetch(input, init)) as typeof fetch,
      );
      const retry = block ? noSleepRetry() : noWaitRetry();
      return new ConfluenceScopeAdapter(
        new ConfluenceHttpSource({ baseUrl: 'https://acme.atlassian.net', email: 'e', apiToken: 't', retry }),
        space,
      );
    },
  };
};

const corpusOf = (bucket: Bucket): Record<string, string | undefined> =>
  Object.fromEntries(bucket.corpusKeys().map((k) => [k, bucket.text(k)]));
const inTwoHours = (): string => new Date(Date.now() + 2 * 3600 * 1000).toUTCString();

/** The label, the `Retry-After` header and the seconds it asks for (`null`: an HTTP date, about 7,200 s). */
const ASKS: [string, () => string, number | null][] = [
  ['3,601 s', () => '3601', 3601],
  ['an HTTP date 2 hours ahead', inTwoHours, null],
  ['Number.MAX_SAFE_INTEGER', () => String(Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER],
];

interface Stored {
  bucket: Bucket;
  before: ScopeState;
  corpus: Record<string, string | undefined>;
}
const stored = async (h: Harness): Promise<Stored> => {
  const bucket = new Bucket(h.source);
  expect(await bucket.run(h.adapter('before'), h.scope, 1)).toEqual({ status: 'complete', partial: false });
  return { bucket, before: bucket.state(h.scope), corpus: corpusOf(bucket) };
};

describe.each([
  ['gitlab', gitlab],
  ['confluence', confluence],
] as const)('%s: a Retry-After over 1 hour', (_name, makeHarness) => {
  // A listing that fails plans nothing, so it removes nothing. A read comes after the removals of its run, which stay done.
  const kept = (h: Harness, where: Where, before: ScopeState, corpus: Record<string, string | undefined>) => ({
    docs:
      where === 'listing' ? before.docs : Object.fromEntries(Object.entries(before.docs).filter(([k]) => k !== h.gone)),
    corpus:
      where === 'listing' ? corpus : Object.fromEntries(Object.entries(corpus).filter(([k]) => !k.includes(h.gone))),
  });
  const failed = { listing: 'ListingUnavailable', read: 'DocumentReadFailed' } as const;

  describe.each(['listing', 'read'] as const)('in a %s', (where) => {
    it('3,600 s still waits: the result is retry with 3,600 and progress is saved', async () => {
      const h = makeHarness();
      const { bucket, before, corpus } = await stored(h);
      const result = await bucket.run(h.adapter('after', { where, retryAfter: '3600' }), h.scope, 2);
      expect(result).toEqual({ status: 'retry', retryAfterSeconds: 3600 });
      const after = bucket.state(h.scope);
      const expected = kept(h, where, before, corpus);
      expect(after).toMatchObject({
        docs: expected.docs,
        cursor: before.cursor,
        ownerMark: null,
        inFlight: [],
        unreadable: null,
      });
      expect(corpusOf(bucket)).toEqual(expected.corpus);
    });

    it.each(ASKS)('%s fails the scope at once and changes nothing stored', async (_label, ask, seconds) => {
      const h = makeHarness();
      const { bucket, before, corpus } = await stored(h);
      const result = await bucket.run(h.adapter('after', { where, retryAfter: ask() }), h.scope, 2);
      expect(result).toEqual({ status: 'failed', error: failed[where] });
      // Nothing marked deprecated, no document written, no new deletion.
      const expected = kept(h, where, before, corpus);
      expect(corpusOf(bucket)).toEqual(expected.corpus);
      if (where === 'listing') expect(bucket.corpusKeys().some((k) => k.includes(h.gone))).toBe(true);
      const after = bucket.state(h.scope);
      expect(after).toMatchObject({
        docs: expected.docs,
        cursor: before.cursor,
        heldBack: {},
        failures: {},
        refetch: [],
        inFlight: [],
        ownerMark: null,
      });
      // The progress stays: the next import resumes it.
      expect(after.listing).toMatchObject({ stage: where === 'listing' ? 'listing' : 'fetching' });
      const asked = seconds === null ? /\b7[12]\d\d\b/ : new RegExp(`\\b${seconds}\\b`);
      expect(bucket.errors).toHaveLength(1);
      expect(bucket.errors[0]).toMatch(asked);
      if (where === 'listing') {
        expect(bucket.errors[0]).toContain(PROJECT_STALE_LOG_TERM);
        expect(after.unreadable).toMatchObject({ reason: expect.stringMatching(asked) });
      } else {
        expect(bucket.errors[0]).toContain(h.source);
        expect(bucket.errors[0]).toContain(h.scope);
        expect(bucket.errors[0]).not.toContain(PROJECT_STALE_LOG_TERM);
        expect(after.unreadable).toBeNull();
      }
    });

    it('the next run completes when the source answers', async () => {
      const h = makeHarness();
      const { bucket, before } = await stored(h);
      expect(await bucket.run(h.adapter('after', { where, retryAfter: '3601' }), h.scope, 2)).toMatchObject({
        status: 'failed',
      });
      expect(await bucket.run(h.adapter('after'), h.scope, 3)).toEqual({ status: 'complete', partial: false });
      const after = bucket.state(h.scope);
      expect(after).toMatchObject({
        listing: null,
        unreadable: null,
        heldBack: {},
        failures: {},
        inFlight: [],
        ownerMark: null,
      });
      expect(Object.keys(after.docs)).not.toContain(h.gone);
      expect(bucket.corpusKeys().some((k) => k.includes(h.gone))).toBe(false);
      expect(after.docs[h.changed]!.v).not.toBe(before.docs[h.changed]!.v);
    });
  });

  it('a read over the limit is not a failed read: 4 runs in a row hold nothing back', async () => {
    const h = makeHarness();
    const { bucket, before } = await stored(h);
    const docs = Object.fromEntries(Object.entries(before.docs).filter(([k]) => k !== h.gone));
    for (let run = 2; run <= 5; run++) {
      expect(await bucket.run(h.adapter('after', { where: 'read', retryAfter: '7200' }), h.scope, run)).toEqual({
        status: 'failed',
        error: 'DocumentReadFailed',
      });
      expect(bucket.state(h.scope)).toMatchObject({ failures: {}, heldBack: {}, docs });
    }
    expect(await bucket.run(h.adapter('after'), h.scope, 6)).toEqual({ status: 'complete', partial: false });
    expect(bucket.state(h.scope).heldBack).toEqual({});
  });
});

describe('a read over the limit after other reads of the batch', () => {
  it('settles the documents already read, keeps the rest pending and fails the scope', async () => {
    const bucket = new Bucket('gitlab');
    const refs: Ref[] = ['a.md', 'b.md', 'c.md'].map((key) => ({ key, path: key, v: null }));
    const target = { branch: 'main', sha: 'c'.repeat(40) };
    const adapter: ScopeAdapter = {
      async list(): Promise<ListOutcome> {
        return { done: { kind: 'delta', target, refs, removals: [] } };
      },
      async read(ref: Ref): Promise<ReadResult> {
        if (ref.key === 'b.md') throw new WaitRequired(3601);
        return {
          kind: 'read',
          doc: { body: `text of ${ref.key}`, metadata: serializeMetadata({ title: ref.key, deprecated: false }) },
          v: `blob-${ref.key}`,
        };
      },
      retryRef: (key) => ({ key, path: key, v: null }),
    };
    expect(await bucket.run(adapter, 'team/repo', 1)).toEqual({ status: 'failed', error: 'DocumentReadFailed' });
    const state = bucket.state('team/repo');
    expect(Object.keys(state.docs)).toEqual(['a.md']);
    expect(state.listing).toMatchObject({ stage: 'fetching', pending: [{ key: 'b.md' }, { key: 'c.md' }] });
    expect(state).toMatchObject({ failures: {}, heldBack: {}, inFlight: [], ownerMark: null, cursor: null });
    expect(bucket.errors).toHaveLength(1);
  });
});
