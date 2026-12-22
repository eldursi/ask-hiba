// GitLabHttpSource over the GitLab REST API (v4, `read_api`) on the built-in `fetch` (ADR-0014).
//
// The importer reads only allowlisted projects and their Markdown files. Requests: `head` reads the project
// (its `default_branch`) and that branch (its HEAD commit), 2 calls, all an unchanged project costs.
// `compare` asks `repository/compare?from&to&straight=true` for the changed paths. `listTreePage` walks the whole
// tree with blob ids (the fallback). `readFile` reads one file at the HEAD SHA.
//
// If `head` or `listTreePage` fails after retries, it throws `ListingUnavailable`, never a partial tree, so the
// scope run keeps the project's documents. A failed or truncated compare returns `null` and the adapter walks the
// tree instead. A single file whose content fetch fails, or whose base64 is broken, reads as `null` (unread,
// kept). A file that is not UTF-8 throws `PermanentDocumentError` with its blob id; there is no size cap.
import { ListingUnavailable, PermanentDocumentError, errorMessage } from '../core/errors.js';
import type { Diff, GitLabFile, GitLabSource, ProjectHead } from '../core/gitlab-source.js';
import { inScope, parseFrontMatter, parseIdentifiers, titleFor, type SourceDoc } from '../core/gitlab-content.js';
import type { RetryPolicy } from '../core/retry.js';
import {
  asArray,
  asObject,
  getJson,
  isReadError,
  MalformedResponse,
  quote,
  requiredText,
  urlencode,
  validatedHttpsBase,
} from './http.js';

const PER_PAGE = 100; // the GitLab REST maximum per page: fewest calls for a full tree walk
// Strict base64 (standard alphabet, padding, no whitespace): `Buffer.from` alone accepts garbage.
const UTF8 = new TextDecoder('utf-8', { fatal: true });
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

interface GitLabHttpSourceOptions {
  readonly baseUrl: string;
  readonly token: string;
  /** 1 policy per run: it holds the run's retry budget. */
  readonly retry: RetryPolicy;
}

const warn = (text: string): void => console.warn(text);

/** Reads employee-readable Markdown from allowlisted GitLab projects via the REST API. */
export class GitLabHttpSource implements GitLabSource {
  private readonly api: string;
  private readonly token: string;
  private readonly retry: RetryPolicy;

  constructor(options: GitLabHttpSourceOptions) {
    validatedHttpsBase(options.baseUrl, 'GITLAB_BASE_URL'); // we only ever hit `<base>/api/v4/...`
    this.api = `${options.baseUrl.replace(/\/+$/, '')}/api/v4`;
    this.token = options.token;
    this.retry = options.retry;
  }

  private async getJson(path: string, params?: Record<string, string>) {
    const url = `${this.api}${path}${params ? `?${urlencode(params)}` : ''}`;
    return getJson(url, { 'PRIVATE-TOKEN': this.token }, this.retry);
  }

  async head(project: string): Promise<ProjectHead> {
    const pid = quote(project);
    try {
      const info = asObject((await this.getJson(`/projects/${pid}`)).body, 'project');
      // An empty repository has no default branch: `null` [VERIFY: the GitLab Projects API page lists default_branch as a
      // string and does not say it is null for an empty repository; it only lists `empty_repo` as "Whether the repository is empty."].
      // It has no commit to read, so no files are listed and nothing is removed: the project is reported unreadable and its state is kept.
      if (info.default_branch === null)
        throw new MalformedResponse('the project has no default branch (an empty repository)');
      if (typeof info.default_branch !== 'string' || !info.default_branch)
        throw new MalformedResponse('default_branch is not text');
      const branch = info.default_branch;
      if (typeof info.web_url !== 'string' || !info.web_url) throw new MalformedResponse('web_url is not text');
      const ref = asObject(
        (await this.getJson(`/projects/${pid}/repository/branches/${quote(branch)}`)).body,
        'branch',
      );
      const sha = asObject(ref.commit, 'branch commit').id;
      if (typeof sha !== 'string' || !sha) throw new MalformedResponse(`branch ${branch} has no commit id`);
      return { branch, sha, webUrl: info.web_url };
    } catch (e) {
      if (!isReadError(e)) throw e;
      console.error(`cannot read the head of ${project} after retries: ${errorMessage(e)}`);
      throw new ListingUnavailable(errorMessage(e));
    }
  }

  /** The project's web address from 1 project call, with no branch call. */
  async projectWebUrl(project: string): Promise<string> {
    try {
      const info = asObject((await this.getJson(`/projects/${quote(project)}`)).body, 'project');
      if (typeof info.web_url !== 'string' || !info.web_url) throw new MalformedResponse('web_url is not text');
      return info.web_url;
    } catch (e) {
      if (!isReadError(e)) throw e;
      console.error(`cannot read the project ${project} after retries: ${errorMessage(e)}`);
      throw new ListingUnavailable(errorMessage(e));
    }
  }

