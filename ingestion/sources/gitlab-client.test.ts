// The GitLab client and the cases of its HTTP layer: `GitLabHttpSource` (ingestion/sources/gitlab-client.ts) against a fake GitLab REST API and the
// error shapes the real `fetch` raises.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ListingUnavailable, PermanentDocumentError } from '../core/errors.js';
import { RetryPolicy, WaitRequired } from '../core/retry.js';
import { GitLabHttpSource } from './gitlab-client.js';
import type { GitLabFile } from '../core/gitlab-source.js';
import {
  fakeWaits,
  fetchFailed,
  jsonResponse,
  noSleepRetry,
  noWaitRetry,
  settled,
  timeoutError,
} from '../tests/support/fake-http.js';
import { gitlabFiles } from '../tests/support/source-listings.js';
import { GitLabApi, type GitLabApiOptions, type FileContent } from '../tests/support/gitlab-api.js';

const PROJECT = 'team/repo';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const sourceFor = (api: GitLabApi, retry: RetryPolicy = noWaitRetry()): GitLabHttpSource => {
  vi.stubGlobal('fetch', api.fetch);
  return new GitLabHttpSource({ baseUrl: 'https://gitlab.example.com', token: 'tok', retry });
};

/** The files of 1 project from a full tree walk, and the files read. */
const listing = async (
  files: Record<string, FileContent>,
  options: GitLabApiOptions = {},
): Promise<{ listed: GitLabFile[]; docs: Array<Awaited<ReturnType<GitLabHttpSource['readFile']>>> }> => {
  const api = new GitLabApi({ [PROJECT]: files }, options);
  const source = sourceFor(api);
  const listed = [...(await gitlabFiles(source, PROJECT, await source.head(PROJECT)))];
  return { listed, docs: await Promise.all(listed.map((f) => source.readFile(f))) };
};

describe('GitLab HTTP source', () => {
  it('requires https base url', () => {
    for (const baseUrl of ['http://gitlab.example.com', 'https://user:pw@gitlab.example.com']) {
      expect(() => new GitLabHttpSource({ baseUrl, token: 't', retry: noWaitRetry() }), baseUrl).toThrow(
        /plain https URL/,
      );
    }
  });

  it('paginates with lowercase next page header', async () => {
    const { listed } = await listing({ 'a.md': '# a\nbody', 'b.md': '# b\nbody' }, { pageSize: 1 });
    expect(listed.map((f) => f.path).sort()).toEqual(['a.md', 'b.md']);
  });

  it('malformed replies leave the file unread not empty', async () => {
    for (const reply of [{ last_commit_id: 'c1' }, { content: 'QUJD' }, ['not', 'an', 'object'], { content: 5 }]) {
      const { listed, docs } = await listing({ 'x.md': reply });
      expect(listed, JSON.stringify(reply)).toHaveLength(1);
      expect(docs, JSON.stringify(reply)).toEqual([null]);
    }
  });

  it('enumeration failure raises fail closed', async () => {
    const api = new GitLabApi({ [PROJECT]: {} }, { failing: { [PROJECT]: new Error('gitlab down') } });
    await expect(sourceFor(api).head(PROJECT)).rejects.toBeInstanceOf(ListingUnavailable);
    const tree = new GitLabApi({ [PROJECT]: {} });
    const source = sourceFor(tree);
    const head = await source.head(PROJECT);
    const down = new GitLabApi({ [PROJECT]: {} }, { failing: { [PROJECT]: 403 } });
    await expect(sourceFor(down).listTreePage(PROJECT, head, '1')).rejects.toMatchObject({
      name: 'ListingUnavailable',
    });
  });

  it('consumes only dot md', async () => {
    const { listed, docs } = await listing({
      'keep.md': '# keep',
      'drop.markdown': '# d',
      'notes.txt': 'n',
      'diagram.png': 'p',
    });
    expect(listed.map((f) => f.path)).toEqual(['keep.md']);
    expect(docs.map((d) => d?.path)).toEqual(['keep.md']);
  });
});

