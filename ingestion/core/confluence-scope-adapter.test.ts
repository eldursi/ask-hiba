// The Confluence adapter of the scope run. A fake Confluence REST v2
// behind `fetch` (support/confluence-api.ts), fake S3 stores and the real scope run (support/adapter-run.ts).
// Covers: only current pages, a version, title or label change is read, a moved page, a label flip with the same
// body writes only the metadata file (the label phases continue between requests), a failed listing keeps
// everything, an inventory drops records of missing keys, export_view, a paused listing resumes, and the parent
// id is not in the token.
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfluenceScopeAdapter, pageToken, parsePageToken } from './confluence-scope-adapter.js';
import { ListingUnavailable } from './errors.js';
import { plan } from './plan.js';
import { RetryPolicy } from './retry.js';
import type { Listing } from './scope-adapter.js';
import {
  emptyState,
  type ConfluenceCursor,
  type ConfluenceLabelPagesListing,
  type DocRecord,
  type ListingStage,
  type ScopeState,
} from './state.js';
import { ConfluenceHttpSource } from '../sources/confluence-client.js';
import { Bucket, owner } from '../tests/support/adapter-run.js';
import { ConfluenceApi, type FakePage, type FakeSpace } from '../tests/support/confluence-api.js';
import { errorResponse, noSleepRetry, jsonResponse, noWaitRetry } from '../tests/support/fake-http.js';

const SPACE = 'ENG';
const BASE = 'https://acme.atlassian.net';
const never = (): boolean => false;
const sha8 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 8);
const record = (v: string): DocRecord => ({ v, body: { sha: 's', etag: '"e"' }, meta: { sha: 'm', etag: '"f"' } });
const page = (title: string, version = 1, extra: Partial<FakePage> = {}): FakePage => ({ title, version, ...extra });
const eng = (pages: Record<string, FakePage>): Record<string, FakeSpace> => ({ [SPACE]: { id: '99', pages } });
const target: ConfluenceCursor = { spaceId: '99' };

afterEach(() => vi.unstubAllGlobals());

type Intercept = (url: URL, n: number) => Response | undefined;

const make = (
  spaces: Record<string, FakeSpace>,
  o: { pageSize?: number; retry?: RetryPolicy; intercept?: Intercept } = {},
) => {
  const api = new ConfluenceApi(spaces);
  api.pageSize = o.pageSize ?? 0;
  let n = 0;
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) =>
    o.intercept?.(new URL(String(input)), ++n) ?? api.fetch(input, init)) as typeof fetch;
  vi.stubGlobal('fetch', fetchFn);
  const source = new ConfluenceHttpSource({
    baseUrl: BASE,
    email: 'e',
    apiToken: 't',
    retry: o.retry ?? noWaitRetry(),
  });
  return {
    api,
    source,
    serve: () => vi.stubGlobal('fetch', fetchFn),
    adapter: (space = SPACE) => new ConfluenceScopeAdapter(source, space),
  };
};

const stateWith = (patch: Partial<ScopeState> = {}): ScopeState => ({
  ...emptyState('confluence', SPACE),
  cursor: target,
  ...patch,
});
const listingOf = (outcome: Awaited<ReturnType<ConfluenceScopeAdapter['list']>>): Listing => {
  if (!('done' in outcome)) throw new Error(`not a finished listing: ${JSON.stringify(outcome)}`);
  return outcome.done;
};
const waiting = (): RetryPolicy => noSleepRetry();
const key = (id: string): string => `${id}.html`;
/** A `shouldStop` that answers `true` at the n-th check (1-based) and `false` otherwise. */
const stopAt = (...checks: number[]): (() => boolean) => {
  let n = 0;
  return () => checks.includes(++n);
};

describe('the change token', () => {
  it('is <version>:<0|1>:<8 hex of the SHA-256 of the title>', () => {
    expect(pageToken(3, true, 'Hello')).toBe(`3:1:${sha8('Hello')}`);
    expect(pageToken(12, false, 'Grüße – ok')).toBe(`12:0:${sha8('Grüße – ok')}`);
    expect(pageToken(1, false, 'A')).toMatch(/^1:0:[0-9a-f]{8}$/);
  });

  it('changes with the version, the label flag and the title, and has no parent id', () => {
    const base = pageToken(1, false, 'A');
    expect(new Set([base, pageToken(2, false, 'A'), pageToken(1, true, 'A'), pageToken(1, false, 'B')]).size).toBe(4);
  });

  it('parsePageToken decodes valid tokens and rejects malformed ones', () => {
    expect(parsePageToken(pageToken(1, false, 'Alpha'))).toEqual({ version: 1, deprecated: false });
    expect(parsePageToken(pageToken(42, true, 'Grüße – ok'))).toEqual({ version: 42, deprecated: true });
    for (const bad of [
      '',
      '1',
      '1:0',
      '1:2:abcdef01',
      '-1:0:abcdef01',
      'abc:0:abcdef01',
      '1:0:ABCDEF01',
      '1:0:abcd',
      '1:0:abcdef01:extra',
      '99999999999999999999:0:abcdef01',
    ]) {
      expect(() => parsePageToken(bad), bad).toThrow(RangeError);
    }
  });
});

