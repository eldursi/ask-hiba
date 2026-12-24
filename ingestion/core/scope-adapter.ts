// The port between a source adapter (GitLab, Confluence) and the scope run.
// Types only: the rules that use them are in `plan.ts`. Imports no source file.
import type { Cursor, FetchingStage, ListingKind, ListingStage, ScopeState } from './state.js';

/**
 * 1 document to read: its key relative to the scope prefix, its version identity when the listing
 * knows it (a tree entry, a Confluence token) or `null` (a compare path, a held-back retry), and what
 * the source needs to read it (`path` or `pageId`). The same shape the state file keeps in `pending`.
 */
export type Ref = FetchingStage['pending'][number];

/**
 * A finished listing of 1 scope.
 * - `inventory` (a tree walk, a full Confluence listing) names every in-scope document. `refs` holds
 *   every listed key with no `docs` entry, a `v` other than `docs[key].v`, or in `refetch`; `removals`
 *   holds every `docs` key the listing did not report.
 * - `delta` (a GitLab compare) names only changed paths: `refs` are new or changed paths (`v: null`),
 *   `removals` are deleted paths and the old paths of renames.
 * `target` is the cursor the scope reaches when every ref is read.
 */
export interface Listing {
  readonly kind: ListingKind;
  readonly target: Cursor;
  readonly refs: readonly Ref[];
  readonly removals: readonly string[];
}

/**
 * What `list` returns: a finished listing, a pause for time, or a pause for a source `Retry-After`. A wait at
 * the first requests of a listing (the head, a compare, a space id) has nothing to save: `saved` is `null`
 * and the next call starts the listing again.
 */
export type ListOutcome =
  | { readonly done: Listing }
  | { readonly paused: ListingStage }
  | { readonly wait: number; readonly saved: ListingStage | null };

/** 1 rendered document: the body and the metadata file text, both written as UTF-8. */
interface RenderedDoc {
  readonly body: string;
  readonly metadata: string;
}

/**
 * The 1 result of `read`. `v` is always the real version identity of what was tried: the blob id,
 * `commit:<head sha>` when a compare path fails before its blob id is known, or the Confluence token.
 * - `read`: the document and the identity of the bytes read.
 * - `unread`: the read failed after retries; the scope run counts it (`countFailure`).
 * - `permanent`: the body is not UTF-8; the document is held back until its identity changes.
 */
export type ReadResult =
  | { readonly kind: 'read'; readonly doc: RenderedDoc; readonly v: string }
  | { readonly kind: 'unread'; readonly v: string; readonly reason: string }
  | { readonly kind: 'permanent'; readonly v: string; readonly reason: 'not-utf8' };

export interface ScopeAdapter {
  /**
   * List 1 scope, or resume the saved `resume` listing. Checks `shouldStop` before each source request.
   * Throws `ListingUnavailable` when a request fails after retries: never a partial listing.
   */
  list(state: ScopeState, scope: string, resume: ListingStage | null, shouldStop: () => boolean): Promise<ListOutcome>;
  /** Read 1 document at the listing's `target`. Returns a `ReadResult`; never throws for 1 bad document. */
  read(ref: Ref, target: Cursor): Promise<ReadResult>;
  /**
   * The ref of a key that the listing did not name: a held-back retry (rule 9). Its `v` is `null`.
   * An adapter whose listing names every held-back key (Confluence) leaves it out.
   */
  retryRef?(key: string): Ref;
}
