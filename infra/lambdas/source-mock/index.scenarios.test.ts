// SourceMock scenarios: the dev test changes the mock's content between runs through the
// `MOCK_SCENARIO` environment variable. Each switch is checked on the raw answer and through the real clients
// of ingestion/sources over a fake `fetch` that calls the handler.
import { confluencePages, gitlabFiles } from '../../../ingestion/tests/support/source-listings.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handler } from './index.js';
import { ConfluenceHttpSource } from '../../../ingestion/sources/confluence-client.js';
import { GitLabHttpSource } from '../../../ingestion/sources/gitlab-client.js';
import { PermanentDocumentError } from '../../../ingestion/core/errors.js';
import { RetryPolicy } from '../../../ingestion/core/retry.js';

const HOST = 'mock.example';
const OLD_SHA = '0123456789abcdef0123456789abcdef01234567';
const NEW_SHA = 'fedcba9876543210fedcba9876543210fedcba98';
const PROJECT = '/gitlab/api/v4/projects/meridian%2Fhandbook';
const scenario = (value: unknown) => vi.stubEnv('MOCK_SCENARIO', JSON.stringify(value));

const raw = (rawPath: string, query: Record<string, string> = {}) =>
  handler({ rawPath, queryStringParameters: query, requestContext: { domainName: HOST } });
const call = async (rawPath: string, query: Record<string, string> = {}) => {
  const res = await raw(rawPath, query);
  return {
    status: res.statusCode,
    headers: res.headers,
    body: JSON.parse(res.body) as Record<string, unknown> & unknown[],
  };
};

const fakeFetch = (async (input: string | URL | Request) => {
  const url = new URL(String(input));
  const res = await raw(url.pathname, Object.fromEntries(url.searchParams));
  return new Response(res.body, { status: res.statusCode, headers: res.headers });
}) as typeof fetch;
const quick = () => new RetryPolicy({ sleepBudget: () => 0 });
const gitlabClient = () =>
  new GitLabHttpSource({
    baseUrl: `https://${HOST}/gitlab`,
    token: 'x',
    retry: quick(),
  });
const confluenceClient = () =>
  new ConfluenceHttpSource({
    baseUrl: `https://${HOST}/confluence`,
    email: 'a@b.c',
    apiToken: 'x',
    retry: quick(),
  });
const readme = async (client: GitLabHttpSource) => {
  const head = await client.head('meridian/handbook');
  const files = await gitlabFiles(client, 'meridian/handbook', head);
  return { head, files, file: files.find((f) => f.path === 'README.md') };
};

beforeEach(() => vi.stubGlobal('fetch', fakeFetch));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('SourceMock scenario state', () => {
  it('without MOCK_SCENARIO keeps the static data', async () => {
    const { head, files } = await readme(gitlabClient());
    expect(head.sha).toBe(OLD_SHA);
    expect(files.map((f) => f.path)).toEqual(['README.md', 'docs/onboarding.md']);
  });

  it('fails loudly on a scenario that is not JSON', async () => {
    vi.stubEnv('MOCK_SCENARIO', '{nope');
    await expect(raw(PROJECT)).rejects.toThrow(/MOCK_SCENARIO/);
  });
});

