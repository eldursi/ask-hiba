// Confluence Cloud REST v2 client on the built-in `fetch`. Read-only.
//
// - `spaceId`: `GET /wiki/api/v2/spaces?keys=<key>` (once per space; the adapter keeps the id).
// - `listSpacePage`: `GET /wiki/api/v2/spaces/<id>/pages?status=current&limit=250`, no bodies, with
//   the next cursor in the `Link` header. The adapter saves the cursor between calls.
// - `findDeprecatedLabel`: 1 page of `GET /wiki/api/v2/spaces/<id>/content/labels`.
// - `labelPagesPage`: 1 page of `GET /wiki/api/v2/labels/<label id>/pages?space-id=<id>`.
//   The adapter unions these pages: adding a label does not bump a page's version.
// - `readPage`: `GET /wiki/api/v2/pages/<id>?body-format=export_view`. `export_view` is
//   the rendered HTML, read from `body.export_view.value`. Only the single-page read accepts it.
//
// Base URL, either form, with Basic auth (email + API token): the site, `https://<site>.atlassian.net` (a
// trailing `/wiki` is tolerated), or the API gateway, `https://api.atlassian.com/ex/confluence/<cloudId>`.
//
// [VERIFY at first live run]: Basic auth with a scoped service-account token on the gateway form; the `Link`
// header path form on the gateway; that `content/labels` returns global labels.
import { ListingUnavailable, errorMessage } from '../core/errors.js';
import type { ConfluencePage } from '../core/confluence-content.js';
import type { DeprecatedLabelPage, LabelPagesPage, ConfluenceSource, PageSummary } from '../core/confluence-source.js';
import type { RetryPolicy } from '../core/retry.js';
import {
  asObject,
  getJson,
  isReadError,
  MalformedResponse,
  quote,
  requiredText,
  urlencode,
  validatedHttpsBase,
} from './http.js';

const PAGE_LIMIT = 250; // the v2 maximum per listing page
const NEXT_LINK = /<([^>]+)>\s*;\s*rel="?next"?/;

/** A listing answer without a well-formed `results` list is malformed, not empty: empty would mark real pages removed. */
const requireResults = (payload: unknown, what: string): unknown[] => {
  const results = asObject(payload, what).results;
  if (!Array.isArray(results))
    throw new MalformedResponse(`malformed Confluence response for ${what}: missing 'results' list`);
  return results;
};

interface ConfluenceHttpSourceOptions {
  readonly baseUrl: string;
  readonly email: string;
  readonly apiToken: string;
  /** 1 policy per run: it holds the run's retry budget. */
  readonly retry: RetryPolicy;
}

/** ConfluenceSource over the REST v2 API, read-only, for the allowlisted spaces (ADR-0010). */
export class ConfluenceHttpSource implements ConfluenceSource {
  private readonly retry: RetryPolicy;
  private readonly base: string;
  private readonly origin: string;
  private readonly basePath: string; // "" for a site, "/ex/confluence/<cloudId>" for the gateway
  private readonly auth: string;

  constructor(options: ConfluenceHttpSourceOptions) {
    this.retry = options.retry;
    let base = options.baseUrl.replace(/\/+$/, '');
    // Tolerate a base URL configured with the /wiki suffix: the paths below add /wiki themselves.
    if (base.endsWith('/wiki')) base = base.slice(0, -'/wiki'.length);
    const parsed = validatedHttpsBase(base, 'CONFLUENCE_BASE_URL');
    this.base = base;
    this.origin = `${parsed.protocol}//${parsed.host}`;
    this.basePath = parsed.pathname === '/' ? '' : parsed.pathname;
    this.auth = Buffer.from(`${options.email}:${options.apiToken}`, 'utf-8').toString('base64');
  }

  private getJson(url: string) {
    // Transient errors (5xx, 429, timeouts, resets) are retried first.
    return getJson(url, { Authorization: `Basic ${this.auth}` }, this.retry);
  }

