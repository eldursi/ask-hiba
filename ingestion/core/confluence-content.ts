// Confluence content: the stored HTML document, its object key and its metadata file. The body is
// Confluence's `export_view` HTML: macros are rendered on the server and links are absolute. It is
// stored as is and parsed by the Bedrock default parser; nothing is converted (D-126). Identical input
// gives identical text, because the content SHA gates rewrites (I1).
import { pyStripStart } from './formats.js';
import { parseEpoch, serializeMetadata } from './metadata.js';

/** 1 page as the client reads it: the rendered body plus what the metadata file needs. */
export interface ConfluencePage {
  readonly space: string;
  readonly pageId: string;
  readonly title: string;
  readonly version: number;
  readonly url: string; // absolute web UI URL: the citation target
  readonly bodyHtml: string; // `export_view` format: HTML rendered on the server
  readonly updatedAt?: string; // the version's ISO time (the last edit)
  readonly deprecated?: boolean;
  readonly parentId?: string;
}

const HTML_ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#x27;' };
const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]!);

/**
 * A fixed HTML document around the rendered body, with the escaped title as `<title>` and as an `<h1>`,
 * unless the body already starts with that heading.
 */
export function pageText(page: ConfluencePage): string {
  const title = escapeHtml(page.title);
  const heading = `<h1>${title}</h1>`;
  const body = pyStripStart(page.bodyHtml).startsWith(heading) ? page.bodyHtml : `${heading}\n${page.bodyHtml}`;
  return `<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>${title}</title></head>\n<body>\n${body}\n</body></html>\n`;
}

/**
 * The typed metadata file, the same form as GitLab's. Keys shared with GitLab (source, url, title,
 * deprecated, modified_at) mean the same, so retrieval filters work across sources. `deprecated` is
 * always present (the retrieval filter key); `modified_at` (from the version time) is dropped when absent.
 */
export function buildPageMetadata(page: ConfluencePage): string {
  return serializeMetadata({
    source: 'confluence',
    space: page.space,
    page_id: page.pageId,
    version: String(page.version),
    url: page.url,
    title: page.title,
    deprecated: page.deprecated ?? false,
    modified_at: page.updatedAt ? parseEpoch(page.updatedAt) : null,
  });
}