describe('GitLab client reads', () => {
  it('head reads the project then its default branch', async () => {
    const api = new GitLabApi({ [PROJECT]: { 'a.md': '# a' } }, { branch: 'trunk' });
    const head = await sourceFor(api).head(PROJECT);
    expect(head).toEqual({
      branch: 'trunk',
      sha: api.headSha(PROJECT),
      webUrl: `https://gitlab.example.com/${PROJECT}`,
    });
    expect(api.urls).toEqual([
      'https://gitlab.example.com/api/v4/projects/team%2Frepo',
      'https://gitlab.example.com/api/v4/projects/team%2Frepo/repository/branches/trunk',
    ]);
  });

  it('head without a commit id is unavailable', async () => {
    const api = new GitLabApi({ [PROJECT]: {} }, { sha: '' });
    await expect(sourceFor(api).head(PROJECT)).rejects.toBeInstanceOf(ListingUnavailable);
  });

  it('compare returns the changed paths', async () => {
    const diffs = [
      { old_path: 'a.md', new_path: 'b.md', renamed_file: true, deleted_file: false },
      { old_path: 'c.md', new_path: 'c.md', deleted_file: true },
    ];
    const api = new GitLabApi({ [PROJECT]: {} }, { compare: { diffs } });
    expect(await sourceFor(api).compare(PROJECT, 'f', 't')).toEqual([
      { oldPath: 'a.md', newPath: 'b.md', renamedFile: true, deletedFile: false },
      { oldPath: 'c.md', newPath: 'c.md', renamedFile: false, deletedFile: true },
    ]);
    expect(api.urls).toEqual([
      'https://gitlab.example.com/api/v4/projects/team%2Frepo/repository/compare?from=f&to=t&straight=true',
    ]);
  });

  it('compare that is incomplete or failed returns null so the tree is walked', async () => {
    for (const compare of [
      404,
      { compare_timeout: true, diffs: [] },
      { diffs: 'x' },
      { diffs: [{ old_path: 'a' }] },
      {},
    ]) {
      const api = new GitLabApi({ [PROJECT]: {} }, { compare });
      expect(await sourceFor(api).compare(PROJECT, 'f', 't'), JSON.stringify(compare)).toBeNull();
    }
  });

  it('read file builds the document with its citation url title and identifiers', async () => {
    const markdown = '---\nidentifiers: jira-key=ABC-1\n---\n# Heading\nbody';
    const api = new GitLabApi({ [PROJECT]: { 'docs/a b#.md': { blobId: 'b1', raw: markdown } } }, { branch: 'feat x' });
    const source = sourceFor(api);
    const head = await source.head(PROJECT);
    const [file] = await gitlabFiles(source, PROJECT, head);
    const doc = await source.readFile(file!);
    expect(doc).toMatchObject({
      path: 'docs/a b#.md',
      repo: PROJECT,
      commitSha: api.headSha(PROJECT),
      content: markdown,
      title: 'Heading',
      blobId: 'b1',
      url: `https://gitlab.example.com/${PROJECT}/-/blob/feat%20x/docs/a%20b%23.md`,
    });
    expect(api.urls.at(-1)).toContain(`/repository/files/docs%2Fa%20b%23.md?ref=${api.headSha(PROJECT)}`);
  });

  it('a read answer with broken base64 leaves the file unread', async () => {
    const file: GitLabFile = { repo: PROJECT, path: 'a.md', blobId: 'b', ref: 'main', webUrl: '', commit: 'c' };
    for (const content of ['not base64!', 'QUJD\nREVG', 'QUJDR', 'QUJ=D']) {
      const api = new GitLabApi({ [PROJECT]: { 'a.md': { content, blob_id: 'b' } } });
      expect(await sourceFor(api).readFile(file), content).toBeNull();
    }
  });

  it('a read answer that is not utf-8 is held back and not read as text', async () => {
    const file: GitLabFile = { repo: PROJECT, path: 'a.md', blobId: 'b', ref: 'main', webUrl: '', commit: 'c' };
    const api = new GitLabApi({ [PROJECT]: { 'a.md': { blobId: 'b2', raw: new Uint8Array([0x23, 0xff, 0xfe]) } } });
    await expect(sourceFor(api).readFile(file)).rejects.toMatchObject({
      name: 'PermanentDocumentError',
      version: 'b2',
    });
    expect(
      await sourceFor(api)
        .readFile(file)
        .catch((e: unknown) => e),
    ).toBeInstanceOf(PermanentDocumentError);
  });

  it('a read answer with a body that is not json is left unread and not retried', async () => {
    let calls = 0;
    const fetchFn = (async () => {
      calls += 1;
      return new Response('{"content": "QU', { status: 200 });
    }) as typeof fetch;
    vi.stubGlobal('fetch', fetchFn);
    const source = new GitLabHttpSource({ baseUrl: 'https://gitlab.example.com', token: 't', retry: noWaitRetry() });
    expect(
      await source.readFile({ repo: PROJECT, path: 'a.md', blobId: 'b', ref: 'main', webUrl: '', commit: 'c' }),
    ).toBeNull();
    expect(calls).toBe(1); // a JSON syntax error is not transient
  });
});

