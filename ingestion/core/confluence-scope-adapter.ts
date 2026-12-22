// Confluence as a scope adapter: list 1 space, read 1 page.
// It implements the `ScopeAdapter` port; the scope run does the planning, the writes and the state file.
// One adapter serves 1 space: `read` gets no scope argument, and a call (also a resumed one) works on 1 scope.
//
// A listing is always a **complete inventory**, in 3 phases that each keep their own cursor in the saved listing:
// `pages` (current pages without bodies, by `Link` cursor), `label` (find the `deprecated` labels of the space) and
// `labelPages` (the pages that carry them). With no such label the last 2 phases cost 1 request. A request that fails
// after retries throws `ListingUnavailable`: never a partial set. The time is checked before each request after
// the first of a call, so every call moves forward, and a long `Retry-After` returns the wait with the saved phase.
//
// Every label named `deprecated` counts, whatever its prefix (`global`, `my`), and the pages of all of them flag.
// The saved listing holds the label ids still to list.
//
// The change token is the version identity `v`: `pageToken`. A page is a ref when it has no entry,
// its token differs from `docs[key].v`, its key is in `refetch`, or its record is held back as `unread-3-runs`
// (the listing names such a page, so it is read once per call). A stored key the listing did not report is a removal.
// The result of `read` carries the token of the listing, so a held-back record names the version that failed.
import { contentSha } from './formats.js';
import { buildPageMetadata, pageText } from './confluence-content.js';
import type { ConfluenceSource, PageSummary } from './confluence-source.js';
import { WaitRequired } from './retry.js';
import type { ListOutcome, Listing, ReadResult, Ref, ScopeAdapter } from './scope-adapter.js';
import type {
  ConfluenceCursor,
  ConfluenceLabelListing,
  ConfluenceLabelPagesListing,
  ConfluencePagesListing,
  ConfluenceRef,
  Cursor,
  FoundPage,
  ListingStage,
  ScopeState,
} from './state.js';

/** The saved listing of a Confluence space, in the phase it is in. */
type Stage = ConfluencePagesListing | ConfluenceLabelListing | ConfluenceLabelPagesListing;

const PAGE_TOKEN = /^(\d+):([01]):[0-9a-f]{8}$/;

/** `<version>:<0|1 for the deprecated label>:<first 8 hex of the SHA-256 of the title>`. No parent id. */
export const pageToken = (version: number, deprecated: boolean, title: string): string =>
  `${version}:${deprecated ? 1 : 0}:${contentSha(title).slice(0, 8)}`;

/** Decode `<version>:<0|1>:<8 hex>` built by `pageToken`. Throws `RangeError` on a malformed token. */
export const parsePageToken = (token: string): { readonly version: number; readonly deprecated: boolean } => {
  const match = PAGE_TOKEN.exec(token);
  const version = match ? Number(match[1]) : Number.NaN;
  if (!match || !Number.isSafeInteger(version)) {
    throw new RangeError(`malformed Confluence page token: ${JSON.stringify(token)}`);
  }
  return { version, deprecated: match[2] === '1' };
};

/** The key of a page relative to the scope prefix `confluence/<space>/`. */
const keyOf = (pageId: string): string => `${pageId}.html`;

export class ConfluenceScopeAdapter implements ScopeAdapter {
  constructor(
    private readonly source: ConfluenceSource,
    private readonly space: string,
  ) {}

  async list(
    state: ScopeState,
    scope: string,
    resume: ListingStage | null,
    shouldStop: () => boolean,
  ): Promise<ListOutcome> {
    if (scope !== this.space) throw new RangeError(`this adapter reads ${this.space}, not ${scope}`);
    let current: Stage;
    let started = false;
    try {
      if (resume !== null) {
        current = resume as Stage; // the state parser accepts only these phases for Confluence
      } else {
        const known = (state.cursor as ConfluenceCursor | null)?.spaceId;
        const spaceId = known ?? (await this.source.spaceId(this.space));
        started = known === undefined; // resolving the space id was a request
        current = { stage: 'listing', kind: 'inventory', target: { spaceId }, phase: 'pages', next: null, found: [] };
      }
    } catch (error) {
      // A long wait before the space id is known: no listing exists yet to save.
      if (error instanceof WaitRequired) return { wait: error.seconds, saved: null };
      throw error;
    }
    for (;;) {
      if (started && shouldStop()) return { paused: current };
      started = true;
      try {
        const next = await this.step(current);
        if ('done' in next) return { done: this.inventory(state, next.done.found, next.done.labelled, current.target) };
        current = next.stage;
      } catch (error) {
        if (error instanceof WaitRequired) return { wait: error.seconds, saved: current };
        throw error;
      }
    }
  }

