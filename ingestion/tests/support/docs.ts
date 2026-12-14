// Source records for the ingestion core tests: `confluencePage` builds 1 Confluence page.
import type { ConfluencePage } from '../../core/confluence-content.js';

export interface ConfluencePageOptions {
  readonly space?: string;
  readonly version?: number;
  readonly parent?: string;
  readonly title?: string;
  readonly body?: string;
  readonly deprecated?: boolean;
  readonly updatedAt?: string;
}

export function confluencePage(
  pageId: number | string,
  { space = 'ENG', version = 1, parent = 'p0', title, body, deprecated = false, updatedAt = '' }: ConfluencePageOptions = {},
): ConfluencePage {
  const id = String(pageId);
  return {
    space,
    pageId: id,
    title: title ?? `Page ${id}`,
    version,
    url: `https://x.atlassian.net/wiki/spaces/${space}/pages/${id}`,
    bodyHtml: body ?? `<p>${id} v${version}</p>`,
    updatedAt,
    deprecated,
    parentId: parent,
  };
}
