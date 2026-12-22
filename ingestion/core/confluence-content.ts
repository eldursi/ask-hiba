// Confluence content: the stored HTML document, its object key and its metadata file. The body is
// Confluence's `export_view` HTML: macros are rendered on the server and links are absolute. It is
// stored as is and parsed by the Bedrock default parser; nothing is converted (D-126). Identical input
// gives identical text, because the content SHA gates rewrites.
import { trimTextStart } from './formats.js';
import { checkBudget, parseEpoch, serializeMetadata, type Attributes } from './metadata.js';

/** 1 page as the client reads it: the rendered body plus what the metadata file needs. */
export interface ConfluencePage {
  readonly space: string;
  readonly pageId: string;
  readonly title: string;
  readonly version: number;
  readonly url: string; // absolute web UI URL: the citation target
  readonly shortUrl?: string; // the page id address, used when `url` makes the metadata file too big
  readonly bodyHtml: string; // `export_view` format: HTML rendered on the server
  readonly updatedAt?: string; // the version's ISO time (the last edit)
  readonly deprecated?: boolean;
}

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#x27;',
};
const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]!);

/**
 * A fixed HTML document around the rendered body, with the escaped title as `<title>` and as an `<h1>`,
 * unless the body already starts with that heading.
 */
export const pageText = (page: ConfluencePage): string => {
  const title = escapeHtml(page.title);
  const heading = `<h1>${title}</h1>`;
  const body = trimTextStart(page.bodyHtml).startsWith(heading) ? page.bodyHtml : `${heading}\n${page.bodyHtml}`;
  return `<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>${title}</title></head>\n<body>\n${body}\n</body></html>\n`;
};

/**
 * The typed metadata file, the same form as GitLab's. Keys shared with GitLab (source, url, title,
 * deprecated, modified_at) mean the same, so retrieval filters work across sources. `deprecated` is
 * always present (the retrieval filter key); `modified_at` (from the version time) is dropped when absent.
 *
 * The file must fit the budget, so a page is not held back for a long title or address (the address holds the
 * title again, percent-encoded). In this order: the page's own address; its short id address (`shortUrl`); the title cut
 * at a character boundary and ended with `…`. The result depends only on the page, so the metadata SHA is stable.
 */
export const buildPageMetadata = (page: ConfluencePage): string => {
  const attributes = (url: string, title: string): Attributes => ({
    source: 'confluence',
    space: page.space,
    page_id: page.pageId,
    version: String(page.version),
    url,
    title,
    deprecated: page.deprecated ?? false,
    modified_at: page.updatedAt ? parseEpoch(page.updatedAt) : null,
  });
  const own = serializeMetadata(attributes(page.url, page.title));
  if (checkBudget(own) !== 'metadata-over-budget' || page.shortUrl === undefined) return own;
  const url = page.shortUrl;
  const whole = serializeMetadata(attributes(url, page.title));
  if (checkBudget(whole) !== 'metadata-over-budget') return whole;
  const characters = [...page.title];
  while (characters.length > 0) {
    characters.pop();
    const text = serializeMetadata(attributes(url, `${characters.join('')}…`));
    if (checkBudget(text) !== 'metadata-over-budget') return text;
  }
  return whole; // still over without a title: checkBudget holds the page back
};