describe('which pages are refs', () => {
  const refsFor = async (stored: Record<string, FakePage>, now: Record<string, FakePage>) => {
    const docs = Object.fromEntries(
      Object.entries(stored).map(([id, p]) => [
        key(id),
        record(pageToken(p.version, (p.labels ?? []).includes('deprecated'), p.title)),
      ]),
    );
    const { adapter } = make(eng(now));
    return listingOf(await adapter().list(stateWith({ docs }), SPACE, null, never));
  };
  const base = { '101': page('Alpha'), '102': page('Beta') };

  it('an unchanged page leads to no read', async () => {
    const out = await refsFor(base, base);
    expect(out).toMatchObject({ kind: 'inventory', target, refs: [], removals: [] });
  });

  it('a version bump leads to 1 read, with the new token as v', async () => {
    const out = await refsFor(base, { ...base, '101': page('Alpha', 2) });
    expect(out.refs).toEqual([{ key: '101.html', pageId: '101', title: 'Alpha', v: pageToken(2, false, 'Alpha') }]);
  });

  it('a title change leads to 1 read', async () => {
    const out = await refsFor(base, { ...base, '102': page('Beta renamed') });
    expect(out.refs).toEqual([
      { key: '102.html', pageId: '102', title: 'Beta renamed', v: pageToken(1, false, 'Beta renamed') },
    ]);
  });

  it('a label flip leads to 1 read, in both directions', async () => {
    const on = await refsFor(base, { ...base, '101': page('Alpha', 1, { labels: ['deprecated'] }) });
    expect(on.refs).toEqual([{ key: '101.html', pageId: '101', title: 'Alpha', v: pageToken(1, true, 'Alpha') }]);
    const off = await refsFor({ ...base, '101': page('Alpha', 1, { labels: ['deprecated'] }) }, base);
    expect(off.refs).toEqual([{ key: '101.html', pageId: '101', title: 'Alpha', v: pageToken(1, false, 'Alpha') }]);
  });

  it('a parent change alone leads to no read', async () => {
    const out = await refsFor(base, {
      '101': page('Alpha', 1, { parentId: '555' }),
      '102': page('Beta', 1, { parentId: '777' }),
    });
    expect(out.refs).toEqual([]);
  });

  it('a new page and a key in refetch are refs; a stored key the listing lacks is a removal', async () => {
    const docs = { '101.html': record(pageToken(1, false, 'Alpha')), '103.html': record('1:0:abcdabcd') };
    const { adapter } = make(eng({ '101': page('Alpha'), '102': page('Beta') }));
    const out = listingOf(await adapter().list(stateWith({ docs, refetch: ['101.html'] }), SPACE, null, never));
    expect(out.refs.map((r) => r.key)).toEqual(['101.html', '102.html']);
    expect(out.removals).toEqual(['103.html']);
  });

  it('a page whose record is held back as unread-3-runs is a ref even when its token equals the stored one', async () => {
    const docs = { '101.html': record(pageToken(1, false, 'Alpha')) };
    const heldBack = {
      '101.html': { v: '1:0:00000000', reason: 'unread-3-runs', at: '2026-12-03T01:00:00Z', run: owner(1) },
    } as const;
    const { adapter } = make(eng({ '101': page('Alpha') }));
    const out = listingOf(await adapter().list(stateWith({ docs, heldBack }), SPACE, null, never));
    expect(out.refs.map((r) => r.key)).toEqual(['101.html']);
  });

  // The Confluence revert case, as for GitLab. Stored with the label (Y); the label is removed, and the
  // page is held back over budget at X; the label comes back, so the listing gives Y again. Y equals `docs.v`.
  describe('a held-back page whose token differs from the held-back one is read again', () => {
    const stored = pageToken(7, true, 'Alpha');
    const heldAt = pageToken(7, false, 'Alpha');
    const plannedReads = async (labels: string[]): Promise<(string | null)[]> => {
      const heldBack = {
        '101.html': { v: heldAt, reason: 'metadata-over-budget', at: '2026-12-03T01:00:00Z', run: owner(1) },
      } as const;
      const state = stateWith({ docs: { '101.html': record(stored) }, heldBack, refetch: [] });
      const { adapter } = make(eng({ '101': page('Alpha', 7, { labels }) }));
      return plan(state, await adapter().list(state, SPACE, null, never), {
        id: owner(2),
        at: '2026-12-03T02:00:00Z',
      }).refs.map((r) => r.v);
    };

    it('listed at the stored token, not the held-back one: the planner plans a read', async () => {
      expect(await plannedReads(['deprecated'])).toEqual([stored]);
    });

    it('listed at the held-back token: the planner plans no read (sameVersion)', async () => {
      expect(await plannedReads([])).toEqual([]);
    });
  });

  it('a trashed page is not listed, so it is a removal', async () => {
    const docs = { '101.html': record(pageToken(1, false, 'Alpha')), '102.html': record(pageToken(1, false, 'Beta')) };
    const { api, adapter } = make(eng({ '101': page('Alpha'), '102': page('Beta', 1, { status: 'trashed' }) }));
    const out = listingOf(await adapter().list(stateWith({ docs }), SPACE, null, never));
    expect(out.removals).toEqual(['102.html']);
    expect(new URL(api.urls[0]!).searchParams.get('status')).toBe('current');
    expect(new URL(api.urls[0]!).searchParams.get('limit')).toBe('250');
  });

  it('the space id is resolved once: with a cursor there is no space request, without one there is 1', async () => {
    const withCursor = make(eng({ '101': page('A') }));
    await withCursor.adapter().list(stateWith(), SPACE, null, never);
    expect(withCursor.api.kinds()).toEqual(['pages', 'labels']); // no deprecated label: the last 2 phases cost 1 call
    const without = make(eng({ '101': page('A') }));
    const out = listingOf(await without.adapter().list(emptyState('confluence', SPACE), SPACE, null, never));
    expect(without.api.kinds()).toEqual(['space', 'pages', 'labels']);
    expect(out.target).toEqual({ spaceId: '99' });
  });
});