describe('SourceMock GitLab scenarios', () => {
  it('changes a file text and its blob id', async () => {
    const before = (await readme(gitlabClient())).file!;
    scenario({ gitlab: { files: { 'README.md': '# Meridian handbook\n\nThe team ships every Thursday.\n' } } });
    const { file } = await readme(gitlabClient());
    expect(file!.blobId).not.toBe(before.blobId);
    expect((await gitlabClient().readFile(file!))!.content).toContain('every Thursday');
  });

  it('deletes a file: not in the tree, 404 on read', async () => {
    scenario({ gitlab: { files: { 'docs/onboarding.md': null } } });
    expect((await readme(gitlabClient())).files.map((f) => f.path)).toEqual(['README.md']);
    expect((await call(`${PROJECT}/repository/files/docs%2Fonboarding.md`, { ref: OLD_SHA })).status).toBe(404);
  });

  it('renames a file: compare answers renamed_file and the client parses it', async () => {
    scenario({
      gitlab: {
        sha: NEW_SHA,
        files: { 'docs/onboarding.md': null, 'docs/welcome.md': '# Welcome\n\nNew starters get a laptop.\n' },
        compare: { diffs: [{ old_path: 'docs/onboarding.md', new_path: 'docs/welcome.md', renamed_file: true }] },
      },
    });
    const diffs = await gitlabClient().compare('meridian/handbook', OLD_SHA, NEW_SHA);
    expect(diffs).toEqual([
      { oldPath: 'docs/onboarding.md', newPath: 'docs/welcome.md', renamedFile: true, deletedFile: false },
    ]);
    expect((await readme(gitlabClient())).files.map((f) => f.path)).toEqual(['README.md', 'docs/welcome.md']);
  });

  it('answers a delete in compare', async () => {
    scenario({
      gitlab: {
        files: { 'README.md': null },
        compare: { diffs: [{ old_path: 'README.md', new_path: 'README.md', deleted_file: true }] },
      },
    });
    expect(await gitlabClient().compare('meridian/handbook', OLD_SHA, OLD_SHA)).toEqual([
      { oldPath: 'README.md', newPath: 'README.md', renamedFile: false, deletedFile: true },
    ]);
  });

  it('moves HEAD to a new SHA: the old ref no longer reads', async () => {
    scenario({ gitlab: { sha: NEW_SHA } });
    expect((await readme(gitlabClient())).head.sha).toBe(NEW_SHA);
    expect((await call(`${PROJECT}/repository/files/README.md`, { ref: OLD_SHA })).status).toBe(404);
    expect((await call(`${PROJECT}/repository/files/README.md`, { ref: NEW_SHA })).status).toBe(200);
  });

  it('answers the commit of the current HEAD with a fixed committed_date, 404 for another sha', async () => {
    expect(await gitlabClient().commitDate('meridian/handbook', OLD_SHA)).toBe('2026-12-01T09:00:00.000+00:00');
    scenario({ gitlab: { sha: NEW_SHA } });
    expect(await gitlabClient().commitDate('meridian/handbook', NEW_SHA)).toBe('2026-12-02T09:00:00.000+00:00');
    expect((await call(`${PROJECT}/repository/commits/${OLD_SHA}`)).status).toBe(404);
  });

  it('answers compare_timeout and the client falls back to null', async () => {
    scenario({ gitlab: { compare: { timeout: true } } });
    expect((await call(`${PROJECT}/repository/compare`, { from: 'a', to: 'b' })).body).toMatchObject({
      compare_timeout: true,
    });
    expect(await gitlabClient().compare('meridian/handbook', OLD_SHA, NEW_SHA)).toBeNull();
  });

  it('serves bytes that are not UTF-8: the client holds the file back', async () => {
    scenario({ gitlab: { nonUtf8: ['README.md'] } });
    const { file } = await readme(gitlabClient());
    await expect(gitlabClient().readFile(file!)).rejects.toBeInstanceOf(PermanentDocumentError);
  });

  it('answers 500 on every read of 1 file, and a new commit with a new blob id reads again', async () => {
    scenario({ gitlab: { unreadable: ['README.md'] } });
    const { file } = await readme(gitlabClient());
    expect((await call(`${PROJECT}/repository/files/README.md`, { ref: OLD_SHA })).status).toBe(500);
    expect(await gitlabClient().readFile(file!)).toBeNull(); // unread, kept
    scenario({ gitlab: { sha: NEW_SHA, files: { 'README.md': '# Fixed\n\nReadable again.\n' } } });
    const fixed = (await readme(gitlabClient())).file!;
    expect(fixed.blobId).not.toBe(file!.blobId);
    expect((await gitlabClient().readFile(fixed))!.content).toContain('Readable again');
  });
});

describe('SourceMock Confluence scenarios', () => {
  const summaries = async () => {
    const client = confluenceClient();
    return confluencePages(client, 'ENG', await client.spaceId('ENG'));
  };

  it('bumps a page version and changes a title', async () => {
    scenario({
      confluence: { pages: { '1001': { version: 2, title: 'Engineering summary', html: '<p>Changed.</p>' } } },
    });
    const pages = await summaries();
    expect(pages.find((p) => p.pageId === '1001')).toMatchObject({ version: 2, title: 'Engineering summary' });
    expect(pages.find((p) => p.pageId === '1002')).toMatchObject({ version: 1, title: 'On-call rota' });
    const read = await confluenceClient().readPage(pages[0]!);
    expect(read).toMatchObject({ version: 2, title: 'Engineering summary', bodyHtml: '<p>Changed.</p>' });
  });

  it('deletes a page: not listed, 404 on read', async () => {
    scenario({ confluence: { deleted: ['1002'] } });
    expect((await summaries()).map((p) => p.pageId)).toEqual(['1001']);
    expect((await call('/confluence/wiki/api/v2/pages/1002')).status).toBe(404);
  });

  it('adds and removes a deprecated label, found across paginated label and page listings', async () => {
    scenario({ confluence: { deprecated: ['1001', '1002'] } });
    const first = await call('/confluence/wiki/api/v2/spaces/100/content/labels', { limit: '250' });
    expect(first.headers.link).toContain('rel="next"'); // the label is on page 2
    expect((await summaries()).map((p) => p.deprecated)).toEqual([true, true]);
    const read = await confluenceClient().readPage((await summaries())[0]!);
    expect(read!.deprecated).toBe(true);
    scenario({ confluence: { deprecated: [] } });
    expect((await summaries()).map((p) => p.deprecated)).toEqual([false, false]);
    expect((await call('/confluence/wiki/api/v2/spaces/100/content/labels')).headers.link).toBeUndefined();
  });

  it('answers a label request with Retry-After', async () => {
    scenario({ confluence: { deprecated: ['1001'], labelRetryAfter: 90 } });
    const res = await call('/confluence/wiki/api/v2/spaces/100/content/labels');
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBe('90');
    expect((await call('/confluence/wiki/api/v2/spaces/100/pages')).status).toBe(200); // only labels are limited
  });

  it('answers 500 on every read of 1 page', async () => {
    scenario({ confluence: { unreadable: ['1002'] } });
    const pages = await summaries();
    expect((await call('/confluence/wiki/api/v2/pages/1002')).status).toBe(500);
    expect(await confluenceClient().readPage(pages[1]!)).toBeNull();
    scenario({ confluence: { pages: { '1002': { version: 2 } } } });
    expect(await confluenceClient().readPage((await summaries())[1]!)).toMatchObject({ version: 2 });
  });
});
