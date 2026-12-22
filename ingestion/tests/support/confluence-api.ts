// A fake Confluence Cloud REST v2 behind `fetch`, for the Confluence adapter tests: spaces with pages
// and labels, the `Link` cursor of every list, and `status=current` listing. It records every request.
import { fakeFetch, jsonResponse, type FakeFetch } from './fake-http.js';

export interface FakePage {
  title: string;
  version: number;
  parentId?: string;
  html?: string;
  /** `current` pages are listed; any other status (`trashed`, `archived`) is not. */
  status?: string;
  /** Label names; `my:deprecated` has the prefix `my`, a bare name has the prefix `global`. */
  labels?: string[];
}

export interface FakeSpace {
  id: string;
  pages: Record<string, FakePage>;
}

export type Kind = 'space' | 'pages' | 'labels' | 'labelPages' | 'read';

const SITE = 'https://acme.atlassian.net';

const labelOf = (spec: string): { prefix: string; name: string } => {
  const at = spec.indexOf(':');
  return at < 0 ? { prefix: 'global', name: spec } : { prefix: spec.slice(0, at), name: spec.slice(at + 1) };
};

export class ConfluenceApi {
  readonly fake: FakeFetch;
  /** Page ids read (`pages/<id>`), in order, 1 entry per request. */
  readonly reads: string[] = [];
  /** Page id -> HTTP status answered before its content (every attempt); `read` requests only. */
  readonly readFailures = new Map<string, number>();
  /** Items per list page (0: all in 1 page). Applies to pages, labels and label pages. */
  pageSize = 0;

  constructor(readonly spaces: Record<string, FakeSpace>) {
    this.fake = fakeFetch((url) => this.route(url));
  }

  get fetch(): typeof fetch {
    return this.fake.fetch;
  }

  get urls(): string[] {
    return this.fake.urls;
  }

  /** Each request so far, as a `Kind`. */
  kinds(from = 0): Kind[] {
    return this.urls.slice(from).map((u): Kind => {
      const { pathname } = new URL(u);
      if (/\/spaces$/.test(pathname)) return 'space';
      if (/\/content\/labels$/.test(pathname)) return 'labels';
      if (/\/labels\/[^/]+\/pages$/.test(pathname)) return 'labelPages';
      if (/\/spaces\/[^/]+\/pages$/.test(pathname)) return 'pages';
      return 'read';
    });
  }

  private spaceById(id: string): FakeSpace {
    return Object.values(this.spaces).find((s) => s.id === id)!;
  }

  /** The labels in use in the space: id, name and prefix, in first-use order. */
  private labelsOf(space: FakeSpace): { id: string; name: string; prefix: string }[] {
    const seen = new Map<string, { id: string; name: string; prefix: string }>();
    for (const page of Object.values(space.pages)) {
      for (const spec of page.labels ?? []) {
        const { prefix, name } = labelOf(spec);
        seen.set(spec, seen.get(spec) ?? { id: `label-${prefix}-${name}`, name, prefix });
      }
    }
    return [...seen.values()];
  }

  private list(url: URL, items: unknown[]): Response {
    const offset = Number(url.searchParams.get('cursor') ?? '0');
    const size = this.pageSize || items.length || 1;
    const results = items.slice(offset, offset + size);
    if (offset + size >= items.length) return jsonResponse({ results });
    const next = new URL(url);
    next.searchParams.set('cursor', String(offset + size));
    return jsonResponse({ results }, { Link: `<${next.pathname}${next.search}>; rel="next"` });
  }

  private route(url: URL): Response {
    const path = url.pathname.replace('/wiki/api/v2', '');
    if (path === '/spaces') {
      const space = this.spaces[url.searchParams.get('keys')!];
      return jsonResponse({ results: space ? [{ id: space.id }] : [] });
    }
    const inSpace = /^\/spaces\/([^/]+)\/(pages|content\/labels)$/.exec(path);
    if (inSpace) {
      const space = this.spaceById(inSpace[1]!);
      if (inSpace[2] === 'content/labels')
        return this.list(
          url,
          this.labelsOf(space).map(({ id, name, prefix }) => ({ id, name, prefix })),
        );
      const current = Object.entries(space.pages).filter(
        ([, p]) => (p.status ?? 'current') === url.searchParams.get('status'),
      );
      return this.list(
        url,
        current.map(([id, p]) => ({ id, title: p.title, version: { number: p.version }, parentId: p.parentId ?? '' })),
      );
    }
    const labelPages = /^\/labels\/([^/]+)\/pages$/.exec(path);
    if (labelPages) {
      const space = this.spaceById(url.searchParams.get('space-id')!);
      const label = this.labelsOf(space).find((l) => l.id === labelPages[1]);
      const ids = Object.entries(space.pages)
        .filter(
          ([, p]) =>
            (p.status ?? 'current') === 'current' &&
            (p.labels ?? []).some((spec) => `label-${labelOf(spec).prefix}-${labelOf(spec).name}` === label?.id),
        )
        .map(([id]) => ({ id }));
      return this.list(url, ids);
    }
    const id = /^\/pages\/([^/]+)$/.exec(path)![1]!;
    this.reads.push(id);
    const failure = this.readFailures.get(id);
    if (failure !== undefined) return new Response('error', { status: failure });
    const page = Object.values(this.spaces)
      .map((s) => s.pages[id])
      .find((p) => p !== undefined)!;
    return jsonResponse({
      id,
      title: page.title,
      parentId: page.parentId ?? '',
      version: { number: page.version, createdAt: '2026-01-02T03:04:05.000Z' },
      body: { export_view: { value: page.html ?? `<p>${page.title} v${page.version}</p>` } },
      // Confluence include fields return at most 50 items; see D-316.
      ...(url.searchParams.get('include-labels') === 'true'
        ? {
            labels: {
              results: (page.labels ?? [])
                .slice(0, 50)
                .map((spec) => ({ name: labelOf(spec).name, prefix: labelOf(spec).prefix })),
              meta: { hasMore: (page.labels?.length ?? 0) > 50 },
              _links: { self: `${SITE}/wiki/api/v2/pages/${id}/labels` },
            },
          }
        : {}),
      _links: { base: `${SITE}/wiki`, webui: `/spaces/X/pages/${id}` },
    });
  }
}
