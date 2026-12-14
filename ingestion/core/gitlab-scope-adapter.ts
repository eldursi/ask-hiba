// GitLab as a scope adapter (ticket 10; spec 2.4; DR-4, DR-13, DR-14; RD-14): list 1 project, read 1 file.
// It implements the `ScopeAdapter` port; the scope run does the planning, the writes and the state file.
// One adapter serves 1 project: `read` gets no scope argument, and a call (also a resumed one) works on 1 scope.
//
// `list` (2 requests when nothing changed):
// - the head (project, branch) equals the cursor: an empty delta at the cursor;
// - the head moved on the same branch: a compare is a **delta** (changed paths, `v: null`, always read);
// - otherwise a tree walk, a **complete inventory** of blob ids at the fixed head: no cursor, a changed branch,
//   a compare that failed, answered 404 or has `compare_timeout`, a compare of more than `COMPARE_MAX_PATHS`
//   paths (RQ-15), a key in `refetch` (its stored bytes are unknown; a delta cannot say whether the file
//   is still there, a tree can), or a key in `failures` (a file that reverted to its stored blob is named by no
//   compare; only a tree shows it at its stored version, which clears the record, item 13).
// A listing is never partial: a failed request throws `ListingUnavailable`. The walk pauses between pages
// (`shouldStop`) and on a long `Retry-After` (`wait`); every call makes at least 1 request, so it moves forward.
//
// `read` returns the 1 result of ticket 06. `v` is the blob id; `commit:<head sha>` for a compare path that fails
// before its blob id is known (DR-13). The file's `modified_at` is the committed date of its last commit (D-282):
// 1 commit read per distinct commit and call.
import { ListingUnavailable, PermanentDocumentError } from './errors.js';
import { buildMetadata, cleanMarkdown, type SourceDoc } from './gitlab-content.js';
import type { Diff, GitLabFile, PagedGitLabSource, ProjectHead } from './gitlab-source.js';
import { parseEpoch } from './metadata.js';
import { WaitRequired } from './retry.js';
import type { ListOutcome, Listing, ReadResult, Ref, ScopeAdapter } from './scope-adapter.js';
import type { Cursor, FoundFile, GitlabCursor, GitlabRef, GitlabTreeListing, ListingStage, ScopeState } from './state.js';

/** A compare of more paths than this walks the tree instead; it stays below `GITLAB_DIFF_FILES_LIMIT`. */
export const COMPARE_MAX_PATHS = 500;
/** GitLab cuts a compare at this many changed files, so a compare at the limit may be partial. */
export const GITLAB_DIFF_FILES_LIMIT = 1000;

/** The GitLab client the adapter needs: the paged source of the old adapter plus the commit date. */
export interface GitLabScopeSource extends PagedGitLabSource {
  /** The `committed_date` of a commit, or `null` when it could not be read after retries. May throw `WaitRequired`. */
  commitDate(project: string, sha: string): Promise<string | null>;
}

const treeStage = (target: GitlabCursor, found: readonly FoundFile[], next: string): GitlabTreeListing =>
  ({ stage: 'listing', kind: 'inventory', target, phase: 'tree', next, found });

export class GitLabScopeAdapter implements ScopeAdapter {
  private head: ProjectHead | null = null;
  private readonly commitEpochs = new Map<string, number>();

  constructor(private readonly source: GitLabScopeSource, private readonly project: string) {}

  async list(state: ScopeState, scope: string, resume: ListingStage | null, shouldStop: () => boolean): Promise<ListOutcome> {
    if (scope !== this.project) throw new RangeError(`this adapter reads ${this.project}, not ${scope}`);
    try {
      if (resume !== null) {
        const saved = resume as GitlabTreeListing; // the state parser accepts only a tree listing for GitLab
        return await this.walk(state, saved.target, saved.next ?? '1', saved.found, shouldStop);
      }
      const head = (this.head = await this.source.head(this.project));
      const target: GitlabCursor = { branch: head.branch, sha: head.sha };
      const cursor = state.cursor as GitlabCursor | null;
      // A refetch or failure record needs an inventory: only a tree can show the file at its stored version (item 13).
      if (cursor !== null && cursor.branch === target.branch && state.refetch.length === 0 && Object.keys(state.failures).length === 0) {
        if (cursor.sha === target.sha) return { done: { kind: 'delta', target: cursor, refs: [], removals: [] } };
        const diffs = await this.source.compare(this.project, cursor.sha, target.sha);
        if (diffs !== null && diffs.length <= COMPARE_MAX_PATHS) return { done: this.delta(target, diffs) };
      }
      return await this.walk(state, target, '1', [], shouldStop);
    } catch (error) {
      // The head or the compare asked for a long wait: no listing exists yet to save.
      if (error instanceof WaitRequired) return { wait: error.seconds, saved: null };
      throw error;
    }
  }