  /** 1 request of the phase `current` is in, and the listing after it: the next stage, or the finished set. */
  private async step(
    current: Stage,
  ): Promise<{ stage: Stage } | { done: { found: readonly FoundPage[]; labelled: readonly string[] } }> {
    const { target, found } = current;
    const { spaceId } = target;
    const base = { stage: 'listing', kind: 'inventory', target } as const;
    if (current.phase === 'labelPages') {
      const [labelId, ...rest] = current.labelIds;
      const page = await this.source.labelPagesPage(labelId!, spaceId, current.next);
      const labelled = [...current.labelled, ...page.pageIds];
      if (page.next !== null) return { stage: { ...current, next: page.next, labelled } };
      if (rest.length === 0) return { done: { found, labelled } };
      return { stage: { ...base, phase: 'labelPages', labelIds: rest, next: null, found, labelled } };
    }
    if (current.phase === 'pages') {
      const [batch, next] = await this.source.listSpacePage(this.space, spaceId, current.next);
      const all = [...found, ...batch.map((p: PageSummary): FoundPage => [p.pageId, p.version, p.title])];
      return {
        stage:
          next === null
            ? { ...base, phase: 'label', next: null, found: all, labelIds: [] }
            : { ...base, phase: 'pages', next, found: all },
      };
    }
    const page = await this.source.findDeprecatedLabel(this.space, spaceId, current.next);
    const labelIds = [...current.labelIds, ...page.labelIds];
    if (page.next !== null) return { stage: { ...base, phase: 'label', next: page.next, found, labelIds } };
    if (labelIds.length === 0) return { done: { found, labelled: [] } };
    return { stage: { ...base, phase: 'labelPages', labelIds, next: null, found, labelled: [] } };
  }

  /** Refs: new, changed, refetch or held-back-unread pages, and held-back pages listed at another token. Removals: stored keys the space did not report. */
  private inventory(
    state: ScopeState,
    found: readonly FoundPage[],
    labelledIds: readonly string[],
    target: Cursor,
  ): Listing {
    const labelled = new Set(labelledIds);
    const refetch = new Set(state.refetch);
    const refs = new Map<string, Ref>();
    for (const [pageId, version, title] of found) {
      const key = keyOf(pageId);
      const v = pageToken(version, labelled.has(pageId), title);
      const held = state.heldBack[key];
      // A held-back page listed at another token than the held-back one is read again, even at its stored token.
      if (
        state.docs[key]?.v !== v ||
        refetch.has(key) ||
        held?.reason === 'unread-3-runs' ||
        (held !== undefined && held.v !== v)
      ) {
        refs.set(key, { key, pageId, title, v });
      }
    }
    const listed = new Set(found.map(([pageId]) => keyOf(pageId)));
    return {
      kind: 'inventory',
      target,
      refs: [...refs.values()],
      removals: Object.keys(state.docs).filter((key) => !listed.has(key)),
    };
  }

  async read(ref: Ref, _target: Cursor): Promise<ReadResult> {
    const v = ref.v;
    if (v === null) throw new RangeError(`${ref.key}: a Confluence ref carries the token of its listing`);
    const { pageId, title } = ref as ConfluenceRef;
    const { version, deprecated } = parsePageToken(v);
    // `version` and `title` are fallbacks when the single-page response omits them; `deprecated` is authoritative
    // from the listing's label phases because `readPage` does not fetch labels.
    const summary: PageSummary = { space: this.space, pageId, version, title, deprecated };
    const page = await this.source.readPage(summary);
    if (page === null) return { kind: 'unread', v, reason: 'page read failed after retries' };
    return { kind: 'read', doc: { body: pageText(page), metadata: buildPageMetadata(page) }, v };
  }

  /** Never called: the listing names every page with a held-back record (a ref), and the planner drops the rest. */
  retryRef(key: string): Ref {
    throw new RangeError(`${key}: a Confluence retry is a ref of the listing, not a retryRef`);
  }
}
