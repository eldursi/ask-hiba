// The GitLab source interface: it keeps the adapter testable without network calls. The HTTP client of
// ingestion/sources implements it; the tests pass fakes. The object store port belongs to the scope run.
import type { SourceDoc } from './gitlab-content.js';

/** A project's default branch and the SHA of its HEAD commit (2 API calls). */
export interface ProjectHead {
  readonly branch: string;
  readonly sha: string;
  readonly webUrl: string;
}

/** 1 entry of `repository/compare`: paths and flags only; the diff text is not needed. */
export interface Diff {
  readonly oldPath: string;
  readonly newPath: string;
  readonly renamedFile: boolean;
  readonly deletedFile: boolean;
}

/** 1 file of the tree listing: its path and blob id. */
export interface TreeEntry {
  readonly path: string;
  readonly blobId: string;
}

/**
 * 1 allowlisted `.md` file to read. A tree entry carries its blob id, so a held-back or unchanged file is
 * skipped without a download; a compare reports paths only, so a file it lists has no blob id until it is read.
 */
export interface GitLabFile {
  readonly repo: string;
  readonly path: string;
  readonly blobId: string;
  readonly ref: string; // the default branch: the citation URL points at it
  readonly webUrl: string; // the project's web URL
  readonly commit: string; // the HEAD SHA the file is read at
}

export interface GitLabSource {
  /** The default branch and its HEAD SHA. Throws `ListingUnavailable` after retries. */
  head(project: string): Promise<ProjectHead>;

  /** The project's web address: 1 call, for a read that has no head yet. Throws `ListingUnavailable` after retries. */
  projectWebUrl(project: string): Promise<string>;

  /**
   * Every path changed between the commits (`straight=true`), or null when the diff could not be had
   * complete (the compare failed or `compare_timeout`): the adapter then walks the tree.
   */
  compare(project: string, fromSha: string, toSha: string): Promise<readonly Diff[] | null>;

  /**
   * 1 page of the tree at the fixed HEAD commit: its files and the next page number ("" on the last page).
   * The adapter saves the next page so a long listing can pause and resume. May throw
   * `WaitRequired` (a `Retry-After` longer than the call can sleep).
   */
  listTreePage(project: string, sha: string, page: string): Promise<readonly [readonly TreeEntry[], string]>;

  /**
   * Read 1 file. Null when it could not be read after retries (unread: its stored object is kept and the
   * import is incomplete). Throws `PermanentDocumentError` when it is not UTF-8 (there is no size cap).
   */
  readFile(file: GitLabFile): Promise<SourceDoc | null>;

  /** The `committed_date` of a commit, or `null` when it could not be read after retries. May throw `WaitRequired`. */
  commitDate(project: string, sha: string): Promise<string | null>;
}