describe('labels: every label named deprecated counts', () => {
  it('a my: label and the global label both flag their pages: the union of their pages', async () => {
    const pages = {
      '101': page('Alpha', 1, { labels: ['my:deprecated'] }),
      '102': page('Beta', 1, { labels: ['deprecated'] }),
      '103': page('Gamma'),
    };
    const { api, adapter } = make(eng(pages));
    const out = listingOf(await adapter().list(stateWith(), SPACE, null, never));
    expect(out.refs).toEqual([
      { key: '101.html', pageId: '101', title: 'Alpha', v: pageToken(1, true, 'Alpha') },
      { key: '102.html', pageId: '102', title: 'Beta', v: pageToken(1, true, 'Beta') },
      { key: '103.html', pageId: '103', title: 'Gamma', v: pageToken(1, false, 'Gamma') },
    ]);
    expect(api.kinds()).toEqual(['pages', 'labels', 'labelPages', 'labelPages']);
  });

  it('a pause after the pages of the first label saves the label ids still to list, and the next call lists only those', async () => {
    const pages = {
      '101': page('Alpha', 1, { labels: ['my:deprecated'] }),
      '102': page('Beta', 1, { labels: ['deprecated'] }),
    };
    const { api, adapter } = make(eng(pages));
    const state = stateWith();
    const first = await adapter().list(state, SPACE, null, stopAt(2));
    expect(first).toMatchObject({
      paused: {
        phase: 'labelPages',
        labelIds: ['label-my-deprecated', 'label-global-deprecated'],
        next: null,
        labelled: [],
      },
    });
    const second = await adapter().list(state, SPACE, (first as { paused: ListingStage }).paused, stopAt(1));
    expect(second).toMatchObject({
      paused: { phase: 'labelPages', labelIds: ['label-global-deprecated'], next: null, labelled: ['101'] },
    });
    const done = listingOf(await adapter().list(state, SPACE, (second as { paused: ListingStage }).paused, never));
    expect(done.refs.map((r) => r.v)).toEqual([pageToken(1, true, 'Alpha'), pageToken(1, true, 'Beta')]);
    expect(api.kinds()).toEqual(['pages', 'labels', 'labelPages', 'labelPages']);
  });
});