describe('GitLab client HTTP', () => {
  const file: GitLabFile = { repo: PROJECT, path: 'a.md', blobId: 'b', ref: 'main', webUrl: '', commit: 'c' };

  it('every request refuses redirects, sends the token and carries a timeout signal', async () => {
    const api = new GitLabApi({ [PROJECT]: { 'a.md': '# a' } });
    await sourceFor(api).head(PROJECT);
    for (const init of api.fake.inits) {
      expect(init.redirect).toBe('error');
      expect(init.signal).toBeInstanceOf(AbortSignal);
      expect(init.headers).toMatchObject({ 'PRIVATE-TOKEN': 'tok', Accept: 'application/json' });
    }
  });

  it('a request that never answers is aborted by its timeout and the file counts as unread', async () => {
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => AbortSignal.abort(timeoutError()));
    const hangs = (async (_input: string | URL | Request, init?: RequestInit) => {
      if (init?.signal?.aborted) throw init.signal.reason;
      return new Promise<Response>(() => undefined);
    }) as typeof fetch;
    vi.stubGlobal('fetch', hangs);
    const source = new GitLabHttpSource({ baseUrl: 'https://gitlab.example.com', token: 't', retry: noWaitRetry() });
    expect(await source.readFile(file)).toBeNull();
    vi.mocked(AbortSignal.timeout).mockRestore();
  });

  it('a redirect is refused and not retried', async () => {
    let calls = 0;
    const fetchFn = (async () => {
      calls += 1;
      throw new TypeError('fetch failed', { cause: new Error('unexpected redirect') });
    }) as typeof fetch;
    vi.stubGlobal('fetch', fetchFn);
    const source = new GitLabHttpSource({ baseUrl: 'https://gitlab.example.com', token: 't', retry: noWaitRetry() });
    await expect(source.head(PROJECT)).rejects.toBeInstanceOf(ListingUnavailable);
    expect(calls).toBe(1);
  });

  it('transient failures are retried and a file then reads', async () => {
    const api = new GitLabApi({ [PROJECT]: { 'a.md': '# a' } });
    api.failures.set('a.md', [
      [503, undefined],
      [429, 2],
    ]);
    const { waits } = fakeWaits();
    const doc = await settled(sourceFor(api, noWaitRetry()).readFile(file));
    expect(doc?.path).toBe('a.md');
    expect(waits).toEqual([0, 2]);
  });

  it('a file that keeps failing after the retries is unread', async () => {
    const api = new GitLabApi({ [PROJECT]: { 'a.md': '# a' } });
    api.failures.set('a.md', null);
    expect(await sourceFor(api).readFile(file)).toBeNull();
    expect(api.fileReads).toHaveLength(4);
  });

  it('connection resets and timeouts are retried', async () => {
    const errors = [fetchFailed('ECONNRESET'), timeoutError(), fetchFailed('UND_ERR_HEADERS_TIMEOUT')];
    const inner = new GitLabApi({ [PROJECT]: { 'a.md': '# a' } });
    const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      const error = errors.shift();
      if (error) throw error;
      return inner.fetch(input, init);
    }) as typeof fetch;
    vi.stubGlobal('fetch', fetchFn);
    const source = new GitLabHttpSource({ baseUrl: 'https://gitlab.example.com', token: 't', retry: noWaitRetry() });
    expect(await source.readFile(file)).not.toBeNull();
    expect(errors).toEqual([]);
  });

  it('a retry after longer than a worker call can sleep is not swallowed as an unread file', async () => {
    const api = new GitLabApi({ [PROJECT]: { 'a.md': '# a' } });
    api.failures.set('a.md', [[429, 500]]);
    const retry = noWaitRetry();
    await expect(sourceFor(api, retry).readFile(file)).rejects.toBeInstanceOf(WaitRequired);
  });

  it('the remaining request header of the last answer is kept', async () => {
    const retry = noWaitRetry();
    const fetchFn = (async () =>
      jsonResponse(
        { default_branch: 'main', web_url: 'https://gitlab.example.com/g/p', commit: { id: 's' } },
        { 'ratelimit-remaining': '41' },
      )) as typeof fetch;
    vi.stubGlobal('fetch', fetchFn);
    const source = new GitLabHttpSource({ baseUrl: 'https://gitlab.example.com', token: 't', retry });
    await source.head(PROJECT);
    expect(retry.rateRemaining).toBe('41');
  });
});

