// A fake GitLab REST v4 behind `fetch`.
import { contentSha } from '../../core/formats.js';
import { fakeFetch, jsonResponse, type FakeFetch } from './fake-http.js';

/** A file as the fake serves it: text or bytes, a blob id with its bytes, or any other value, sent as-is. */
export type FileContent =
  | string
  | Uint8Array
  | { readonly blobId: string; readonly raw: string | Uint8Array }
  | unknown[]
  | Record<string, unknown>;

export interface GitLabApiOptions {
  readonly branch?: string;
  readonly sha?: string;
  /** An HTTP status to answer, or the compare reply body. */
  readonly compare?: number | unknown;
  /** Project -> an HTTP status or an error to raise for every request of that project. */
  readonly failing?: Readonly<Record<string, number | Error>>;
  readonly pageSize?: number;
}

/** The `committed_date` the fake answers for a commit with no entry in `commits`. */
export const DEFAULT_COMMIT_DATE = '2026-01-02T03:04:05.000+00:00';

const isBlob = (c: FileContent): c is { blobId: string; raw: string | Uint8Array } =>
  typeof c === 'object' && !Array.isArray(c) && !(c instanceof Uint8Array) && 'blobId' in c && 'raw' in c;

export class GitLabApi {
  readonly fake: FakeFetch;
  readonly fileReads: string[] = [];
  readonly projectReads: string[] = [];
  /** Path -> `[status, retryAfter]` answered before its content; `null`: 503 on every attempt. */
  readonly failures = new Map<string, Array<[number, number | undefined]> | null>();
  /** Path -> the `last_commit_id` its read reports (default: the project's HEAD). */
  readonly lastCommits = new Map<string, string>();
  /** Commit sha -> its `committed_date`, or an HTTP status to answer instead (default date: `DEFAULT_COMMIT_DATE`). */
  readonly commits = new Map<string, string | number>();
  /** Every commit sha read, in order. */
  readonly commitReads: string[] = [];
  /** Mutable, so a test can move HEAD or change the compare answer between runs. */
  readonly options: { -readonly [K in keyof GitLabApiOptions]: GitLabApiOptions[K] };

  constructor(
    readonly projects: Record<string, Record<string, FileContent>>,
    options: GitLabApiOptions = {},
  ) {
    this.options = { ...options };
    this.fake = fakeFetch((url) => this.route(url));
  }

  get fetch(): typeof fetch {
    return this.fake.fetch;
  }

  get urls(): string[] {
    return this.fake.urls;
  }

  private static blob(content: FileContent): string {
    if (isBlob(content)) return content.blobId;
    return typeof content === 'string' || content instanceof Uint8Array ? contentSha(String(content)) : 'malformed';
  }

  headSha(project: string): string {
    const files = Object.entries(this.projects[project]!).map(([p, c]) => [p, GitLabApi.blob(c)]);
    return this.options.sha ?? contentSha(JSON.stringify(files.sort()));
  }

  private route(url: URL): Response {
    const [, rest = ''] = url.pathname.split('/api/v4/projects/');
    const slash = rest.indexOf('/');
    const pid = slash < 0 ? rest : rest.slice(0, slash);
    const tail = slash < 0 ? '' : rest.slice(slash + 1);
    const project = decodeURIComponent(pid);
    if (!tail) this.projectReads.push(project);
    const failure = this.options.failing?.[project];
    if (failure !== undefined) {
      if (typeof failure === 'number') return new Response('error', { status: failure });
      throw failure;
    }
    const files = this.projects[project]!;
    if (!tail) {
      return jsonResponse({
        default_branch: this.options.branch ?? 'main',
        web_url: `https://gitlab.example.com/${project}`,
      });
    }
    if (tail.startsWith('repository/branches/')) {
      return jsonResponse({ name: this.options.branch ?? 'main', commit: { id: this.headSha(project) } });
    }
    if (tail.startsWith('repository/commits/')) {
      const sha = decodeURIComponent(tail.slice('repository/commits/'.length));
      this.commitReads.push(sha);
      const commit = this.commits.get(sha) ?? DEFAULT_COMMIT_DATE;
      return typeof commit === 'number'
        ? new Response('error', { status: commit })
        : jsonResponse({ id: sha, committed_date: commit });
    }
    if (tail === 'repository/compare') {
      const compare = this.options.compare ?? 404;
      return typeof compare === 'number' ? new Response('error', { status: compare }) : jsonResponse(compare);
    }
    if (tail === 'repository/tree') {
      const tree = Object.entries(files).map(([path, c]) => ({ type: 'blob', path, id: GitLabApi.blob(c) }));
      const size = this.options.pageSize;
      if (!size) return jsonResponse(tree, { 'x-next-page': '' });
      const page = Number(url.searchParams.get('page') ?? '1');
      return jsonResponse(tree.slice((page - 1) * size, page * size), {
        'x-next-page': page * size < tree.length ? String(page + 1) : '',
      });
    }
    const path = decodeURIComponent(tail.slice('repository/files/'.length));
    this.fileReads.push(path);
    if (this.failures.has(path)) {
      const queue = this.failures.get(path);
      if (queue === null) return new Response('error', { status: 503 });
      const next = queue!.shift();
      if (next) {
        return new Response('error', {
          status: next[0],
          headers: next[1] === undefined ? {} : { 'retry-after': String(next[1]) },
        });
      }
    }
    const content = files[path]!;
    if (typeof content === 'object' && !(content instanceof Uint8Array) && !isBlob(content))
      return jsonResponse(content);
    const raw = isBlob(content) ? content.raw : (content as string | Uint8Array);
    const bytes = typeof raw === 'string' ? Buffer.from(raw, 'utf-8') : Buffer.from(raw);
    return jsonResponse({
      content: bytes.toString('base64'),
      blob_id: GitLabApi.blob(content),
      last_commit_id: this.lastCommits.get(path) ?? this.headSha(project),
    });
  }

  /** Each request so far as "project", "branches", "compare", "tree" or "files". */
  kinds(): string[] {
    return this.urls.map(
      (u) =>
        ['branches', 'compare', 'tree', 'files', 'commits'].find((k) => u.includes(`/repository/${k}`)) ?? 'project',
    );
  }
}
