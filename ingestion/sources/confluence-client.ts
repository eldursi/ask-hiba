// Confluence Cloud REST v2 client on the built-in `fetch` (R7). Read-only.
//
// - `spaceId`: `GET /wiki/api/v2/spaces?keys=<key>` (once per space; the adapter keeps the id).
// - `listSpace`: `GET /wiki/api/v2/spaces/<id>/pages?status=current&limit=250`, no bodies, following the
//   cursor in the `Link` header; never a partial set (throws `ListingUnavailable`). Then the space's labels,
//   `GET /wiki/api/v2/spaces/<id>/content/labels` (1 call), and, only when a `deprecated` label is in use
//   there, `GET /wiki/api/v2/labels/<label id>/pages?space-id=<id>` (1 more): each listed page carries its
//   `deprecated` label, because adding a label does not bump the page version.
// - `readPage`: `GET /wiki/api/v2/pages/<id>?body-format=export_view&include-labels=true`. `export_view` is
//   the rendered HTML, read from `body.export_view.value`. Only the single-page read accepts it.
//
// Base URL, either form, with Basic auth (email + API token): the site, `https://<site>.atlassian.net` (a
// trailing `/wiki` is tolerated), or the API gateway, `https://api.atlassian.com/ex/confluence/<cloudId>`.
//
// [VERIFY at first live run]: Basic auth with a scoped service-account token on the gateway form; the `Link`
// header path form on the gateway; `_links.base` on a page read; that `content/labels` returns global labels.
import { ListingUnavailable } from '../core/errors.js';
import type { ConfluencePage } from '../core/confluence-content.js';
import type { DeprecatedLabelPage, LabelPagesPage, PagedConfluenceSource, PageSummary } from '../core/confluence-source.js';
import { RetryPolicy } from '../core/retry.js';
import { asArray, asObject, getJson, isReadError, MalformedResponse, quote, requiredText, urlencode, validatedHttpsBase } from './http.js';

const PAGE_LIMIT = 250; // the v2 maximum per listing page
const MAX_PAGES = 100_000; // loop guard: a runaway pagination bug must not spin forever
const GUARD_ROUNDS = Math.floor(MAX_PAGES / PAGE_LIMIT);
const NEXT_LINK = /<([^>]+)>\s*;\s*rel="?next"?/;

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** A listing answer without a well-formed `results` list is malformed, not empty: empty would mark real pages removed. */
function requireResults(payload: unknown, what: string): unknown[] {
  const results = asObject(payload, what).results;
  if (!Array.isArray(results)) throw new MalformedResponse(`malformed Confluence response for ${what}: missing 'results' list`);
  return results;
}

export interface ConfluenceHttpSourceOptions {
  readonly baseUrl: string;
  readonly email: string;
  readonly apiToken: string;
  readonly spaces: readonly string[];
  /** 1 policy per run: it holds the run's retry budget. */
  readonly retry?: RetryPolicy;
  readonly fetch?: typeof fetch;
}

/** ConfluenceSource over the REST v2 API, read-only, for the allowlisted spaces (ADR-0010). */
export class ConfluenceHttpSource implements PagedConfluenceSource {
  readonly spaces: readonly string[];
  private readonly retry: RetryPolicy;
  private readonly fetchFn: typeof fetch;
  private readonly base: string;
  private readonly origin: string;
  private readonly basePath: string; // "" for a site, "/ex/confluence/<cloudId>" for the gateway
  private readonly auth: string;

  constructor(options: ConfluenceHttpSourceOptions) {
    this.retry = options.retry ?? new RetryPolicy();
    this.fetchFn = options.fetch ?? fetch;
    if (options.spaces.length === 0) {
      throw new Error('Confluence import requires at least one allowlisted space (ADR-0010: closed by default)');
    }
    let base = options.baseUrl.replace(/\/+$/, '');
    // Tolerate a base URL configured with the /wiki suffix: the paths below add /wiki themselves.
    if (base.endsWith('/wiki')) base = base.slice(0, -'/wiki'.length);
    const parsed = validatedHttpsBase(base, 'CONFLUENCE_BASE_URL');
    this.base = base;
    this.origin = `${parsed.protocol}//${parsed.host}`;
    this.basePath = parsed.pathname === '/' ? '' : parsed.pathname;
    this.auth = Buffer.from(`${options.email}:${options.apiToken}`, 'utf-8').toString('base64');
    this.spaces = [...options.spaces];
  }