describe('the label phases continue between requests', () => {
  const pages = {
    '101': page('Alpha', 1, { labels: ['deprecated'] }),
    '102': page('Beta', 1, { labels: ['deprecated'] }),
  };
  const fresh = (intercept?: Intercept, retry?: RetryPolicy) => make(eng(pages), { pageSize: 1, intercept, retry });
  const stageOf = (outcome: Awaited<ReturnType<ConfluenceScopeAdapter['list']>>): ListingStage => {
    if (!('paused' in outcome)) throw new Error(`not paused: ${JSON.stringify(outcome)}`);
    return outcome.paused;
  };

  it('pauses between the pages phase and the label phase, then inside labelPages; each call resumes at exactly that request', async () => {
    const { api, adapter } = fresh();
    const state = stateWith();
    // call 1: pages page 1, then the check before page 2 (false), then the check before the label request (true)
    const first = stageOf(await adapter().list(state, SPACE, null, stopAt(2)));
    expect(first).toEqual({
      stage: 'listing',
      kind: 'inventory',
      target,
      phase: 'label',
      next: null,
      found: [
        ['101', 1, 'Alpha'],
        ['102', 1, 'Beta'],
      ],
      labelIds: [],
    });
    expect(api.kinds()).toEqual(['pages', 'pages']);
    // call 2: the label request (never skipped), then stop before the first labelPages request: the label id is saved
    const second = stageOf(await adapter().list(state, SPACE, first, stopAt(1)));
    expect(second).toMatchObject({
      phase: 'labelPages',
      labelIds: ['label-global-deprecated'],
      next: null,
      labelled: [],
    });
    expect(api.kinds()).toEqual(['pages', 'pages', 'labels']);
    // call 3: the next call has the id and makes no second label request: 1 labelPages request, then stop inside labelPages
    const third = stageOf(await adapter().list(state, SPACE, second, stopAt(1)));
    expect(third).toMatchObject({ phase: 'labelPages', labelIds: ['label-global-deprecated'], labelled: ['101'] });
    expect((third as ConfluenceLabelPagesListing).next).toContain('cursor=1');
    expect(api.kinds()).toEqual(['pages', 'pages', 'labels', 'labelPages']);
    // call 4: the last labelPages request, from the saved cursor
    const done = listingOf(await adapter().list(state, SPACE, third, never));
    expect(api.kinds()).toEqual(['pages', 'pages', 'labels', 'labelPages', 'labelPages']);
    expect(done.refs.map((r) => r.v)).toEqual([pageToken(1, true, 'Alpha'), pageToken(1, true, 'Beta')]);
    // the same listing as 1 call that never stops
    const whole = make(eng(pages), { pageSize: 1 });
    expect(listingOf(await whole.adapter().list(state, SPACE, null, never))).toEqual(done);
  });

  it('a paused pages listing resumes at the saved URL, with no request before it', async () => {
    const { api, adapter } = make(eng({ '101': page('A'), '102': page('B'), '103': page('C') }), { pageSize: 1 });
    const saved = stageOf(await adapter().list(stateWith(), SPACE, null, stopAt(1)));
    expect(saved).toMatchObject({ phase: 'pages', found: [['101', 1, 'A']] });
    const next = (saved as { next: string }).next;
    expect(next).toContain('cursor=1');
    const before = api.urls.length;
    const out = listingOf(await adapter().list(stateWith(), SPACE, saved, never));
    expect(api.urls[before]).toBe(next);
    expect(out.refs.map((r) => r.key)).toEqual(['101.html', '102.html', '103.html']);
  });

  it('a pause before the first request saved is possible after the space id: the saved listing holds the target', async () => {
    const { api, adapter } = make(eng(pages), { pageSize: 1 });
    const saved = stageOf(await adapter().list(emptyState('confluence', SPACE), SPACE, null, () => true));
    expect(saved).toEqual({ stage: 'listing', kind: 'inventory', target, phase: 'pages', next: null, found: [] });
    expect(api.kinds()).toEqual(['space']);
  });

  it('a Retry-After of 120 s inside labelPages returns the wait and keeps the labelled ids so far', async () => {
    let labelPageRequests = 0;
    const intercept: Intercept = (url) =>
      /\/labels\/[^/]+\/pages$/.test(url.pathname) && ++labelPageRequests === 2
        ? new Response('x', { status: 429, headers: { 'retry-after': '120' } })
        : undefined;
    const { adapter } = fresh(intercept, waiting());
    const out = await adapter().list(stateWith(), SPACE, null, never);
    expect(out).toMatchObject({
      wait: 120,
      saved: { phase: 'labelPages', labelIds: ['label-global-deprecated'], labelled: ['101'] },
    });
    expect((out as { saved: { next: string } }).saved.next).toContain('cursor=1');
  });

  it('a long wait at the space id has nothing to save; at the first pages request it saves the target', async () => {
    const asked =
      (pattern: RegExp): Intercept =>
      (url) =>
        pattern.test(url.pathname) ? new Response('x', { status: 429, headers: { 'retry-after': '90' } }) : undefined;
    const atSpace = make(eng(pages), { intercept: asked(/\/spaces$/), retry: waiting() });
    expect(await atSpace.adapter().list(emptyState('confluence', SPACE), SPACE, null, never)).toEqual({
      wait: 90,
      saved: null,
    });
    const atPages = make(eng(pages), { intercept: asked(/\/pages$/), retry: waiting() });
    expect(await atPages.adapter().list(stateWith(), SPACE, null, never)).toEqual({
      wait: 90,
      saved: { stage: 'listing', kind: 'inventory', target, phase: 'pages', next: null, found: [] },
    });
    const atLabels = make(eng(pages), { intercept: asked(/\/content\/labels$/), retry: waiting() });
    expect(await atLabels.adapter().list(stateWith(), SPACE, null, never)).toMatchObject({
      wait: 90,
      saved: { phase: 'label', next: null, labelIds: [] },
    });
  });

  it('a space whose label list has a second page is followed to the label', async () => {
    const two = eng({ '101': page('A', 1, { labels: ['howto', 'deprecated'] }) });
    const { api, adapter } = make(two, { pageSize: 1 });
    const out = listingOf(await adapter().list(stateWith(), SPACE, null, never));
    expect(out.refs[0]!.v).toBe(pageToken(1, true, 'A'));
    expect(api.kinds()).toEqual(['pages', 'labels', 'labels', 'labelPages']);
  });
});