  /** A compare: each side of a diff is judged on its own path (RQ-14). */
  private delta(target: GitlabCursor, diffs: readonly Diff[]): Listing {
    const removals = new Set<string>();
    const refs = new Map<string, Ref>();
    for (const d of diffs) {
      if ((d.deletedFile || d.renamedFile) && this.source.inScope(d.oldPath)) removals.add(d.oldPath);
      if (!d.deletedFile && this.source.inScope(d.newPath)) refs.set(d.newPath, { key: d.newPath, path: d.newPath, v: null });
    }
    return { kind: 'delta', target, refs: [...refs.values()], removals: [...removals] };
  }

  /** The tree at the fixed head, page by page, from `first`. The first request of a call is never skipped. */
  private async walk(state: ScopeState, target: GitlabCursor, first: string, found: readonly FoundFile[], shouldStop: () => boolean): Promise<ListOutcome> {
    const head: ProjectHead = { branch: target.branch, sha: target.sha, webUrl: '' };
    const files = [...found];
    let page = first;
    for (let started = false; ; started = true) {
      if (started && shouldStop()) return { paused: treeStage(target, files, page) };
      let next: string;
      try {
        const [batch, following] = await this.source.listTreePage(this.project, head, page);
        files.push(...batch.map((f): FoundFile => [f.path, f.blobId]));
        next = following;
      } catch (error) {
        if (error instanceof WaitRequired) return { wait: error.seconds, saved: treeStage(target, files, page) };
        throw error;
      }
      if (next === '') break;
      page = next;
    }
    return { done: this.inventory(state, target, files) };
  }

  /**
   * Refs: new, changed or refetch entries, and held-back entries whose blob differs from the held-back one (a file
   * reverted to its stored blob must be read again, so its `deprecated` flag clears).
   * Removals: stored keys the finished tree does not hold.
   */
  private inventory(state: ScopeState, target: GitlabCursor, files: readonly FoundFile[]): Listing {
    const refetch = new Set(state.refetch);
    const listed = new Set<string>();
    const refs: Ref[] = [];
    for (const [path, blobId] of files) {
      listed.add(path);
      const held = state.heldBack[path];
      if (state.docs[path]?.v !== blobId || refetch.has(path) || (held !== undefined && held.v !== blobId)) {
        refs.push({ key: path, path, v: blobId });
      }
    }
    return { kind: 'inventory', target, refs, removals: Object.keys(state.docs).filter((key) => !listed.has(key)) };
  }

  async read(ref: Ref, target: Cursor): Promise<ReadResult> {
    const { branch, sha } = target as GitlabCursor;
    const tried = ref.v ?? `commit:${sha}`; // DR-13: the blob id when the tree gave it, else the head that named the path
    const unread = (reason: string): ReadResult => ({ kind: 'unread', v: tried, reason });
    let head: ProjectHead;
    try {
      head = (this.head ??= await this.source.head(this.project)); // only for the citation address
    } catch (error) {
      if (error instanceof ListingUnavailable) return unread(`project not readable: ${error.reason}`);
      throw error;
    }
    const { path } = ref as GitlabRef;
    const file: GitLabFile = { repo: this.project, path, blobId: ref.v ?? '', ref: branch, webUrl: head.webUrl, commit: sha };
    let doc: SourceDoc | null;
    try {
      doc = await this.source.readFile(file);
    } catch (error) {
      if (error instanceof PermanentDocumentError) return { kind: 'permanent', v: error.version || tried, reason: 'not-utf8' };
      throw error;
    }
    if (doc === null) return unread('file read failed after retries');
    const modifiedAt = await this.modifiedAt(doc.commitSha);
    if (modifiedAt === null) return unread('commit date unavailable');
    return { kind: 'read', doc: { body: cleanMarkdown(doc.content), metadata: buildMetadata(doc, modifiedAt) }, v: doc.blobId || tried };
  }

  /** The epoch of the commit's date, read once per commit and call. `null`: no usable date (never made up). */
  private async modifiedAt(commit: string): Promise<number | null> {
    const known = this.commitEpochs.get(commit);
    if (known !== undefined) return known;
    const date = await this.source.commitDate(this.project, commit);
    const epoch = date === null ? null : parseEpoch(date);
    if (epoch !== null) this.commitEpochs.set(commit, epoch);
    return epoch;
  }

  retryRef(key: string): Ref {
    return { key, path: key, v: null };
  }
}