  private getJson(url: string) {
    // Transient errors (5xx, 429, timeouts, resets) are retried first.
    return getJson(url, { Authorization: `Basic ${this.auth}` }, this.retry, this.fetchFn);
  }

  /** A listing failure: `ListingUnavailable` after the retries; `WaitRequired` goes on to the worker. */
  private unavailable(e: unknown, what: string): never {
    if (!isReadError(e)) throw e;
    console.error(`cannot ${what} after retries: ${message(e)}`);
    throw new ListingUnavailable(message(e));
  }

  async spaceId(space: string): Promise<string> {
    try {
      const { body } = await this.getJson(`${this.base}/wiki/api/v2/spaces?${urlencode({ keys: space })}`);
      const results = requireResults(body, `space ${space}`);
      if (results.length !== 1) throw new MalformedResponse(`space key ${space} matched ${results.length} spaces`);
      return requiredText(asObject(results[0], 'space'), 'id', 'space');
    } catch (e) {
      return this.unavailable(e, `resolve Confluence space ${space}`);
    }
  }

  /** Every current page of one space, without bodies, each with its `deprecated` label, or throw: never a partial set. */
  async listSpace(space: string, spaceId: string): Promise<readonly PageSummary[]> {
    const pages: PageSummary[] = [];
    let url: string | null = null;
    for (let round = 0; round < GUARD_ROUNDS; round++) {
      const [batch, next]: readonly [readonly PageSummary[], string | null] = await this.listSpacePage(space, spaceId, url);
      pages.push(...batch);
      url = next;
      if (url === null) {
        const deprecated = await this.deprecatedIds(space, spaceId);
        return pages.map((p) => ({ ...p, deprecated: deprecated.has(p.pageId) }));
      }
    }
    throw new ListingUnavailable(`space ${space} exceeded the pagination guard (${MAX_PAGES} pages); refusing a partial listing`);
  }

  /**
   * 1 page of the space's current pages (no labels) and the cursor URL of the next page (`null` when done).
   * `url` null starts the listing; a saved cursor URL resumes it (spec 3.1).
   */
  async listSpacePage(space: string, spaceId: string, url: string | null): Promise<readonly [readonly PageSummary[], string | null]> {
    const query = urlencode({ status: 'current', limit: PAGE_LIMIT });
    try {
      const { body, headers } = await this.getJson(url ?? `${this.base}/wiki/api/v2/spaces/${quote(spaceId)}/pages?${query}`);
      const pages = requireResults(body, `space ${space}`).map((raw): PageSummary => {
        const item = asObject(raw, 'page');
        const number = Number(asObject(item.version, 'page version').number);
        if (!Number.isInteger(number)) throw new MalformedResponse('page version is not a whole number');
        return {
          space, pageId: requiredText(item, 'id', 'page'), version: number,
          parentId: String(item.parentId || ''), title: String(item.title ?? ''), deprecated: false,
        };
      });
      return [pages, this.next(headers.get('Link'))];
    } catch (e) {
      return this.unavailable(e, `list Confluence space ${space}`);
    }
  }

  /** Phase 1 of the label read: 1 request, 1 page of the space's labels. See `ConfluenceSource.findDeprecatedLabel`. */
  async findDeprecatedLabel(space: string, spaceId: string, cursor: string | null): Promise<DeprecatedLabelPage> {
    try {
      const first = `${this.base}/wiki/api/v2/spaces/${quote(spaceId)}/content/labels?${urlencode({ limit: PAGE_LIMIT })}`;
      const { body, headers } = await this.getJson(cursor ?? first);
      // Every label named `deprecated` counts, whatever its prefix (`global`, `my`, `team`) (D3).
      const labelIds = requireResults(body, `labels of space ${space}`).map((l) => asObject(l, 'label'))
        .filter((l) => String(l.name ?? '').toLowerCase() === 'deprecated').map((l) => requiredText(l, 'id', 'label'));
      return { labelIds, next: this.next(headers.get('Link')) };
    } catch (e) {
      return this.unavailable(e, `list labels of Confluence space ${space}`);
    }
  }

