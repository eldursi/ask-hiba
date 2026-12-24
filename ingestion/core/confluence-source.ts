// The Confluence source interface: it keeps the adapter testable without network calls. The HTTP client of
// ingestion/sources implements it; the tests pass fakes.
import type { ConfluencePage } from './confluence-content.js';

/** 1 current page as a space listing reports it, without its body (REST v2). */
export interface PageSummary {
  readonly space: string; // the configured space key whose listing reported the page
  readonly pageId: string;
  readonly version: number;
  readonly title: string;
  readonly deprecated: boolean; // the page carries the `deprecated` label (from the space's label listing)
}

/** 1 page as the space listing reports it: the label listing sets `deprecated` later. */
export type ListedPage = Omit<PageSummary, 'deprecated'>;

export interface DeprecatedLabelPage {
  readonly labelIds: readonly string[];
  readonly next: string | null;
}

export interface LabelPagesPage {
  readonly pageIds: readonly string[];
  readonly next: string | null;
}

export interface ConfluenceSource {
  /** The id of the space with this key. Throws `ListingUnavailable` after retries. */
  spaceId(space: string): Promise<string>;

  /**
   * 1 page of the listing from the cursor `url` (null: the first page): its pages and the cursor URL of the
   * next page (null on the last one). May throw `WaitRequired`.
   */
  listSpacePage(
    space: string,
    spaceId: string,
    url: string | null,
  ): Promise<readonly [readonly ListedPage[], string | null]>;

  /**
   * Phase 1 of the label read: 1 request for 1 page of the space's labels from the cursor URL (null: the first
   * page). `labelIds` are the ids of every label on this page named `deprecated`, whatever its prefix (all of them
   * count); `next` is the cursor URL of the next label page, null on the last. May throw `WaitRequired`.
   */
  findDeprecatedLabel(space: string, spaceId: string, cursor: string | null): Promise<DeprecatedLabelPage>;

  /**
   * Phase 2 of the label read: 1 request for 1 page of the pages that carry the label, from the cursor URL (null:
   * the first page). May throw `WaitRequired`.
   */
  labelPagesPage(labelId: string, spaceId: string, cursor: string | null): Promise<LabelPagesPage>;

  /**
   * 1 page with its `export_view` body. Null when it could not be read after retries (unread: its stored
   * object is kept and the import is incomplete).
   */
  readPage(page: PageSummary): Promise<ConfluencePage | null>;
}
