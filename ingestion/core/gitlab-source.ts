// The GitLab source interface: it keeps the adapter testable without network calls. The HTTP client of
// ingestion/sources implements it; the tests pass fakes. The object store port is the engine's.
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
  readonly projects: readonly string[]; // the allowlisted projects (ADR-0010)

  /** True for a `.md` file; no other file reaches the engine. */
  inScope(path: string): boolean;

  /** The default branch and its HEAD SHA. Throws `ListingUnavailable` after retries. */
  head(project: string): Promise<ProjectHead>;

  /**
   * Every path changed between the commits (`straight=true`), or null when the diff could not be had
   * complete (the compare failed or `compare_timeout`): the adapter then walks the tree.
   */
  compare(project: string, fromSha: string, toSha: string): Promise<readonly Diff[] | null>;

  /**
   * Every in-scope `.md` file at `head` with its blob id. MUST NOT return a partial tree: missing files
   * would be marked removed. Throws `ListingUnavailable`.
   */
  listTree(project: string, head: ProjectHead): Promise<readonly GitLabFile[]>;

  /**
   * 1 page of the tree at the fixed HEAD commit: its files and the next page number ("" on the last page). A
   * source that has it lets a long listing pause and resume. May throw
   * `WaitRequired` (a `Retry-After` longer than the call can sleep).
   */
  listTreePage?(project: string, head: ProjectHead, page: string): Promise<readonly [readonly GitLabFile[], string]>;

  /**
   * Read 1 file. Null when it could not be read after retries (unread: its stored object is kept and the
   * import is incomplete). Throws `PermanentDocumentError` when it is not UTF-8 or over 1 MB.
   */
  readFile(file: GitLabFile): Promise<SourceDoc | null>;
}

export type PagedGitLabSource = GitLabSource & Required<Pick<GitLabSource, 'listTreePage'>>;
