// The Confluence reads, reached through the client alone: `ConfluenceHttpSource` (ingestion/sources/confluence-client.ts) against a
// fake Confluence Cloud REST v2 behind `fetch`.
import { confluencePages } from '../tests/support/source-listings.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ListingUnavailable } from '../core/errors.js';
import { RetryPolicy, WaitRequired } from '../core/retry.js';
import { ConfluenceHttpSource } from './confluence-client.js';
import type { PageSummary } from '../core/confluence-source.js';
import {
  fakeWaits,
  fakeFetch,
  fetchFailed,
  jsonResponse,
  noWaitRetry,
  settled,
  timeoutError,
  type FakeFetch,
  type Route,
} from '../tests/support/fake-http.js';

/** Answers the 5 v2 requests and records every URL. */
const confluenceApi = (overrides: Route = () => undefined as unknown as Response): FakeFetch => {
  return fakeFetch(async (url, init) => {
    const custom = await overrides(url, init);
    if (custom) return custom;
    const path = url.pathname;
    if (path.endsWith('/api/v2/spaces')) return jsonResponse({ results: [{ id: '99', key: 'ENG' }] });
    if (path.endsWith('/api/v2/spaces/99/content/labels')) {
      return jsonResponse({
        results: [
          { id: '7', name: 'deprecated', prefix: 'global' },
          { id: '8', name: 'howto', prefix: 'global' },
        ],
      });
    }
    if (path.endsWith('/api/v2/labels/7/pages'))
      return jsonResponse({ results: [{ id: '41', title: 'A', spaceId: '99', version: { number: 3 } }] });
    if (path.endsWith('/api/v2/spaces/99/pages')) {
      if (!url.searchParams.has('cursor')) {
        const link = '</wiki/api/v2/spaces/99/pages?cursor=c2&status=current&limit=250>; rel="next"';
        return jsonResponse(
          { results: [{ id: '41', title: 'A', parentId: '1', spaceId: '99', version: { number: 3 } }] },
          { Link: link },
        );
      }
      return jsonResponse({
        results: [{ id: '42', title: 'B', parentId: null, spaceId: '99', version: { number: 1 } }],
      });
    }
    const pageId = path.split('/').pop()!;
    return jsonResponse({
      id: pageId,
      title: 'T',
      parentId: '1',
      spaceId: '99',
      version: { number: 3, createdAt: '2026-11-01T00:00:00.000Z' },
      body: { export_view: { value: '<p>hi</p>', representation: 'export_view' } },
      labels: { results: [{ name: 'deprecated' }] },
      _links: { webui: `/spaces/ENG/pages/${pageId}/T`, base: 'https://acme.atlassian.net/wiki' },
    });
  });
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const sourceFor = (baseUrl: string, api: FakeFetch, retry: RetryPolicy = noWaitRetry()): ConfluenceHttpSource => {
  vi.stubGlobal('fetch', api.fetch);
  return new ConfluenceHttpSource({ baseUrl, email: 'e', apiToken: 't', retry });
};

/** The sync through the adapter: space id, listing, then each page read. */
const sync = async (baseUrl: string, api = confluenceApi()) => {
  const source = sourceFor(baseUrl, api);
  const spaceId = await source.spaceId('ENG');
  const pages = await confluencePages(source, 'ENG', spaceId);
  const read = await Promise.all(pages.map((p) => source.readPage(p)));
  return { api, pages, read };
};

const summary = (pageId: string): PageSummary => ({ space: 'ENG', pageId, version: 1, title: 'T', deprecated: false });

describe('Confluence client', () => {
  it('both base url forms build correct request urls', async () => {
    for (const [base, apiRoot] of [
      ['https://acme.atlassian.net', 'https://acme.atlassian.net/wiki/api/v2'],
      ['https://acme.atlassian.net/wiki/', 'https://acme.atlassian.net/wiki/api/v2'],
      [
        'https://api.atlassian.com/ex/confluence/c0ffee-1d',
        'https://api.atlassian.com/ex/confluence/c0ffee-1d/wiki/api/v2',
      ],
    ] as const) {
      const { api } = await sync(base);
      expect(api.urls, base).toEqual([
        `${apiRoot}/spaces?keys=ENG`,
        `${apiRoot}/spaces/99/pages?status=current&limit=250`,
        `${apiRoot}/spaces/99/pages?cursor=c2&status=current&limit=250`, // the Link header cursor
        `${apiRoot}/spaces/99/content/labels?limit=250`,
        `${apiRoot}/labels/7/pages?space-id=99&limit=250`,
        `${apiRoot}/pages/41?body-format=export_view`,
        `${apiRoot}/pages/42?body-format=export_view`,
      ]);
    }
  });

  it('the listing reports the pages labelled deprecated', async () => {
    const { pages } = await sync('https://acme.atlassian.net');
    expect(pages).toEqual([
      { space: 'ENG', pageId: '41', version: 3, title: 'A', deprecated: true },
      { space: 'ENG', pageId: '42', version: 1, title: 'B', deprecated: false },
    ]);
  });

  it('a fetched page carries its site url version time and deprecated label', async () => {
    const { read } = await sync('https://api.atlassian.com/ex/confluence/c0ffee-1d');
    expect(read[0]).toEqual({
      space: 'ENG',
      pageId: '41',
      title: 'T',
      version: 3,
      url: 'https://acme.atlassian.net/wiki/spaces/ENG/pages/41/T',
      shortUrl: 'https://acme.atlassian.net/wiki/pages/viewpage.action?pageId=41',
      bodyHtml: '<p>hi</p>',
      updatedAt: '2026-11-01T00:00:00.000Z',
      deprecated: true,
    });
  });

  it('a fetched page stores the rendered export view body', async () => {
    const { read } = await sync('https://acme.atlassian.net');
    expect(read[0]?.bodyHtml).toBe('<p>hi</p>');
  });
});

describe('Confluence client failures', () => {
  it('a base url that is not https is refused', () => {
    expect(
      () =>
        new ConfluenceHttpSource({
          baseUrl: 'http://a.atlassian.net',
          email: 'e',
          apiToken: 't',
          retry: noWaitRetry(),
        }),
    ).toThrow(/plain https URL/);
  });

  it('requests carry basic auth and refuse redirects', async () => {
    const { api } = await sync('https://acme.atlassian.net');
    for (const init of api.inits) {
      expect(init.headers).toMatchObject({
        Authorization: `Basic ${Buffer.from('e:t').toString('base64')}`,
        Accept: 'application/json',
      });
      expect(init.redirect).toBe('error');
    }
  });

  it('a space key that matches no or many spaces is unavailable', async () => {
    for (const results of [[], [{ id: '1' }, { id: '2' }]]) {
      const api = confluenceApi((url) =>
        url.pathname.endsWith('/api/v2/spaces') ? jsonResponse({ results }) : (undefined as unknown as Response),
      );
      await expect(sourceFor('https://a.atlassian.net', api).spaceId('ENG')).rejects.toBeInstanceOf(ListingUnavailable);
    }
  });

  it('a listing without a results list is malformed and never an empty listing', async () => {
    const api = confluenceApi((url) =>
      url.pathname.endsWith('/spaces/99/pages') ? jsonResponse({ nothing: true }) : (undefined as unknown as Response),
    );
    await expect(sourceFor('https://a.atlassian.net', api).listSpacePage('ENG', '99', null)).rejects.toBeInstanceOf(
      ListingUnavailable,
    );
  });

  it('a failing label page is unavailable', async () => {
    const api = confluenceApi((url) =>
      url.pathname.endsWith('/content/labels')
        ? new Response('no', { status: 403 })
        : (undefined as unknown as Response),
    );
    await expect(
      sourceFor('https://a.atlassian.net', api).findDeprecatedLabel('ENG', '99', null),
    ).rejects.toBeInstanceOf(ListingUnavailable);
  });

  it('a next link that leaves the confluence host is refused', async () => {
    const link = '<https://evil.example.com/wiki/api/v2/spaces/99/pages?cursor=x>; rel="next"';
    const api = confluenceApi((url) =>
      url.pathname.endsWith('/spaces/99/pages')
        ? jsonResponse({ results: [] }, { Link: link })
        : (undefined as unknown as Response),
    );
    await expect(sourceFor('https://a.atlassian.net', api).listSpacePage('ENG', '99', null)).rejects.toBeInstanceOf(
      ListingUnavailable,
    );
  });

  it('next links in the absolute, gateway and site forms resolve to the same host', async () => {
    const forms: Array<[string, string, string]> = [
      ['https://a.atlassian.net', '</wiki/api/v2/p?c=1>; rel="next"', 'https://a.atlassian.net/wiki/api/v2/p?c=1'],
      [
        'https://a.atlassian.net',
        '<https://a.atlassian.net/wiki/api/v2/p?c=1>; rel=next',
        'https://a.atlassian.net/wiki/api/v2/p?c=1',
      ],
      [
        'https://api.atlassian.com/ex/confluence/cid',
        '</ex/confluence/cid/wiki/api/v2/p?c=1>; rel="next"',
        'https://api.atlassian.com/ex/confluence/cid/wiki/api/v2/p?c=1',
      ],
      [
        'https://api.atlassian.com/ex/confluence/cid',
        '</wiki/api/v2/p?c=1>; rel="next"',
        'https://api.atlassian.com/ex/confluence/cid/wiki/api/v2/p?c=1',
      ],
    ];
    for (const [base, link, expected] of forms) {
      const api = confluenceApi((url) =>
        url.pathname.endsWith('/pages') ? jsonResponse({ results: [] }, { link }) : (undefined as unknown as Response),
      );
      const [, next] = await sourceFor(base, api).listSpacePage('ENG', '99', null);
      expect(next, link).toBe(expected);
    }
  });

  it('a page without a body or with a broken answer reads as unread', async () => {
    for (const reply of [{ id: '1', body: {} }, { id: '1', body: { export_view: { value: 5 } } }, ['x']]) {
      const api = confluenceApi((url) =>
        url.pathname.includes('/pages/') ? jsonResponse(reply) : (undefined as unknown as Response),
      );
      expect(await sourceFor('https://a.atlassian.net', api).readPage(summary('1')), JSON.stringify(reply)).toBeNull();
    }
  });

  it('a page read falls back to the summary and the site url', async () => {
    const api = confluenceApi((url) =>
      url.pathname.includes('/pages/')
        ? jsonResponse({ body: { export_view: { value: '<p>x</p>' } } })
        : (undefined as unknown as Response),
    );
    const page = await sourceFor('https://a.atlassian.net', api).readPage({
      ...summary('9'),
      version: 4,
      title: 'Kept',
    });
    expect(page).toMatchObject({
      title: 'Kept',
      version: 4,
      url: 'https://a.atlassian.net/wiki/pages/9',
      updatedAt: '',
      deprecated: false,
    });
  });

  it('the address joins site and path with exactly 1 slash, and the version is a whole number', async () => {
    const reply = (extra: Record<string, unknown>) =>
      confluenceApi((url) =>
        url.pathname.includes('/pages/')
          ? jsonResponse({ body: { export_view: { value: '<p>x</p>' } }, ...extra })
          : (undefined as unknown as Response),
      );
    const page = await sourceFor(
      'https://a.atlassian.net',
      reply({
        _links: { base: 'https://a.atlassian.net/wiki/', webui: 'spaces/E/pages/9/T' },
        version: { number: 'x7' },
      }),
    ).readPage({ ...summary('9'), version: 4 });
    expect(page).toMatchObject({
      url: 'https://a.atlassian.net/wiki/spaces/E/pages/9/T',
      version: 4,
      shortUrl: 'https://a.atlassian.net/wiki/pages/viewpage.action?pageId=9',
    });
    const second = await sourceFor(
      'https://a.atlassian.net',
      reply({ _links: { base: 'https://a.atlassian.net/wiki', webui: '/spaces/E/pages/9/T' }, version: { number: 5 } }),
    ).readPage({ ...summary('9'), version: 4 });
    expect(second).toMatchObject({ url: 'https://a.atlassian.net/wiki/spaces/E/pages/9/T', version: 5 });
  });

  it('a transient failure is retried and a page that keeps failing is unread', async () => {
    let failures = 1;
    const flaky = confluenceApi((url) =>
      url.pathname.includes('/pages/') && failures-- > 0
        ? new Response('x', { status: 503 })
        : (undefined as unknown as Response),
    );
    const { waits } = fakeWaits();
    expect(
      await settled(sourceFor('https://a.atlassian.net', flaky, noWaitRetry()).readPage(summary('1'))),
    ).not.toBeNull();
    expect(waits).toHaveLength(1);
    const down = confluenceApi((url) =>
      url.pathname.includes('/pages/') ? new Response('x', { status: 503 }) : (undefined as unknown as Response),
    );
    expect(await settled(sourceFor('https://a.atlassian.net', down).readPage(summary('1')))).toBeNull();
    expect(down.urls).toHaveLength(4);
  });

  it('a retry after longer than a worker call can sleep is not swallowed', async () => {
    const api = confluenceApi(() => new Response('x', { status: 429, headers: { 'retry-after': '500' } }));
    const retry = noWaitRetry();
    await expect(sourceFor('https://a.atlassian.net', api, retry).readPage(summary('1'))).rejects.toBeInstanceOf(
      WaitRequired,
    );
    await expect(sourceFor('https://a.atlassian.net', api, retry).spaceId('ENG')).rejects.toBeInstanceOf(WaitRequired);
  });

  it('propagates programming errors uncaught while still classifying fetch failures as read errors', async () => {
    for (const bug of [
      new ReferenceError('missingVar is not defined'),
      new TypeError("Cannot read properties of undefined (reading 'x')"),
    ]) {
      vi.stubGlobal('fetch', (async () => {
        throw bug;
      }) as typeof fetch);
      const source = new ConfluenceHttpSource({
        baseUrl: 'https://a.atlassian.net',
        email: 'e',
        apiToken: 't',
        retry: noWaitRetry(),
      });
      await expect(source.spaceId('ENG')).rejects.toBe(bug);
      await expect(source.listSpacePage('ENG', '99', null)).rejects.toBe(bug);
      await expect(source.readPage(summary('1'))).rejects.toBe(bug);
    }

    for (const err of [timeoutError(), fetchFailed('ENOTFOUND'), new Error('confluence down')]) {
      vi.stubGlobal('fetch', (async () => {
        throw err;
      }) as typeof fetch);
      const source = new ConfluenceHttpSource({
        baseUrl: 'https://a.atlassian.net',
        email: 'e',
        apiToken: 't',
        retry: noWaitRetry(),
      });
      await expect(source.spaceId('ENG')).rejects.toBeInstanceOf(ListingUnavailable);
      expect(await source.readPage(summary('1'))).toBeNull();
    }
  });
});