describe('GitLab readFile blob id', () => {
  it('returns the blob id of the bytes it read, not the listed one or none', async () => {
    const api = new GitLabApi({ [PROJECT]: { 'a.md': { blobId: 'read-id', raw: '# a' } } });
    for (const blobId of ['listed-id', '']) {
      const listed: GitLabFile = { repo: PROJECT, path: 'a.md', blobId, ref: 'main', webUrl: '', commit: 'c' };
      expect((await sourceFor(api).readFile(listed))?.blobId).toBe('read-id');
    }
  });
});

describe('GitLab client edges', () => {
  const route = (answers: Record<string, unknown>): GitLabHttpSource => {
    vi.stubGlobal('fetch', (async (input: string | URL | Request) => {
      const url = String(input);
      const key = Object.keys(answers).find((k) => url.includes(k))!;
      return jsonResponse(answers[key]);
    }) as typeof fetch);
    return new GitLabHttpSource({ baseUrl: 'https://gitlab.example.com/', token: 't', retry: noWaitRetry() });
  };
  const file: GitLabFile = { repo: PROJECT, path: 'a.md', blobId: 'listed', ref: 'main', webUrl: '', commit: '' };

  it('an empty repository (no default branch) lists no files: it is unavailable, without a branch request', async () => {
    const requested: string[] = [];
    vi.stubGlobal('fetch', (async (input: string | URL | Request) => {
      requested.push(String(input));
      return jsonResponse({ default_branch: null, web_url: 'https://gitlab.example.com/g/p', empty_repo: true });
    }) as typeof fetch);
    const source = new GitLabHttpSource({ baseUrl: 'https://gitlab.example.com/', token: 't', retry: noWaitRetry() });
    await expect(source.head(PROJECT)).rejects.toMatchObject({
      name: 'ListingUnavailable',
      reason: expect.stringContaining('empty repository'),
    });
    expect(requested).toHaveLength(1);
  });

  it('a project answer without a default branch name or web url is unavailable', async () => {
    await expect(
      route({ '/projects/': { web_url: 'https://gitlab.example.com/g/p' } }).head(PROJECT),
    ).rejects.toBeInstanceOf(ListingUnavailable);
    await expect(route({ '/projects/': { default_branch: 'main' } }).head(PROJECT)).rejects.toBeInstanceOf(
      ListingUnavailable,
    );
  });

  it('a default branch that is not text is unavailable', async () => {
    const webUrl = 'https://gitlab.example.com/g/p';
    await expect(route({ '/projects/': { default_branch: 5, web_url: webUrl } }).head(PROJECT)).rejects.toBeInstanceOf(
      ListingUnavailable,
    );
    await expect(
      route({ '/branches/': { commit: 'x' }, '/projects/': { default_branch: 'm', web_url: webUrl } }).head(PROJECT),
    ).rejects.toBeInstanceOf(ListingUnavailable);
  });

  it('a tree page that is not a list is unavailable and an item without a path is dropped', async () => {
    const head = { branch: 'main', sha: 's', webUrl: '' };
    await expect(route({ '/tree': { not: 'a list' } }).listTreePage(PROJECT, head, '1')).rejects.toBeInstanceOf(
      ListingUnavailable,
    );
    const [files, next] = await route({
      '/tree': [{ type: 'blob' }, { type: 'tree', path: 'd.md' }, { type: 'blob', path: 'k.md', id: 'k1' }],
    }).listTreePage(PROJECT, head, '1');
    expect(files).toEqual([{ repo: PROJECT, path: 'k.md', blobId: 'k1', ref: 'main', webUrl: '', commit: 's' }]);
    expect(next).toBe('');
  });

  it('a tree item without a blob id is unavailable, not a file with an empty id', async () => {
    const head = { branch: 'main', sha: 's', webUrl: '' };
    await expect(
      route({ '/tree': [{ type: 'blob', path: 'k.md' }] }).listTreePage(PROJECT, head, '1'),
    ).rejects.toBeInstanceOf(ListingUnavailable);
  });

  it('a file answer without a blob id uses the listed blob id, and a url without a project url', async () => {
    const doc = await route({
      '/files/': { last_commit_id: 'c9', content: Buffer.from('# T\nbody').toString('base64') },
    }).readFile(file);
    expect(doc).toMatchObject({ blobId: 'listed', commitSha: 'c9', url: 'main/a.md', title: 'T' });
    const web = await route({ '/files/': { last_commit_id: 'c9', content: '' } }).readFile({
      ...file,
      webUrl: 'https://gitlab.example.com/team/repo',
      commit: 'c',
    });
    expect(web).toMatchObject({
      content: '',
      url: 'https://gitlab.example.com/team/repo/-/blob/main/a.md',
      title: 'a.md',
    });
  });

  it('a body of any size is read; only a body that is not UTF-8 is permanent', async () => {
    const big = Buffer.alloc(2 * 1024 * 1024, 0x61);
    const doc = await route({ '/files/': { last_commit_id: 'c9', content: big.toString('base64') } }).readFile(file);
    expect(doc!.content).toHaveLength(2 * 1024 * 1024);
    const bad = Buffer.from([0x61, 0xff]).toString('base64');
    await expect(route({ '/files/': { last_commit_id: 'c9', content: bad } }).readFile(file)).rejects.toMatchObject({
      name: 'PermanentDocumentError',
      version: 'listed',
    });
  });

  it('commitDate reads committed_date of 1 commit, null when it fails, and passes a wait through (D-282)', async () => {
    const api = new GitLabApi({ [PROJECT]: {} });
    api.commits.set('c1', '2026-03-04T05:06:07.000+02:00');
    api.commits.set('c2', 500);
    const source = sourceFor(api);
    expect(await source.commitDate(PROJECT, 'c1')).toBe('2026-03-04T05:06:07.000+02:00');
    expect(api.urls).toEqual(['https://gitlab.example.com/api/v4/projects/team%2Frepo/repository/commits/c1']);
    expect(await source.commitDate(PROJECT, 'c2')).toBeNull();
    const noDate = route({ '/commits/': { id: 'c3' } });
    expect(await noDate.commitDate(PROJECT, 'c3')).toBeNull();
    const retryAfter = (async () =>
      new Response('x', { status: 429, headers: { 'retry-after': '9' } })) as typeof fetch;
    vi.stubGlobal('fetch', retryAfter);
    const waiting = new GitLabHttpSource({
      baseUrl: 'https://gitlab.example.com',
      token: 't',
      retry: noSleepRetry(),
    });
    await expect(waiting.commitDate(PROJECT, 'c4')).rejects.toBeInstanceOf(WaitRequired);
  });

  it('a wait for step functions passes through head compare and listing', async () => {
    const waiting = (): RetryPolicy => noSleepRetry();
    const retryAfter = (async () =>
      new Response('x', { status: 429, headers: { 'retry-after': '9' } })) as typeof fetch;
    vi.stubGlobal('fetch', retryAfter);
    const source = new GitLabHttpSource({ baseUrl: 'https://gitlab.example.com', token: 't', retry: waiting() });
    const head = { branch: 'main', sha: 's', webUrl: '' };
    await expect(source.head(PROJECT)).rejects.toBeInstanceOf(WaitRequired);
    await expect(source.compare(PROJECT, 'a', 'b')).rejects.toBeInstanceOf(WaitRequired);
    await expect(source.listTreePage(PROJECT, head, '1')).rejects.toBeInstanceOf(WaitRequired);
  });

  it('propagates programming errors uncaught instead of swallowing them as ListingUnavailable or null', async () => {
    const head = { branch: 'main', sha: 's', webUrl: '' };
    for (const bug of [
      new ReferenceError('missingVar is not defined'),
      new TypeError("Cannot read properties of undefined (reading 'x')"),
    ]) {
      vi.stubGlobal('fetch', (async () => {
        throw bug;
      }) as typeof fetch);
      const source = new GitLabHttpSource({ baseUrl: 'https://gitlab.example.com', token: 't', retry: noWaitRetry() });
      await expect(source.head(PROJECT)).rejects.toBe(bug);
      await expect(source.projectWebUrl(PROJECT)).rejects.toBe(bug);
      await expect(source.compare(PROJECT, 'a', 'b')).rejects.toBe(bug);
      await expect(source.listTreePage(PROJECT, head, '1')).rejects.toBe(bug);
      await expect(source.commitDate(PROJECT, 'c1')).rejects.toBe(bug);
      await expect(source.readFile(file)).rejects.toBe(bug);
    }
  });
});