  /** Phase 2 of the label read: 1 request, 1 page of the pages with the label. See `ConfluenceSource.labelPagesPage`. */
  async labelPagesPage(labelId: string, spaceId: string, cursor: string | null): Promise<LabelPagesPage> {
    try {
      const query = urlencode({ 'space-id': quote(spaceId), limit: PAGE_LIMIT });
      const { body, headers } = await this.getJson(cursor ?? `${this.base}/wiki/api/v2/labels/${quote(labelId)}/pages?${query}`);
      const pageIds = requireResults(body, `pages of label ${labelId}`).map((p) => requiredText(asObject(p, 'page'), 'id', 'page'));
      return { pageIds, next: this.next(headers.get('Link')) };
    } catch (e) {
      return this.unavailable(e, `list pages of label ${labelId}`);
    }
  }

  /**
   * The ids of the space's pages labelled `deprecated` (D-101): the union of the pages of every label with that name
   * (D3), or throw `ListingUnavailable`. Built on the 2 phases.
   */
  async deprecatedIds(space: string, spaceId: string): Promise<ReadonlySet<string>> {
    const pages = new Set<string>();
    const labelIds: string[] = [];
    let cursor: string | null = null;
    for (let round = 0; ; round++) {
      if (round === GUARD_ROUNDS) throw new ListingUnavailable(`labels of space ${space} exceeded the pagination guard; refusing a partial listing`);
      const page: DeprecatedLabelPage = await this.findDeprecatedLabel(space, spaceId, cursor);
      labelIds.push(...page.labelIds);
      cursor = page.next;
      if (cursor === null) break;
    }
    for (const labelId of labelIds) {
      for (let round = 0; ; round++) {
        if (round === GUARD_ROUNDS) throw new ListingUnavailable(`deprecated pages of space ${space} exceeded the pagination guard; refusing a partial listing`);
        const page: LabelPagesPage = await this.labelPagesPage(labelId, spaceId, cursor);
        for (const id of page.pageIds) pages.add(id);
        cursor = page.next;
        if (cursor === null) break;
      }
    }
    return pages;
  }

  async readPage(page: PageSummary): Promise<ConfluencePage | null> {
    const query = urlencode({ 'body-format': 'export_view', 'include-labels': 'true' });
    try {
      const { body } = await this.getJson(`${this.base}/wiki/api/v2/pages/${quote(page.pageId)}?${query}`);
      const item = asObject(body, `page ${page.pageId}`);
      const html = asObject(asObject(item.body, 'page body').export_view, 'export_view').value;
      if (typeof html !== 'string') throw new MalformedResponse(`page ${page.pageId} has no export_view body`);
      const version = (item.version ?? {}) as Record<string, unknown>;
      const links = (item._links ?? {}) as Record<string, unknown>;
      const labels = asArray(((item.labels ?? {}) as Record<string, unknown>).results ?? [], 'page labels');
      const site = String(links.base || `${this.base}/wiki`);
      const web = String(links.webui || `/pages/${page.pageId}`);
      return {
        space: page.space,
        pageId: page.pageId,
        title: String(item.title ?? page.title),
        version: Number(version.number || page.version),
        url: `${site}${web}`,
        bodyHtml: html,
        updatedAt: String(version.createdAt || ''),
        deprecated: labels.some((l) => String(((l ?? {}) as Record<string, unknown>).name ?? '').toLowerCase() === 'deprecated'),
        parentId: String(item.parentId || ''),
      };
    } catch (e) {
      if (!isReadError(e)) throw e;
      // 1 unreadable page is unread: its object is kept and the run is incomplete.
      console.error(`failed to read Confluence page ${page.pageId}; preserving prior state: ${message(e)}`);
      return null;
    }
  }

  /**
   * The absolute URL of the `rel="next"` link, or `null` on the last page. The link is relative to the site
   * (`/wiki/api/v2/...`) or, on the gateway, may carry its path.
   */
  private next(linkHeader: string | null): string | null {
    const match = NEXT_LINK.exec(linkHeader ?? '');
    if (!match) return null;
    const link = match[1]!;
    if (link.startsWith('https://')) {
      if (new URL(link).host !== new URL(this.origin).host) throw new MalformedResponse(`next link leaves the Confluence host: ${link}`);
      return link;
    }
    if (this.basePath && link.startsWith(`${this.basePath}/`)) return `${this.origin}${link}`;
    return `${this.base}${link}`;
  }
}