describe('a failed listing is ListingUnavailable, never a partial set', () => {
  const failing =
    (pattern: RegExp): Intercept =>
    (url) =>
      pattern.test(url.pathname) ? errorResponse(503) : undefined;
  const spaces = eng({ '101': page('A', 1, { labels: ['deprecated'] }), '102': page('B') });

  it.each([
    ['a listing page', /\/spaces\/[^/]+\/pages$/],
    ['the label find', /\/content\/labels$/],
    ['a label page', /\/labels\/[^/]+\/pages$/],
    ['the space id', /\/spaces$/],
  ])('%s that fails after retries throws', async (_name, pattern) => {
    const { adapter } = make(spaces, { intercept: failing(pattern) });
    const state = pattern.test('/wiki/api/v2/spaces') ? emptyState('confluence', SPACE) : stateWith();
    await expect(adapter().list(state, SPACE, null, never)).rejects.toBeInstanceOf(ListingUnavailable);
  });

  it('the run removes nothing and keeps the records', async () => {
    const bucket = new Bucket('confluence');
    const good = make(spaces);
    await bucket.run(good.adapter(), SPACE, 1);
    const stored = bucket.corpusKeys();
    const before = bucket.state(SPACE);
    const bad = make(spaces, { intercept: failing(/\/content\/labels$/) });
    expect(await bucket.run(bad.adapter(), SPACE, 2)).toEqual({ status: 'failed', error: 'ListingUnavailable' });
    expect(bucket.corpusKeys()).toEqual(stored);
    expect(bucket.state(SPACE).docs).toEqual(before.docs);
    expect(bucket.state(SPACE).unreadable).toMatchObject({ since: '2026-12-03T03:00:00Z' });
  });
});

describe('read', () => {
  it('returns the document with the token of the listing as v; export_view only', async () => {
    const { api, adapter } = make(eng({ '101': page('Alpha', 4, { html: '<p>body</p>' }) }));
    const token = pageToken(4, false, 'Alpha');
    const result = await adapter().read({ key: '101.html', pageId: '101', title: 'Alpha', v: token }, target);
    expect(result).toMatchObject({ kind: 'read', v: token });
    if (result.kind !== 'read') throw new Error('not read');
    expect(result.doc.body).toContain('<p>body</p>');
    expect(result.doc.body).toContain('<h1>Alpha</h1>');
    const attributes = JSON.parse(result.doc.metadata).metadataAttributes;
    expect(attributes.page_id.value.stringValue).toBe('101');
    expect(attributes.space.value.stringValue).toBe(SPACE);
    expect(attributes.deprecated.value.booleanValue).toBe(false);
    expect(new URL(api.urls[0]!).searchParams.get('body-format')).toBe('export_view');
  });

  it('a read that fails after retries is unread with the same token', async () => {
    const { api, adapter } = make(eng({ '101': page('Alpha') }));
    api.readFailures.set('101', 503);
    const token = pageToken(1, false, 'Alpha');
    expect(await adapter().read({ key: '101.html', pageId: '101', title: 'Alpha', v: token }, target)).toMatchObject({
      kind: 'unread',
      v: token,
    });
  });

  it('a long Retry-After on a page read is a WaitRequired for the scope run', async () => {
    const intercept: Intercept = () => new Response('x', { status: 429, headers: { 'retry-after': '77' } });
    const { adapter } = make(eng({ '101': page('Alpha') }), { intercept, retry: waiting() });
    await expect(
      adapter().read({ key: '101.html', pageId: '101', title: 'Alpha', v: '1:0:aaaaaaaa' }, target),
    ).rejects.toMatchObject({ name: 'WaitRequired', seconds: 77 });
  });
});

