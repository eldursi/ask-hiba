// The Confluence label read in phases, 1 request and 1 cursor each, and the
// check that the parent id changes no stored byte.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RetryPolicy } from '../core/retry.js';
import { buildPageMetadata, pageText } from '../core/confluence-content.js';
import { ConfluenceHttpSource } from './confluence-client.js';
import {
  errorResponse,
  fakeFetch,
  jsonResponse,
  noWaitRetry,
  type FakeFetch,
  type Route,
} from '../tests/support/fake-http.js';

const BASE = 'https://acme.atlassian.net';
const API = `${BASE}/wiki/api/v2`;

const api = (route: Route): FakeFetch => {
  return fakeFetch(route);
};

afterEach(() => vi.unstubAllGlobals());

const sourceFor = (fake: FakeFetch, retry: RetryPolicy = noWaitRetry()): ConfluenceHttpSource => {
  vi.stubGlobal('fetch', fake.fetch);
  return new ConfluenceHttpSource({ baseUrl: BASE, email: 'e', apiToken: 't', retry });
};

const link = (path: string): Record<string, string> => ({ Link: `<${path}>; rel="next"` });
const longWait = (): RetryPolicy => noWaitRetry();

describe('findDeprecatedLabel', () => {
  it('makes exactly 1 request and returns the deprecated label id', async () => {
    const fake = api(() =>
      jsonResponse({
        results: [
          { id: '8', name: 'howto' },
          { id: '7', name: 'Deprecated' },
        ],
      }),
    );
    expect(await sourceFor(fake).findDeprecatedLabel('ENG', '99', null)).toEqual({ labelIds: ['7'], next: null });
    expect(fake.urls).toEqual([`${API}/spaces/99/content/labels?limit=250`]);
  });

  it('every label named deprecated counts, whatever its prefix', async () => {
    const my = { id: '5', name: 'deprecated', prefix: 'my' };
    const global = { id: '7', name: 'deprecated', prefix: 'global' };
    const fake = api(() => jsonResponse({ results: [my, { id: '8', name: 'howto' }, global] }));
    expect(await sourceFor(fake).findDeprecatedLabel('ENG', '99', null)).toEqual({ labelIds: ['5', '7'], next: null });
  });

  it('surfaces the Link cursor also when the page has the label, so every label page is read', async () => {
    const next = '/wiki/api/v2/spaces/99/content/labels?cursor=c2&limit=250';
    const fake = api((url) =>
      url.searchParams.has('cursor')
        ? jsonResponse({ results: [{ id: '9', name: 'deprecated', prefix: 'team' }] })
        : jsonResponse({ results: [{ id: '7', name: 'deprecated' }] }, link(next)),
    );
    const source = sourceFor(fake);
    const first = await source.findDeprecatedLabel('ENG', '99', null);
    expect(first).toEqual({ labelIds: ['7'], next: `${BASE}${next}` });
    expect(await source.findDeprecatedLabel('ENG', '99', first.next)).toEqual({ labelIds: ['9'], next: null });
    expect(fake.urls).toHaveLength(2);
  });

  it('returns no label and no cursor on the last page without the label', async () => {
    const fake = api(() => jsonResponse({ results: [] }));
    expect(await sourceFor(fake).findDeprecatedLabel('ENG', '99', null)).toEqual({ labelIds: [], next: null });
  });

  it('throws WaitRequired with the seconds for a long Retry-After', async () => {
    const fake = api(() => errorResponse(429, 500));
    await expect(sourceFor(fake, longWait()).findDeprecatedLabel('ENG', '99', null)).rejects.toMatchObject({
      name: 'WaitRequired',
      seconds: 500,
    });
  });

  it('a failed request is ListingUnavailable, never an empty answer', async () => {
    const fake = api(() => errorResponse(503));
    await expect(sourceFor(fake).findDeprecatedLabel('ENG', '99', null)).rejects.toMatchObject({
      name: 'ListingUnavailable',
    });
  });
});

describe('labelPagesPage', () => {
  it('makes exactly 1 request and surfaces the Link cursor', async () => {
    const next = '/wiki/api/v2/labels/7/pages?cursor=p2&space-id=99&limit=250';
    const fake = api(() => jsonResponse({ results: [{ id: '41' }, { id: '42' }] }, link(next)));
    expect(await sourceFor(fake).labelPagesPage('7', '99', null)).toEqual({
      pageIds: ['41', '42'],
      next: `${BASE}${next}`,
    });
    expect(fake.urls).toEqual([`${API}/labels/7/pages?space-id=99&limit=250`]);
  });

  it('resumes from a cursor and ends with next null', async () => {
    const cursor = `${API}/labels/7/pages?cursor=p2&space-id=99&limit=250`;
    const fake = api(() => jsonResponse({ results: [{ id: '43' }] }));
    expect(await sourceFor(fake).labelPagesPage('7', '99', cursor)).toEqual({ pageIds: ['43'], next: null });
    expect(fake.urls).toEqual([cursor]);
  });

  it('throws WaitRequired with the seconds for a long Retry-After', async () => {
    const fake = api(() => errorResponse(429, 500));
    await expect(sourceFor(fake, longWait()).labelPagesPage('7', '99', null)).rejects.toMatchObject({
      name: 'WaitRequired',
      seconds: 500,
    });
  });

  it('a result list that is missing is malformed, not empty', async () => {
    const fake = api(() => jsonResponse({ nope: [] }));
    await expect(sourceFor(fake).labelPagesPage('7', '99', null)).rejects.toMatchObject({ name: 'ListingUnavailable' });
  });
});

describe('the parent id changes no stored byte', () => {
  it('2 page responses that differ only in parentId render the same body and metadata', async () => {
    const read = (parentId: string) =>
      sourceFor(
        api(() =>
          jsonResponse({
            title: 'Same page',
            parentId,
            version: { number: 3, createdAt: '2026-11-01T00:00:00.000Z' },
            body: { export_view: { value: '<p>Same body</p>' } },
          }),
        ),
      ).readPage({ space: 'ENG', pageId: '7', version: 3, title: 'Same page', deprecated: false });
    const a = (await read('p1'))!;
    const b = (await read('p2'))!;
    expect(pageText(a)).toBe(pageText(b));
    expect(buildPageMetadata(a)).toBe(buildPageMetadata(b));
  });
});

describe('page listing without body-format', () => {
  it('the listing request has no body-format and the summary takes version.number', async () => {
    const fake = api(() =>
      jsonResponse({
        results: [
          { id: '41', title: 'A', parentId: '1', version: { number: 5 }, _links: { webui: '/spaces/ENG/pages/41' } },
        ],
      }),
    );
    const [pages] = await sourceFor(fake).listSpacePage('ENG', '99', null);
    expect(fake.urls[0]).not.toContain('body-format');
    expect(pages[0]).toMatchObject({ pageId: '41', version: 5 });
  });
});