  /**
   * The paths changed between the two commits, or `null` when the tree must be walked: compare failed (a 404
   * when `from` is gone, any other error after retries) or reported `compare_timeout` (its size or time limit
   * was hit, so the diffs may be incomplete).
   */
  async compare(project: string, fromSha: string, toSha: string): Promise<readonly Diff[] | null> {
    try {
      const { body } = await this.getJson(`/projects/${quote(project)}/repository/compare`, {
        from: fromSha,
        to: toSha,
        straight: 'true',
      });
      const reply = asObject(body, 'compare');
      if (reply.compare_timeout) {
        warn(`compare ${project} ${fromSha}..${toSha} timed out; walking the tree`);
        return null;
      }
      return asArray(reply.diffs, 'compare diffs').map((raw) => {
        const d = asObject(raw, 'diff');
        return {
          oldPath: requiredText(d, 'old_path', 'diff'),
          newPath: requiredText(d, 'new_path', 'diff'),
          renamedFile: d.renamed_file === true,
          deletedFile: d.deleted_file === true,
        };
      });
    } catch (e) {
      if (!isReadError(e)) throw e;
      warn(`compare ${project} ${fromSha}..${toSha} failed (${errorMessage(e)}); walking the tree`);
      return null;
    }
  }

  /**
   * 1 page of the tree at the fixed commit `head.sha`, and the next page ("" when done). The tree of a commit
   * never changes, so a page number saved in a listing continuation resumes it exactly.
   */
  async listTreePage(
    project: string,
    head: ProjectHead,
    page: string,
  ): Promise<readonly [readonly GitLabFile[], string]> {
    try {
      const { body, headers } = await this.getJson(`/projects/${quote(project)}/repository/tree`, {
        recursive: 'true',
        ref: head.sha,
        per_page: String(PER_PAGE),
        page,
      });
      const files = asArray(body, 'tree page')
        .map((item) => asObject(item, 'tree item'))
        .filter((item) => item.type === 'blob' && inScope(String(item.path ?? '')))
        .map(
          (item): GitLabFile => ({
            repo: project,
            path: String(item.path ?? ''),
            blobId: requiredText(item, 'id', 'tree item'),
            ref: head.branch,
            webUrl: head.webUrl,
            commit: head.sha,
          }),
        );
      return [files, headers.get('X-Next-Page') || '']; // GitLab pagination: empty when done
    } catch (e) {
      if (!isReadError(e)) throw e;
      // This project only: none of its files are listed, so none are marked removed.
      console.error(`cannot enumerate ${project} after retries: ${errorMessage(e)}`);
      throw new ListingUnavailable(errorMessage(e));
    }
  }

  /**
   * The `committed_date` of 1 commit (`GET .../repository/commits/:sha`), as GitLab writes it, or `null` when it could
   * not be read after retries (the document is then unread: a date is never made up). The adapter caches it per run.
   */
  async commitDate(project: string, sha: string): Promise<string | null> {
    try {
      const { body } = await this.getJson(`/projects/${quote(project)}/repository/commits/${quote(sha)}`);
      const date = asObject(body, `commit ${sha}`).committed_date;
      if (typeof date !== 'string' || !date) throw new MalformedResponse(`commit ${sha} has no committed_date`);
      return date;
    } catch (e) {
      if (!isReadError(e)) throw e;
      console.error(`failed to read commit ${sha} of ${project}: ${errorMessage(e)}`);
      return null;
    }
  }

  async readFile(file: GitLabFile): Promise<SourceDoc | null> {
    const { repo, ref, webUrl, path } = file;
    let payload: Record<string, unknown>;
    let data: Buffer;
    let commitSha: string;
    try {
      const reply = await this.getJson(`/projects/${quote(repo)}/repository/files/${quote(path)}`, {
        ref: file.commit,
      });
      payload = asObject(reply.body, `file ${path} response`);
      // Require real base64 string content: a missing or malformed `content` must keep the prior document
      // (unread), not overwrite it with empty text.
      const encoded = payload.content;
      if (typeof encoded !== 'string') throw new MalformedResponse(`file ${path} response has no string content`);
      if (!BASE64.test(encoded)) throw new MalformedResponse(`file ${path} content is not valid base64`);
      data = Buffer.from(encoded, 'base64');
      commitSha = requiredText(payload, 'last_commit_id', `file ${path} response`);
    } catch (e) {
      if (!isReadError(e)) throw e;
      // A single unreadable or malformed file is kept (stays seen), not marked removed.
      console.error(`failed to read ${repo}:${path}; preserving prior state: ${errorMessage(e)}`);
      return null;
    }
    const blobId = String(payload.blob_id || file.blobId);
    // A body of any size is read; a body that is not UTF-8 is held back.
    let raw: string;
    try {
      raw = UTF8.decode(data);
    } catch {
      throw new PermanentDocumentError(repo, path, blobId);
    }
    const { meta, body } = parseFrontMatter(raw);
    const identifiers = meta.has('identifiers') ? parseIdentifiers(meta.get('identifiers')!) : [];
    // Percent-encode ref and path so citation URLs survive spaces, '#', '?' in branch and file names.
    const blob = `${quote(ref)}/${quote(path, '/')}`;
    return {
      path,
      repo,
      commitSha,
      content: raw,
      url: webUrl ? `${webUrl}/-/blob/${blob}` : blob,
      title: titleFor(meta, body, path),
      identifiers,
      blobId,
    };
  }
}