describe('the real scope run with the Confluence adapter (fakes only)', () => {
  it('a page read that has no title takes the title of the listing, also after a pause between listing and read', async () => {
    const noTitle: Intercept = (url) =>
      url.pathname.endsWith('/pages/101')
        ? jsonResponse({
            id: '101',
            parentId: '',
            version: { number: 1, createdAt: '2026-01-02T03:04:05.000Z' },
            body: { export_view: { value: '<p>x</p>' } },
            labels: { results: [] },
            _links: { base: 'https://acme.atlassian.net/wiki', webui: '/x' },
          })
        : undefined;
    const bucket = new Bucket('confluence');
    const { adapter } = make(eng({ '101': page('Alpha') }), { intercept: noTitle });
    // the 3rd time check is the one before the first read: stop there, so the refs are saved in the state file
    expect(await bucket.run(adapter(), SPACE, 1, { shouldStop: stopAt(3) })).toEqual({ status: 'more' });
    expect(bucket.state(SPACE).listing).toMatchObject({ stage: 'fetching' });
    expect(await bucket.run(adapter(), SPACE, 1)).toEqual({ status: 'complete', partial: false });
    const attributes = JSON.parse(bucket.text('confluence/ENG/101.html.metadata.json')!).metadataAttributes;
    expect(attributes.title.value.stringValue).toBe('Alpha');
  });

  const twoSpaces = (): Record<string, FakeSpace> => ({
    ENG: { id: '99', pages: { '101': page('Alpha'), '102': page('Beta') } },
    OPS: { id: '77', pages: { '201': page('Runbook') } },
  });

  it('a changed address shape rewrites no stored page: an unchanged page is not read, and a page removed at the source is deleted', async () => {
    const bucket = new Bucket('confluence');
    const first = make({ ENG: { id: '99', pages: { '101': page('Alpha'), '102': page('Beta') } } });
    expect(await bucket.run(first.adapter(), SPACE, 1)).toEqual({ status: 'complete', partial: false });
    const stored = bucket.text('confluence/ENG/101.html.metadata.json');
    // Run 2: 102 is gone, and every page read would now answer another address and a long title (the new shape).
    const intercept: Intercept = (url) =>
      url.pathname.includes('/api/v2/pages/')
        ? jsonResponse({
            title: 'Alpha',
            version: { number: 1 },
            body: { export_view: { value: '<p>x</p>' } },
            _links: { base: `${BASE}/wiki/`, webui: 'other/shape' },
          })
        : undefined;
    const second = make({ ENG: { id: '99', pages: { '101': page('Alpha') } } }, { intercept });
    const puts = bucket.s3.puts.length;
    expect(await bucket.run(second.adapter(), SPACE, 2)).toEqual({ status: 'complete', partial: false });
    expect(bucket.corpusPuts(puts)).toEqual([]); // no rewrite
    expect(bucket.text('confluence/ENG/101.html.metadata.json')).toBe(stored);
    expect(second.api.kinds()).not.toContain('page'); // 101 was not read again
    expect(bucket.corpusKeys()).toEqual(['confluence/ENG/101.html', 'confluence/ENG/101.html.metadata.json']); // 102 deleted
  });

  it('2 spaces, 2 runs: run 1 writes, run 2 writes 0 objects and makes only the listing calls', async () => {
    const bucket = new Bucket('confluence');
    const { api, adapter } = make(twoSpaces());
    for (const space of ['ENG', 'OPS'])
      expect(await bucket.run(adapter(space), space, 1)).toEqual({ status: 'complete', partial: false });
    expect(bucket.corpusKeys()).toEqual([
      'confluence/ENG/101.html',
      'confluence/ENG/101.html.metadata.json',
      'confluence/ENG/102.html',
      'confluence/ENG/102.html.metadata.json',
      'confluence/OPS/201.html',
      'confluence/OPS/201.html.metadata.json',
    ]);
    expect(bucket.state('ENG').cursor).toEqual({ spaceId: '99' });
    const puts = bucket.s3.puts.length;
    const calls = api.urls.length;
    for (const space of ['ENG', 'OPS'])
      expect(await bucket.run(adapter(space), space, 2)).toEqual({ status: 'complete', partial: false });
    expect(bucket.s3.puts.length).toBe(puts);
    expect(api.kinds(calls)).toEqual(['pages', 'labels', 'pages', 'labels']);
  });

  it('keeps a page deprecated when its label is beyond the 50 embedded labels, then skips its unchanged version', async () => {
    const bucket = new Bucket('confluence');
    const labels = [...Array.from({ length: 50 }, (_, n) => `label-${n}`), 'deprecated'];
    const { api, adapter } = make(eng({ '101': page('Alpha', 1, { labels }) }));
    expect(await bucket.run(adapter(), SPACE, 1)).toEqual({ status: 'complete', partial: false });
    expect(
      JSON.parse(bucket.text('confluence/ENG/101.html.metadata.json')!).metadataAttributes.deprecated.value
        .booleanValue,
    ).toBe(true);
    expect(bucket.state(SPACE).docs['101.html']!.v).toBe(pageToken(1, true, 'Alpha'));
    const puts = bucket.s3.puts.length;
    expect(await bucket.run(adapter(), SPACE, 2)).toEqual({ status: 'complete', partial: false });
    expect(api.reads).toEqual(['101']);
    expect(bucket.corpusPuts(puts)).toEqual([]);
  });

  it('a label flip with the same body writes only the metadata file', async () => {
    const bucket = new Bucket('confluence');
    const { api, adapter } = make(eng({ '101': page('Alpha', 1, { html: '<p>same</p>' }) }));
    await bucket.run(adapter(), SPACE, 1);
    api.spaces.ENG!.pages['101']!.labels = ['deprecated'];
    const puts = bucket.s3.puts.length;
    expect(await bucket.run(adapter(), SPACE, 2)).toEqual({ status: 'complete', partial: false });
    expect(bucket.corpusPuts(puts)).toEqual(['confluence/ENG/101.html.metadata.json']);
    expect(
      JSON.parse(bucket.text('confluence/ENG/101.html.metadata.json')!).metadataAttributes.deprecated.value
        .booleanValue,
    ).toBe(true);
    expect(bucket.state(SPACE).docs['101.html']!.v).toBe(pageToken(1, true, 'Alpha'));
  });

  it('a version bump, a title change and a parent change: only the first two are read', async () => {
    const bucket = new Bucket('confluence');
    const { api, adapter } = make(eng({ '101': page('Alpha'), '102': page('Beta'), '103': page('Gamma') }));
    await bucket.run(adapter(), SPACE, 1);
    const pages = api.spaces.ENG!.pages;
    pages['101']!.version = 2;
    pages['102']!.title = 'Beta 2';
    pages['103']!.parentId = '999';
    const reads = api.reads.length;
    await bucket.run(adapter(), SPACE, 2);
    expect(api.reads.slice(reads)).toEqual(['101', '102']);
  });

  it('a page missing from the listing is removed with its metadata file; a trashed page too', async () => {
    const bucket = new Bucket('confluence');
    const { api, adapter } = make(eng({ '101': page('Alpha'), '102': page('Beta'), '103': page('Gamma') }));
    await bucket.run(adapter(), SPACE, 1);
    delete api.spaces.ENG!.pages['101'];
    api.spaces.ENG!.pages['102']!.status = 'trashed';
    expect(await bucket.run(adapter(), SPACE, 2)).toEqual({ status: 'complete', partial: false });
    expect(bucket.corpusKeys()).toEqual(['confluence/ENG/103.html', 'confluence/ENG/103.html.metadata.json']);
    expect(Object.keys(bucket.state(SPACE).docs)).toEqual(['103.html']);
  });

  it('a moved page ends under its new key only', async () => {
    const bucket = new Bucket('confluence');
    const spaces = twoSpaces();
    const { api, adapter } = make(spaces);
    for (const space of ['ENG', 'OPS']) await bucket.run(adapter(space), space, 1);
    api.spaces.OPS!.pages['101'] = api.spaces.ENG!.pages['101']!;
    delete api.spaces.ENG!.pages['101'];
    for (const space of ['ENG', 'OPS']) await bucket.run(adapter(space), space, 2);
    expect(bucket.corpusKeys().filter((k) => k.includes('101'))).toEqual([
      'confluence/OPS/101.html',
      'confluence/OPS/101.html.metadata.json',
    ]);
    expect(Object.keys(bucket.state('ENG').docs)).toEqual(['102.html']);
    expect(Object.keys(bucket.state('OPS').docs).sort()).toEqual(['101.html', '201.html']);
  });

  describe('identity: a failing read over runs', () => {
    const token = pageToken(1, false, 'Alpha');
    const failing = async () => {
      const bucket = new Bucket('confluence');
      const made = make(eng({ '101': page('Alpha'), '102': page('Beta') }));
      made.api.readFailures.set('101', 503);
      return { ...made, bucket };
    };

    it('a page whose read fails in 3 runs is held back with its token as v; the next import reads it once and a success releases it', async () => {
      const { api, adapter, bucket } = await failing();
      expect(await bucket.run(adapter(), SPACE, 1)).toEqual({ status: 'failed', error: 'DocumentReadFailed' });
      expect(bucket.state(SPACE).failures['101.html']).toEqual({ v: token, count: 1, run: owner(1) });
      expect(await bucket.run(adapter(), SPACE, 2)).toEqual({ status: 'failed', error: 'DocumentReadFailed' });
      expect(await bucket.run(adapter(), SPACE, 3)).toEqual({ status: 'complete', partial: true });
      const held = bucket.state(SPACE);
      expect(held.heldBack['101.html']).toMatchObject({ v: token, reason: 'unread-3-runs', run: owner(3) });
      expect(held.cursor).toEqual({ spaceId: '99' });
      expect(bucket.errors.filter((l) => l.startsWith('ASK_HIBA_INGEST_HELD_BACK'))).toHaveLength(1);

      api.readFailures.delete('101');
      const reads = api.reads.length;
      expect(await bucket.run(adapter(), SPACE, 4)).toEqual({ status: 'complete', partial: false });
      expect(api.reads.slice(reads)).toEqual(['101']);
      const released = bucket.state(SPACE);
      expect(released.heldBack).toEqual({});
      expect(released.docs['101.html']!.v).toBe(token);
    });

    it('a failed retry keeps the record and its token; a new version of the page (new token) is read at once and released', async () => {
      const { api, adapter, bucket } = await failing();
      for (const run of [1, 2, 3]) await bucket.run(adapter(), SPACE, run);
      expect(await bucket.run(adapter(), SPACE, 4)).toEqual({ status: 'complete', partial: true });
      expect(bucket.state(SPACE).heldBack['101.html']).toMatchObject({ v: token, run: owner(4) });
      api.spaces.ENG!.pages['101']!.version = 2;
      api.readFailures.delete('101');
      expect(await bucket.run(adapter(), SPACE, 4)).toEqual({ status: 'complete', partial: false }); // same import: still read
      expect(bucket.state(SPACE).docs['101.html']!.v).toBe(pageToken(2, false, 'Alpha'));
      expect(bucket.state(SPACE).heldBack).toEqual({});
    });

    it('an inventory that omits the failing page drops its record; a failed listing keeps it', async () => {
      const { api, adapter, bucket, serve } = await failing();
      for (const run of [1, 2, 3]) await bucket.run(adapter(), SPACE, run);
      const failedListing = make(eng({ '101': page('Alpha'), '102': page('Beta') }), {
        intercept: (url) => (/\/pages$/.test(url.pathname) ? errorResponse(503) : undefined),
      });
      expect(await bucket.run(failedListing.adapter(), SPACE, 4)).toEqual({
        status: 'failed',
        error: 'ListingUnavailable',
      });
      expect(bucket.state(SPACE).heldBack['101.html']).toBeDefined();
      serve(); // the client reads the global `fetch`: point it back at the healthy fake
      delete api.spaces.ENG!.pages['101'];
      expect(await bucket.run(adapter(), SPACE, 5)).toEqual({ status: 'complete', partial: false });
      const after = bucket.state(SPACE);
      expect(after.heldBack).toEqual({});
      expect(after.failures).toEqual({});
      expect(Object.keys(after.docs)).toEqual(['102.html']);
    });
  });

  it('a paused listing resumes through the scope run and writes the same documents', async () => {
    const bucket = new Bucket('confluence');
    const { adapter } = make(eng({ '101': page('Alpha', 1, { labels: ['deprecated'] }), '102': page('Beta') }), {
      pageSize: 1,
    });
    let calls = 0;
    const shouldStop = (): boolean => ++calls % 2 === 0; // false, true, false, true ...
    let result = await bucket.run(adapter(), SPACE, 1, { shouldStop });
    expect(result).toEqual({ status: 'more' });
    expect(bucket.state(SPACE).listing).toMatchObject({ stage: 'listing', phase: 'pages' });
    for (let n = 0; result.status === 'more' && n < 20; n++)
      result = await bucket.run(adapter(), SPACE, 1, { shouldStop });
    expect(result).toEqual({ status: 'complete', partial: false });
    expect(
      JSON.parse(bucket.text('confluence/ENG/101.html.metadata.json')!).metadataAttributes.deprecated.value
        .booleanValue,
    ).toBe(true);
    expect(Object.keys(bucket.state(SPACE).docs)).toEqual(['101.html', '102.html']);
  });
});