  /** A listing failure: `ListingUnavailable` after the retries; `WaitRequired` goes on to the worker. */
  private unavailable(e: unknown, what: string): never {
    if (!isReadError(e)) throw e;
    console.error(`cannot ${what} after retries: ${errorMessage(e)}`);
    throw new ListingUnavailable(errorMessage(e));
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

  /**
   * 1 page of the space's current pages (no labels) and the cursor URL of the next page (`null` when done).
   * `url` null starts the listing; a saved cursor URL resumes it.
   */
  async listSpacePage(
    space: string,
    spaceId: string,
    url: string | null,
  ): Promise<readonly [readonly PageSummary[], string | null]> {
    const query = urlencode({ status: 'current', limit: PAGE_LIMIT });
    try {
      const { body, headers } = await this.getJson(
        url ?? `${this.base}/wiki/api/v2/spaces/${quote(spaceId)}/pages?${query}`,
      );
      const pages = requireResults(body, `space ${space}`).map((raw): PageSummary => {
        const item = asObject(raw, 'page');
        const number = Number(asObject(item.version, 'page version').number);
        if (!Number.isInteger(number)) throw new MalformedResponse('page version is not a whole number');
        return {
          space,
          pageId: requiredText(item, 'id', 'page'),
          version: number,
          title: String(item.title ?? ''),
          deprecated: false,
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
      // Every label named `deprecated` counts, whatever its prefix (`global`, `my`, `team`).
      const labelIds = requireResults(body, `labels of space ${space}`)
        .map((l) => asObject(l, 'label'))
        .filter((l) => String(l.name ?? '').toLowerCase() === 'deprecated')
        .map((l) => requiredText(l, 'id', 'label'));
      return { labelIds, next: this.next(headers.get('Link')) };
    } catch (e) {
      return this.unavailable(e, `list labels of Confluence space ${space}`);
    }
  }

  /** Phase 2 of the label read: 1 request, 1 page of the pages with the label. See `ConfluenceSource.labelPagesPage`. */
  async labelPagesPage(labelId: string, spaceId: string, cursor: string | null): Promise<LabelPagesPage> {
    try {
      const query = urlencode({ 'space-id': spaceId, limit: PAGE_LIMIT });
      const { body, headers } = await this.getJson(
        cursor ?? `${this.base}/wiki/api/v2/labels/${quote(labelId)}/pages?${query}`,
      );
      const pageIds = requireResults(body, `pages of label ${labelId}`).map((p) =>
        requiredText(asObject(p, 'page'), 'id', 'page'),
      );
      return { pageIds, next: this.next(headers.get('Link')) };
    } catch (e) {
      return this.unavailable(e, `list pages of label ${labelId}`);
    }
  }

  async readPage(page: PageSummary): Promise<ConfluencePage | null> {
    const query = urlencode({ 'body-format': 'export_view' });
    try {
      const { body } = await this.getJson(`${this.base}/wiki/api/v2/pages/${quote(page.pageId)}?${query}`);
      const item = asObject(body, `page ${page.pageId}`);
      const html = asObject(asObject(item.body, 'page body').export_view, 'export_view').value;
      if (typeof html !== 'string') throw new MalformedResponse(`page ${page.pageId} has no export_view body`);
      // The Confluence v2 OpenAPI schema (`PageSingle`) has no `required` list, and `_links.base` ("Base url of the Confluence
      // site") sits in the response's own extra object, so no field is promised: each falls back to the listed summary or the site URL.
      const version = (item.version ?? {}) as Record<string, unknown>;
      const links = (item._links ?? {}) as Record<string, unknown>;
      const site = String(links.base || `${this.base}/wiki`).replace(/\/+$/, '');
      const web = String(links.webui || `/pages/${page.pageId}`).replace(/^\/*/, '/');
      const number = Number(version.number);
      return {
        space: page.space,
        pageId: page.pageId,
        title: String(item.title ?? page.title),
        version: Number.isInteger(number) && number > 0 ? number : page.version,
        url: `${site}${web}`,
        shortUrl: `${site}/pages/viewpage.action?${urlencode({ pageId: page.pageId })}`,
        bodyHtml: html,
        updatedAt: String(version.createdAt || ''),
        deprecated: page.deprecated,
      };
    } catch (e) {
      if (!isReadError(e)) throw e;
      // 1 unreadable page is unread: its object is kept and the run is incomplete.
      console.error(`failed to read Confluence page ${page.pageId}; preserving prior state: ${errorMessage(e)}`);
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
      if (new URL(link).host !== new URL(this.origin).host)
        throw new MalformedResponse(`next link leaves the Confluence host: ${link}`);
      return link;
    }
    if (this.basePath && link.startsWith(`${this.basePath}/`)) return `${this.origin}${link}`;
    return `${this.base}${link}`;
  }
}
