// The GitLab adapter of the scope run. A fake GitLab REST API
// behind `fetch` (support/gitlab-api.ts), fake S3 stores and the real scope run (support/adapter-run.ts).
// Covers: only .md, citation on the default branch, an unchanged project costs 2 calls, a diff is judged on its
// paths, when to walk the tree, a failed listing keeps everything, a held-back blob is not read again, an
// inventory drops records of missing keys, a paused listing resumes, `modified_at` from the last commit,
// and no body cap.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ListingUnavailable } from './errors.js';
import { contentSha } from './formats.js';
import { buildMetadata } from './gitlab-content.js';
import { COMPARE_MAX_PATHS, GitLabScopeAdapter } from './gitlab-scope-adapter.js';
import { inspectMetadata } from './metadata.js';
import { RetryPolicy } from './retry.js';
import type { Listing } from './scope-adapter.js';
import { emptyState, type DocRecord, type GitlabCursor, type ScopeState } from './state.js';
import { GitLabHttpSource } from '../sources/gitlab-client.js';
import { Bucket, owner } from '../tests/support/adapter-run.js';
import { errorResponse, noSleepRetry, noWaitRetry } from '../tests/support/fake-http.js';
import { GitLabApi, type FileContent, type GitLabApiOptions } from '../tests/support/gitlab-api.js';

const PROJECT = 'team/repo';
const BASE = 'https://gitlab.example.com';
const never = (): boolean => false;
const blob = (text: string): string => contentSha(text);
const diff = (newPath: string, o: { old?: string; renamed?: boolean; deleted?: boolean } = {}) => ({
  old_path: o.old ?? newPath,
  new_path: newPath,
  renamed_file: o.renamed ?? false,
  deleted_file: o.deleted ?? false,
});
const epoch = (iso: string): number => Math.floor(Date.parse(iso) / 1000);
const record = (v: string): DocRecord => ({ v, body: { sha: 's', etag: '"e"' }, meta: { sha: 'm', etag: '"f"' } });

afterEach(() => vi.unstubAllGlobals());

type Intercept = (url: URL, n: number) => Response | undefined;

/** A fake GitLab, a client over it (optionally with a request interceptor) and an adapter factory. */
const make = (
  projects: Record<string, Record<string, FileContent>>,
  options: GitLabApiOptions = {},
  retry: RetryPolicy = noWaitRetry(),
  intercept?: Intercept,
) => {
  const api = new GitLabApi(projects, options);
  let n = 0;
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) =>
    intercept?.(new URL(String(input)), ++n) ?? api.fetch(input, init)) as typeof fetch;
  vi.stubGlobal('fetch', fetchFn);
  const source = new GitLabHttpSource({ baseUrl: BASE, token: 't', retry });
  return { api, source, adapter: (project = PROJECT) => new GitLabScopeAdapter(source, project) };
};

const stateAt = (sha: string, patch: Partial<ScopeState> = {}): ScopeState => ({
  ...emptyState('gitlab', PROJECT),
  cursor: { branch: 'main', sha },
  ...patch,
});
const listingOf = (outcome: Awaited<ReturnType<GitLabScopeAdapter['list']>>): Listing => {
  if (!('done' in outcome)) throw new Error(`not a finished listing: ${JSON.stringify(outcome)}`);
  return outcome.done;
};
const FILES = { 'a.md': '# A\nbody a', 'b.md': '# B\nbody b', 'c.md': '# C\nbody c' };
const waiting = (): RetryPolicy => noSleepRetry();
const treeRequest =
  (page: string): Intercept =>
  (url) =>
    url.pathname.endsWith('/repository/tree') && url.searchParams.get('page') === page ? errorResponse(503) : undefined;

describe('an unchanged project', () => {
  it('costs exactly 2 calls and names nothing: an empty delta at the cursor', async () => {
    const { api, adapter } = make({ [PROJECT]: FILES });
    const state = stateAt(api.headSha(PROJECT), { docs: { 'a.md': record(blob(FILES['a.md'])) } });
    expect(await adapter().list(state, PROJECT, null, never)).toEqual({
      done: { kind: 'delta', target: state.cursor, refs: [], removals: [] },
    });
    expect(api.kinds()).toEqual(['project', 'branches']);
  });
});

describe('a changed head on the same branch: a compare is a delta', () => {
  const changed = async (diffs: unknown[]) => {
    const { api, adapter } = make({ [PROJECT]: FILES }, { compare: { diffs } });
    const out = listingOf(await adapter().list(stateAt('0'.repeat(40)), PROJECT, null, never));
    return { api, out };
  };

  it('a new or changed .md path is a ref with no blob id; the target is the head', async () => {
    const { api, out } = await changed([diff('a.md'), diff('dir/new.md')]);
    expect(out).toEqual({
      kind: 'delta',
      target: { branch: 'main', sha: api.headSha(PROJECT) },
      removals: [],
      refs: [
        { key: 'a.md', path: 'a.md', v: null },
        { key: 'dir/new.md', path: 'dir/new.md', v: null },
      ],
    });
    expect(api.kinds()).toEqual(['project', 'branches', 'compare']);
    expect(new URL(api.urls[2]!).searchParams.get('straight')).toBe('true');
  });

  it('a deleted file is a removal, and nothing is fetched for it', async () => {
    const { out } = await changed([diff('b.md', { deleted: true })]);
    expect(out.removals).toEqual(['b.md']);
    expect(out.refs).toEqual([]);
  });

  it('a rename removes the old key and fetches the new one', async () => {
    const { out } = await changed([diff('new/name.md', { old: 'old/name.md', renamed: true })]);
    expect(out.removals).toEqual(['old/name.md']);
    expect(out.refs).toEqual([{ key: 'new/name.md', path: 'new/name.md', v: null }]);
  });

  it('a path that is not .md fetches nothing and removes nothing; each side of a rename is judged alone', async () => {
    const { out } = await changed([
      diff('notes.txt'),
      diff('image.png', { deleted: true }),
      diff('moved.md', { old: 'was.txt', renamed: true }), // old side out of scope: no removal
      diff('now.txt', { old: 'was.md', renamed: true }), // new side out of scope: no ref
    ]);
    expect(out.refs).toEqual([{ key: 'moved.md', path: 'moved.md', v: null }]);
    expect(out.removals).toEqual(['was.md']);
  });

  it('the 500th path is still a delta', async () => {
    const paths = Array.from({ length: COMPARE_MAX_PATHS }, (_, i) => diff(`p${i}.md`));
    const { out, api } = await changed(paths);
    expect(out.kind).toBe('delta');
    expect(out.refs).toHaveLength(COMPARE_MAX_PATHS);
    expect(api.kinds()).not.toContain('tree');
  });
});

describe('the tree walk: a complete inventory', () => {
  const walked = async (state: ScopeState, options: GitLabApiOptions = {}) => {
    const made = make({ [PROJECT]: FILES }, options);
    return { ...made, out: listingOf(await made.adapter().list(state, PROJECT, null, never)) };
  };
  const all = [
    { key: 'a.md', path: 'a.md', v: blob(FILES['a.md']) },
    { key: 'b.md', path: 'b.md', v: blob(FILES['b.md']) },
    { key: 'c.md', path: 'c.md', v: blob(FILES['c.md']) },
  ];

  it('no cursor: every file is a ref with its blob id; the target is the walked head', async () => {
    const { out, api } = await walked(emptyState('gitlab', PROJECT));
    expect(out).toEqual({
      kind: 'inventory',
      target: { branch: 'main', sha: api.headSha(PROJECT) },
      refs: all,
      removals: [],
    });
    expect(api.kinds()).toEqual(['project', 'branches', 'tree']);
  });

  it('a changed default branch walks the tree, with no compare', async () => {
    const { out, api } = await walked(
      stateAt('1'.repeat(40), { cursor: { branch: 'old-branch', sha: '1'.repeat(40) } }),
    );
    expect(out.kind).toBe('inventory');
    expect(api.kinds()).not.toContain('compare');
  });

  it('a compare that answers 404 walks the tree', async () => {
    const { out, api } = await walked(stateAt('1'.repeat(40)), { compare: 404 });
    expect(out.kind).toBe('inventory');
    expect(api.kinds()).toEqual(['project', 'branches', 'compare', 'tree']);
  });

  it('a compare with compare_timeout walks the tree', async () => {
    const { out } = await walked(stateAt('1'.repeat(40)), {
      compare: { compare_timeout: true, diffs: [diff('a.md')] },
    });
    expect(out.kind).toBe('inventory');
    expect(out.refs).toHaveLength(3);
  });

  it('a compare of 501 paths walks the tree', async () => {
    const paths = Array.from({ length: COMPARE_MAX_PATHS + 1 }, (_, i) => diff(`p${i}.md`));
    const { out } = await walked(stateAt('1'.repeat(40)), { compare: { diffs: paths } });
    expect(out.kind).toBe('inventory');
    expect(out.refs.map((r) => r.key)).toEqual(['a.md', 'b.md', 'c.md']);
  });

  it('a key in refetch walks the tree even when the head equals the cursor (stored bytes are unknown)', async () => {
    const made = make({ [PROJECT]: FILES });
    const docs = Object.fromEntries(Object.entries(FILES).map(([k, t]) => [k, record(blob(t))]));
    const state = stateAt(made.api.headSha(PROJECT), { docs, refetch: ['b.md'] });
    const out = listingOf(await made.adapter().list(state, PROJECT, null, never));
    expect(out.kind).toBe('inventory');
    expect(out.refs).toEqual([all[1]]);
    expect(out.removals).toEqual([]);
  });

  it('refs are new, changed or refetch keys; removals are stored keys missing from the tree; non-.md is ignored', async () => {
    const made = make({ [PROJECT]: { ...FILES, 'logo.png': 'png' } });
    const docs = {
      'a.md': record(blob(FILES['a.md'])),
      'b.md': record('old-blob'),
      'gone.md': record('x'),
      'old.txt': record('y'),
    };
    const state = stateAt('1'.repeat(40), { docs, refetch: ['a.md'] });
    const out = listingOf(await made.adapter().list({ ...state, cursor: null }, PROJECT, null, never));
    expect(out.refs).toEqual(all); // a (refetch), b (blob differs), c (new)
    expect(out.removals).toEqual(['gone.md', 'old.txt']);
  });

  it('an unchanged stored file is not a ref', async () => {
    const made = make({ [PROJECT]: FILES });
    const docs = Object.fromEntries(Object.entries(FILES).map(([k, t]) => [k, record(blob(t))]));
    const out = listingOf(await made.adapter().list({ ...emptyState('gitlab', PROJECT), docs }, PROJECT, null, never));
    expect(out.refs).toEqual([]);
    expect(out.removals).toEqual([]);
  });
});

describe('a paused tree walk and the waits', () => {
  const PAGED = { ...FILES };
  const target = (api: GitLabApi): GitlabCursor => ({ branch: 'main', sha: api.headSha(PROJECT) });

  it('pauses after a page when the time is up, and a new adapter resumes at the saved page with the same listing', async () => {
    const { api, adapter } = make({ [PROJECT]: PAGED }, { pageSize: 1 });
    const paused = await adapter().list(emptyState('gitlab', PROJECT), PROJECT, null, () => true);
    expect(paused).toEqual({
      paused: {
        stage: 'listing',
        kind: 'inventory',
        target: target(api),
        phase: 'tree',
        next: '2',
        found: [['a.md', blob(FILES['a.md'])]],
      },
    });
    expect(api.kinds()).toEqual(['project', 'branches', 'tree']);
    const resumed = await adapter().list(
      emptyState('gitlab', PROJECT),
      PROJECT,
      (paused as { paused: never }).paused,
      never,
    );
    const whole = await make({ [PROJECT]: PAGED }, { pageSize: 1 })
      .adapter()
      .list(emptyState('gitlab', PROJECT), PROJECT, null, never);
    expect(listingOf(resumed)).toEqual(listingOf(whole));
    expect(api.kinds()).toEqual(['project', 'branches', 'tree', 'tree', 'tree']); // the resume made no head call
  });

  it('a resumed walk asks for the saved page and the following ones only, and not the head', async () => {
    const { api, adapter } = make({ [PROJECT]: PAGED }, { pageSize: 1 });
    const saved = {
      stage: 'listing',
      kind: 'inventory',
      target: target(api),
      phase: 'tree',
      next: '2',
      found: [['a.md', blob(FILES['a.md'])]],
    } as const;
    const out = listingOf(await adapter().list(emptyState('gitlab', PROJECT), PROJECT, saved, never));
    expect(api.kinds()).toEqual(['tree', 'tree']);
    expect(api.urls.map((u) => new URL(u).searchParams.get('page'))).toEqual(['2', '3']);
    expect(out.refs.map((r) => r.key)).toEqual(['a.md', 'b.md', 'c.md']);
  });

  it('the first request of a call is made even when the time is up, so every call moves forward', async () => {
    const { api, adapter } = make({ [PROJECT]: PAGED }, { pageSize: 1 });
    const saved = {
      stage: 'listing',
      kind: 'inventory',
      target: target(api),
      phase: 'tree',
      next: '2',
      found: [['a.md', blob(FILES['a.md'])]],
    } as const;
    const out = await adapter().list(emptyState('gitlab', PROJECT), PROJECT, saved, () => true);
    expect(out).toMatchObject({
      paused: {
        next: '3',
        found: [
          ['a.md', blob(FILES['a.md'])],
          ['b.md', blob(FILES['b.md'])],
        ],
      },
    });
  });

  it('a long Retry-After in a tree page pauses with the wait and the saved page', async () => {
    const intercept: Intercept = (url) =>
      url.searchParams.get('page') === '2'
        ? new Response('x', { status: 429, headers: { 'retry-after': '120' } })
        : undefined;
    const { api, adapter } = make({ [PROJECT]: PAGED }, { pageSize: 1 }, waiting(), intercept);
    const out = await adapter().list(emptyState('gitlab', PROJECT), PROJECT, null, never);
    expect(out).toEqual({
      wait: 120,
      saved: {
        stage: 'listing',
        kind: 'inventory',
        target: target(api),
        phase: 'tree',
        next: '2',
        found: [['a.md', blob(FILES['a.md'])]],
      },
    });
  });

  it('a long Retry-After at the head or at the compare has nothing to save: the wait comes with a null listing', async () => {
    const asked =
      (kind: string): Intercept =>
      (url) =>
        url.pathname.includes(kind) ? new Response('x', { status: 429, headers: { 'retry-after': '90' } }) : undefined;
    const atHead = make({ [PROJECT]: PAGED }, {}, waiting(), asked('/api/v4/projects/team%2Frepo'));
    expect(await atHead.adapter().list(emptyState('gitlab', PROJECT), PROJECT, null, never)).toEqual({
      wait: 90,
      saved: null,
    });
    const atCompare = make({ [PROJECT]: PAGED }, {}, waiting(), asked('/repository/compare'));
    expect(await atCompare.adapter().list(stateAt('1'.repeat(40)), PROJECT, null, never)).toEqual({
      wait: 90,
      saved: null,
    });
  });
});

describe('a failed listing is ListingUnavailable, never a partial set', () => {
  it('a failed second tree page throws and returns nothing', async () => {
    const { adapter } = make({ [PROJECT]: FILES }, { pageSize: 1 }, noWaitRetry(), treeRequest('2'));
    const error = await adapter()
      .list(emptyState('gitlab', PROJECT), PROJECT, null, never)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ListingUnavailable);
  });

  it('a failed head throws', async () => {
    const { adapter } = make({ [PROJECT]: FILES }, { failing: { [PROJECT]: 503 } });
    await expect(adapter().list(stateAt('1'.repeat(40)), PROJECT, null, never)).rejects.toBeInstanceOf(
      ListingUnavailable,
    );
  });

  it('a failed page in a resumed walk throws', async () => {
    const { api, adapter } = make({ [PROJECT]: FILES }, { pageSize: 1 }, noWaitRetry(), treeRequest('2'));
    const saved = {
      stage: 'listing',
      kind: 'inventory',
      target: { branch: 'main', sha: api.headSha(PROJECT) },
      phase: 'tree',
      next: '2',
      found: [],
    } as const;
    await expect(adapter().list(emptyState('gitlab', PROJECT), PROJECT, saved, never)).rejects.toBeInstanceOf(
      ListingUnavailable,
    );
  });

  it('the run keeps every stored document and records the scope unreadable', async () => {
    const bucket = new Bucket('gitlab');
    const good = make({ [PROJECT]: FILES });
    expect(await bucket.run(good.adapter(), PROJECT, 1)).toEqual({ status: 'complete', partial: false });
    const stored = bucket.corpusKeys();
    const bad = make({ [PROJECT]: FILES }, { pageSize: 1, sha: 'moved' }, noWaitRetry(), treeRequest('2'));
    expect(await bucket.run(bad.adapter(), PROJECT, 2)).toEqual({ status: 'failed', error: 'ListingUnavailable' });
    expect(bucket.corpusKeys()).toEqual(stored);
    expect(bucket.state(PROJECT).unreadable).toMatchObject({ since: '2026-12-03T03:00:00Z' });
  });
});

describe('read', () => {
  const target: GitlabCursor = { branch: 'main', sha: 'a'.repeat(40) };

  it('returns the document and the blob id of the bytes read; the citation points at the default branch', async () => {
    const { api, adapter } = make({ [PROJECT]: { 'dir/a.md': '# Title\nbody' } });
    const result = await adapter().read({ key: 'dir/a.md', path: 'dir/a.md', v: null }, target);
    expect(result).toMatchObject({ kind: 'read', v: blob('# Title\nbody') });
    if (result.kind !== 'read') throw new Error('not read');
    expect(result.doc.body).toBe('# Title\nbody\n');
    const attributes = JSON.parse(result.doc.metadata).metadataAttributes;
    expect(attributes.url.value.stringValue).toBe(`${BASE}/${PROJECT}/-/blob/main/dir/a.md`);
    expect(attributes.title.value.stringValue).toBe('Title');
    expect(api.fileReads).toEqual(['dir/a.md']);
  });

  it('takes the project web address from the head once, and not at all after a listing that read it', async () => {
    const fresh = make({ [PROJECT]: FILES });
    const adapter = fresh.adapter();
    await adapter.read({ key: 'a.md', path: 'a.md', v: null }, target);
    await adapter.read({ key: 'b.md', path: 'b.md', v: null }, target);
    expect(fresh.api.projectReads).toEqual([PROJECT]); // 1 project read, for the web address, shared by both reads
    const listed = make({ [PROJECT]: FILES });
    const same = listed.adapter();
    await same.list(emptyState('gitlab', PROJECT), PROJECT, null, never);
    await same.read({ key: 'a.md', path: 'a.md', v: null }, target);
    expect(listed.api.projectReads).toEqual([PROJECT]); // the listing's head call only
  });

  it('a resumed read asks 1 project call for the web address and no branch call, so a renamed default branch cannot fail it', async () => {
    const intercept: Intercept = (url) =>
      url.pathname.includes('/repository/branches/') ? new Response('gone', { status: 404 }) : undefined;
    const { api, adapter } = make({ [PROJECT]: FILES }, {}, undefined, intercept);
    const result = await adapter().read({ key: 'a.md', path: 'a.md', v: null }, target);
    expect(result.kind).toBe('read');
    expect(api.kinds()).toEqual(['project', 'files', 'commits']);
  });

  it('a read that fails after retries is unread with the blob id of a tree entry', async () => {
    const { api, adapter } = make({ [PROJECT]: FILES });
    api.failures.set('a.md', null);
    expect(await adapter().read({ key: 'a.md', path: 'a.md', v: 'blob-1' }, target)).toMatchObject({
      kind: 'unread',
      v: 'blob-1',
    });
  });

  it('a compare path that fails to read is unread under commit:<head sha>', async () => {
    const { api, adapter } = make({ [PROJECT]: FILES });
    api.failures.set('a.md', null);
    expect(await adapter().read({ key: 'a.md', path: 'a.md', v: null }, target)).toMatchObject({
      kind: 'unread',
      v: `commit:${'a'.repeat(40)}`,
    });
  });

  it('an unreadable project head makes the read unread, never a throw', async () => {
    const { adapter } = make({ [PROJECT]: FILES }, { failing: { [PROJECT]: 503 } });
    expect(await adapter().read({ key: 'a.md', path: 'a.md', v: 'b1' }, target)).toMatchObject({
      kind: 'unread',
      v: 'b1',
    });
  });

  it('a file that is not UTF-8 is permanent with its blob id (the only permanent reason)', async () => {
    const { adapter } = make({ [PROJECT]: { 'l.md': { blobId: 'blob-l', raw: new Uint8Array([0x61, 0xff, 0x62]) } } });
    expect(await adapter().read({ key: 'l.md', path: 'l.md', v: null }, target)).toEqual({
      kind: 'permanent',
      v: 'blob-l',
      reason: 'not-utf8',
    });
  });

  it('a long Retry-After on a file read is a WaitRequired for the scope run', async () => {
    const intercept: Intercept = (url) =>
      url.pathname.includes('/repository/files/')
        ? new Response('x', { status: 429, headers: { 'retry-after': '77' } })
        : undefined;
    const { adapter } = make({ [PROJECT]: FILES }, {}, waiting(), intercept);
    await expect(adapter().read({ key: 'a.md', path: 'a.md', v: null }, target)).rejects.toMatchObject({
      name: 'WaitRequired',
      seconds: 77,
    });
  });

  it('an answer with no blob id for a compare path is read under commit:<head sha>, never an empty identity', async () => {
    const answer = { content: Buffer.from('# T\nbody').toString('base64'), last_commit_id: 'c1' };
    const { adapter } = make({ [PROJECT]: { 'x.md': answer } });
    expect(await adapter().read({ key: 'x.md', path: 'x.md', v: null }, target)).toMatchObject({
      kind: 'read',
      v: `commit:${'a'.repeat(40)}`,
    });
  });
});

describe('modified_at is the last commit date of the file', () => {
  const metadataOf = (bucket: Bucket, key: string) =>
    JSON.parse(bucket.text(`gitlab/${PROJECT}/${key}.metadata.json`)!).metadataAttributes;

  it('equals the epoch of committed_date and replaces a front-matter date', async () => {
    const bucket = new Bucket('gitlab');
    const { api, adapter } = make({ [PROJECT]: { 'a.md': '---\ndate: 2020-01-01\n---\n# A\nbody' } });
    api.commits.set(api.headSha(PROJECT), '2026-03-04T05:06:07+02:00');
    expect(await bucket.run(adapter(), PROJECT, 1)).toEqual({ status: 'complete', partial: false });
    expect(metadataOf(bucket, 'a.md').modified_at.value.numberValue).toBe(epoch('2026-03-04T03:06:07Z'));
  });

  it('2 files with the same last commit make 1 commit call; another commit makes another', async () => {
    const bucket = new Bucket('gitlab');
    const { api, adapter } = make({ [PROJECT]: FILES });
    api.lastCommits.set('c.md', 'other-commit');
    await bucket.run(adapter(), PROJECT, 1);
    expect(api.commitReads.sort()).toEqual([api.headSha(PROJECT), 'other-commit'].sort());
  });

  it('a failed commit read leaves the document unread: no date is made up', async () => {
    const bucket = new Bucket('gitlab');
    const { api, adapter } = make({ [PROJECT]: { 'a.md': '# A\nbody' } });
    api.commits.set(api.headSha(PROJECT), 500);
    expect(await bucket.run(adapter(), PROJECT, 1)).toEqual({ status: 'failed', error: 'DocumentReadFailed' });
    expect(bucket.corpusKeys()).toEqual([]);
    expect(bucket.state(PROJECT).failures['a.md']).toMatchObject({ v: blob('# A\nbody'), count: 1 });
  });

  it('a commit date that is not a date leaves the document unread', async () => {
    const { api, adapter } = make({ [PROJECT]: { 'a.md': '# A\nbody' } });
    api.commits.set(api.headSha(PROJECT), 'last Tuesday');
    const target: GitlabCursor = { branch: 'main', sha: 'f'.repeat(40) };
    expect(await adapter().read({ key: 'a.md', path: 'a.md', v: 'b1' }, target)).toMatchObject({
      kind: 'unread',
      v: 'b1',
    });
  });

  it('the metadata budget still holds with 10 long identifiers and the extra number key', () => {
    const identifiers = Array.from({ length: 10 }, (_, i) => ({
      kind: 'service-repo',
      value: `a-quite-long-service-repository-name-${i}`.repeat(2),
    }));
    const text = buildMetadata(
      {
        path: 'a.md',
        repo: PROJECT,
        commitSha: 'c'.repeat(40),
        content: '# A',
        url: `${BASE}/${PROJECT}/-/blob/main/a.md`,
        title: 'A',
        identifiers,
      },
      1_767_323_045,
    );
    expect(inspectMetadata(text).ok).toBe(true);
    expect(JSON.parse(text).metadataAttributes.modified_at.value.numberValue).toBe(1_767_323_045);
  });
});

describe('the real scope run with the GitLab adapter (fakes only)', () => {
  it('3 projects, 2 runs: run 1 writes, run 2 writes 0 objects and costs 2 calls each', async () => {
    const projects = {
      'g/one': { 'README.md': '# One\nx', 'docs/a.md': '# A\nx' },
      'g/two': { 'README.md': '# Two\nx' },
      'g/three': { 'x/y/z.md': '# Z\nx' },
    };
    const bucket = new Bucket('gitlab');
    const { api, adapter } = make(projects);
    for (const p of Object.keys(projects))
      expect(await bucket.run(adapter(p), p, 1)).toEqual({ status: 'complete', partial: false });
    expect(bucket.corpusKeys()).toEqual([
      'gitlab/g/one/README.md',
      'gitlab/g/one/README.md.metadata.json',
      'gitlab/g/one/docs/a.md',
      'gitlab/g/one/docs/a.md.metadata.json',
      'gitlab/g/three/x/y/z.md',
      'gitlab/g/three/x/y/z.md.metadata.json',
      'gitlab/g/two/README.md',
      'gitlab/g/two/README.md.metadata.json',
    ]);
    const puts = bucket.s3.puts.length;
    const calls = api.urls.length;
    for (const p of Object.keys(projects))
      expect(await bucket.run(adapter(p), p, 2)).toEqual({ status: 'complete', partial: false });
    expect(bucket.s3.puts.length).toBe(puts);
    expect(api.urls.length - calls).toBe(6);
    expect(api.kinds().slice(calls)).toEqual(['project', 'branches', 'project', 'branches', 'project', 'branches']);
  });

  it('the same path in 2 projects never collides', async () => {
    const bucket = new Bucket('gitlab');
    const { adapter } = make({ 'g/a': { 'README.md': '# From a\nx' }, 'g/b': { 'README.md': '# From b\nx' } });
    await bucket.run(adapter('g/a'), 'g/a', 1);
    await bucket.run(adapter('g/b'), 'g/b', 1);
    expect(bucket.text('gitlab/g/a/README.md')).toContain('From a');
    expect(bucket.text('gitlab/g/b/README.md')).toContain('From b');
    expect(Object.keys(bucket.state('g/a').docs)).toEqual(['README.md']);
  });

  it('a 2 MB body is read and written, with no cap', async () => {
    const bucket = new Bucket('gitlab');
    const big = `# Big\n${'y'.repeat(2 * 1024 * 1024)}`;
    const { adapter } = make({ [PROJECT]: { 'big.md': big } });
    expect(await bucket.run(adapter(), PROJECT, 1)).toEqual({ status: 'complete', partial: false });
    expect(bucket.text(`gitlab/${PROJECT}/big.md`)!.length).toBeGreaterThan(2 * 1024 * 1024);
    expect(bucket.state(PROJECT).heldBack).toEqual({});
  });

  it('only .md files are written', async () => {
    const bucket = new Bucket('gitlab');
    const { api, adapter } = make({ [PROJECT]: { 'a.md': '# A\nx', 'logo.png': 'png', 'notes.txt': 't' } });
    await bucket.run(adapter(), PROJECT, 1);
    expect(bucket.corpusKeys()).toEqual([`gitlab/${PROJECT}/a.md`, `gitlab/${PROJECT}/a.md.metadata.json`]);
    expect(api.fileReads).toEqual(['a.md']);
  });

  it('a non-UTF-8 file is held back with its blob id, and not read again while the blob is the same', async () => {
    const bucket = new Bucket('gitlab');
    const { api, adapter } = make({
      [PROJECT]: { 'l.md': { blobId: 'blob-l', raw: new Uint8Array([0x61, 0xff]) }, 'ok.md': '# Ok\nx' },
    });
    expect(await bucket.run(adapter(), PROJECT, 1)).toEqual({ status: 'complete', partial: true });
    expect(bucket.state(PROJECT).heldBack['l.md']).toMatchObject({ v: 'blob-l', reason: 'not-utf8' });
    const reads = api.fileReads.length;
    await bucket.run(adapter(), PROJECT, 2);
    expect(api.fileReads.length).toBe(reads);
  });

  it('a tree walk reads a held-back file that reverted to its stored blob, so deprecated clears', async () => {
    const bucket = new Bucket('gitlab');
    const { api, adapter } = make({ [PROJECT]: { 'bad.md': '# old text' } });
    api.options.compare = 404; // every changed head walks the tree, as with compare=false
    const flag = (): boolean =>
      JSON.parse(bucket.text(`gitlab/${PROJECT}/bad.md.metadata.json`)!).metadataAttributes.deprecated.value
        .booleanValue;
    await bucket.run(adapter(), PROJECT, 1);
    expect(flag()).toBe(false);
    api.projects[PROJECT]!['bad.md'] = { blobId: 'blob-bad', raw: new Uint8Array([0xff]) };
    expect(await bucket.run(adapter(), PROJECT, 2)).toEqual({ status: 'complete', partial: true });
    expect(flag()).toBe(true);
    api.projects[PROJECT]!['bad.md'] = '# old text';
    expect(await bucket.run(adapter(), PROJECT, 3)).toEqual({ status: 'complete', partial: false });
    expect(flag()).toBe(false);
    expect(bucket.state(PROJECT).heldBack).toEqual({});
  });

  it('a not-UTF-8 hold whose listed blob is unchanged is not read again on a tree walk', async () => {
    const bucket = new Bucket('gitlab');
    const { api, adapter } = make({
      [PROJECT]: { 'l.md': { blobId: 'blob-l', raw: new Uint8Array([0x61, 0xff]) }, 'ok.md': '# Ok\nx' },
    });
    api.options.compare = 404;
    await bucket.run(adapter(), PROJECT, 1);
    api.projects[PROJECT]!['ok.md'] = '# Ok\nchanged'; // a new head, so run 2 walks the tree
    const reads = api.fileReads.length;
    expect(await bucket.run(adapter(), PROJECT, 2)).toEqual({ status: 'complete', partial: true });
    expect(api.fileReads.slice(reads)).toEqual(['ok.md']);
  });

  describe('failing reads over runs (identity, hold back, release)', () => {
    /** Run 1 writes a.md and b.md; then b.md changes in a new commit whose read fails for good. */
    const failingCompare = async () => {
      const bucket = new Bucket('gitlab');
      const made = make({ [PROJECT]: { 'a.md': '# A\nx', 'b.md': '# B\nx' } });
      await bucket.run(made.adapter(), PROJECT, 1);
      made.api.projects[PROJECT]!['b.md'] = '# B\nchanged';
      made.api.options.compare = { diffs: [diff('b.md')] };
      made.api.failures.set('b.md', null);
      return { ...made, bucket, head2: made.api.headSha(PROJECT) };
    };

    // From run 3 the failure record makes the listing a tree walk, so the later reads carry the blob id.
    it('a compare-named file fails under commit:<head sha>, then on tree walks under its blob id; held back in run 4; a new commit releases it', async () => {
      const { api, adapter, bucket, head2 } = await failingCompare();
      expect(await bucket.run(adapter(), PROJECT, 2)).toEqual({ status: 'failed', error: 'DocumentReadFailed' });
      expect(bucket.state(PROJECT).failures['b.md']).toEqual({ v: `commit:${head2}`, count: 1, run: owner(2) });
      expect(await bucket.run(adapter(), PROJECT, 3)).toEqual({ status: 'failed', error: 'DocumentReadFailed' });
      expect(bucket.state(PROJECT).failures['b.md']).toEqual({ v: blob('# B\nchanged'), count: 2, run: owner(3) });
      expect(await bucket.run(adapter(), PROJECT, 4)).toEqual({ status: 'complete', partial: true });
      const held = bucket.state(PROJECT);
      expect(held.heldBack['b.md']).toMatchObject({ v: blob('# B\nchanged'), reason: 'unread-3-runs', run: owner(4) });
      expect(held.cursor).toEqual({ branch: 'main', sha: head2 });
      expect(bucket.errors.filter((l) => l.startsWith('ASK_HIBA_INGEST_HELD_BACK'))).toHaveLength(1);

      // A new commit fixes the file. The compare names it although a held-back record exists.
      api.failures.delete('b.md');
      api.projects[PROJECT]!['b.md'] = '# B\nfixed';
      api.options.compare = { diffs: [diff('b.md')] };
      const reads = api.fileReads.length;
      expect(await bucket.run(adapter(), PROJECT, 5)).toEqual({ status: 'complete', partial: false });
      expect(api.fileReads.slice(reads)).toEqual(['b.md']);
      const fixed = bucket.state(PROJECT);
      expect(fixed.heldBack).toEqual({});
      expect(fixed.docs['b.md']!.v).toBe(blob('# B\nfixed'));
      expect(bucket.text(`gitlab/${PROJECT}/b.md`)).toContain('fixed');
    });

    it('an unread newer version keeps the old one live in runs 2 and 3; held back in run 4, the old one is deprecated; a readable version clears it', async () => {
      const { api, adapter, bucket } = await failingCompare();
      const flag = (): boolean =>
        JSON.parse(bucket.text(`gitlab/${PROJECT}/b.md.metadata.json`)!).metadataAttributes.deprecated.value
          .booleanValue;
      for (const run of [2, 3]) {
        await bucket.run(adapter(), PROJECT, run);
        expect(flag()).toBe(false); // unread: kept
      }
      const puts = bucket.s3.puts.length;
      expect(await bucket.run(adapter(), PROJECT, 4)).toEqual({ status: 'complete', partial: true });
      expect(bucket.text(`gitlab/${PROJECT}/b.md`)).toContain('# B\nx'); // the object stays
      expect(flag()).toBe(true); // but retrieval filters it out
      expect(bucket.corpusPuts(puts)).toEqual([`gitlab/${PROJECT}/b.md.metadata.json`]);
      expect(bucket.errors.filter((l) => l.startsWith('ASK_HIBA_INGEST_HELD_BACK'))).toHaveLength(1);
      expect(
        JSON.parse(bucket.text(`gitlab/${PROJECT}/a.md.metadata.json`)!).metadataAttributes.deprecated.value
          .booleanValue,
      ).toBe(false);

      api.failures.delete('b.md');
      api.projects[PROJECT]!['b.md'] = '# B\nfixed';
      api.options.compare = { diffs: [diff('b.md')] };
      expect(await bucket.run(adapter(), PROJECT, 5)).toEqual({ status: 'complete', partial: false });
      expect(flag()).toBe(false);
    });

    it('a compare ref is read although a held-back record exists, also when the record is not due (same import)', async () => {
      const { api, adapter, bucket } = await failingCompare();
      for (const run of [2, 3, 4]) await bucket.run(adapter(), PROJECT, run);
      expect(bucket.state(PROJECT).heldBack['b.md']).toMatchObject({ run: owner(4) });
      api.failures.delete('b.md');
      api.projects[PROJECT]!['b.md'] = '# B\nfixed';
      api.options.compare = { diffs: [diff('b.md')] };
      const reads = api.fileReads.length;
      expect(await bucket.run(adapter(), PROJECT, 4)).toEqual({ status: 'complete', partial: false });
      expect(api.fileReads.slice(reads)).toEqual(['b.md']);
      expect(bucket.state(PROJECT).heldBack).toEqual({});
    });

    it('a delta that does not name the held-back document keeps its record, and a failed retry changes only its run', async () => {
      const { api, adapter, bucket } = await failingCompare();
      for (const run of [2, 3, 4]) await bucket.run(adapter(), PROJECT, run);
      api.projects[PROJECT]!['c.md'] = '# C\nnew';
      api.options.compare = { diffs: [diff('c.md')] };
      const errors = bucket.errors.length;
      expect(await bucket.run(adapter(), PROJECT, 5)).toEqual({ status: 'complete', partial: true });
      const kept = bucket.state(PROJECT);
      expect(kept.heldBack['b.md']).toMatchObject({ v: blob('# B\nchanged'), reason: 'unread-3-runs', run: owner(5) });
      expect(kept.docs['c.md']).toBeDefined();
      expect(bucket.errors.length).toBe(errors); // a failed retry writes no alarm line
    });

    it('a tree walk after the file is deleted drops its held-back and failure records', async () => {
      const { api, adapter, bucket } = await failingCompare();
      for (const run of [2, 3, 4]) await bucket.run(adapter(), PROJECT, run);
      delete api.projects[PROJECT]!['b.md'];
      api.options.compare = 404; // the compare fails: a tree walk, which does not report b.md
      expect(await bucket.run(adapter(), PROJECT, 5)).toEqual({ status: 'complete', partial: false });
      const after = bucket.state(PROJECT);
      expect(after.heldBack).toEqual({});
      expect(after.failures).toEqual({});
      expect(Object.keys(after.docs)).toEqual(['a.md']);
      expect(bucket.corpusKeys()).toEqual([`gitlab/${PROJECT}/a.md`, `gitlab/${PROJECT}/a.md.metadata.json`]);
    });

    it('a failure record forces a tree walk (no compare); a key the tree does not list drops it', async () => {
      const bucket = new Bucket('gitlab');
      const { api, adapter } = make({ [PROJECT]: { 'a.md': '# A\nx', 'c.md': '# C\nx' } });
      await bucket.run(adapter(), PROJECT, 1);
      api.projects[PROJECT]!['c.md'] = '# C\nchanged';
      api.options.compare = { diffs: [diff('c.md')] };
      bucket.seed({ ...bucket.state(PROJECT), failures: { 'b.md': { v: 'commit:x', count: 1, run: owner(1) } } });
      const calls = api.urls.length;
      expect(await bucket.run(adapter(), PROJECT, 2)).toEqual({ status: 'complete', partial: false });
      expect(api.kinds().slice(calls)).not.toContain('compare');
      const after = bucket.state(PROJECT);
      expect(after.failures).toEqual({});
      expect(after.cursor).toEqual({ branch: 'main', sha: api.headSha(PROJECT) });
    });

    it('a file that fails once and then reverts to its stored blob does not block later imports', async () => {
      const bucket = new Bucket('gitlab');
      const { api, adapter } = make({ [PROJECT]: { 'a.md': '# A\nx', 'c.md': '# C\nx' } });
      const commit = (n: number) => {
        api.options.sha = String(n).repeat(40);
      };
      commit(1);
      await bucket.run(adapter(), PROJECT, 1); // blob A stored
      commit(2);
      api.projects[PROJECT]!['a.md'] = '# A\nchanged'; // blob B
      api.options.compare = { diffs: [diff('a.md')] };
      api.failures.set('a.md', null);
      expect(await bucket.run(adapter(), PROJECT, 2)).toEqual({ status: 'failed', error: 'DocumentReadFailed' });
      expect(bucket.state(PROJECT).failures['a.md']).toMatchObject({ count: 1 });
      commit(3);
      api.projects[PROJECT]!['a.md'] = '# A\nx'; // reverted to blob A: the compare from the cursor names nothing
      api.options.compare = { diffs: [] };
      api.failures.delete('a.md');
      expect(await bucket.run(adapter(), PROJECT, 3)).toEqual({ status: 'complete', partial: false });
      expect(bucket.state(PROJECT).failures).toEqual({});
      commit(4);
      api.projects[PROJECT]!['c.md'] = '# C\nchanged'; // an unrelated change later
      api.options.compare = { diffs: [diff('c.md')] };
      for (const run of [4, 5, 6]) {
        expect(await bucket.run(adapter(), PROJECT, run)).toEqual({ status: 'complete', partial: false });
      }
      expect(bucket.text(`gitlab/${PROJECT}/a.md`)).toContain('# A\nx');
    });

    it('a tree-listed file whose read fails 3 runs in a row is held back with its blob id as v', async () => {
      const bucket = new Bucket('gitlab');
      const { api, adapter } = make({ [PROJECT]: { 'a.md': '# A\nx' } });
      api.failures.set('a.md', null);
      await bucket.run(adapter(), PROJECT, 1);
      expect(bucket.state(PROJECT).failures['a.md']).toEqual({ v: blob('# A\nx'), count: 1, run: owner(1) });
      await bucket.run(adapter(), PROJECT, 2);
      expect(await bucket.run(adapter(), PROJECT, 3)).toEqual({ status: 'complete', partial: true });
      expect(bucket.state(PROJECT).heldBack['a.md']).toMatchObject({ v: blob('# A\nx'), reason: 'unread-3-runs' });
    });
  });

  describe('a held-back retry that the compare also names', () => {
    const heldRecord = { v: 'commit:old', reason: 'unread-3-runs', at: '2026-12-03T01:00:00Z', run: owner(1) } as const;
    const withHeldBack = async () => {
      const bucket = new Bucket('gitlab');
      const made = make({ [PROJECT]: { 'a.md': '# A\nx', 'c.md': '# C\nx' } });
      await bucket.run(made.adapter(), PROJECT, 1);
      const state = bucket.state(PROJECT);
      bucket.seed({ ...state, heldBack: { 'c.md': heldRecord } });
      return { ...made, bucket };
    };

    it('(a) a key the compare names while it is due for retry is read once', async () => {
      const { api, adapter, bucket } = await withHeldBack();
      api.projects[PROJECT]!['c.md'] = '# C\nchanged';
      api.options.compare = { diffs: [diff('c.md')] };
      const reads = api.fileReads.length;
      expect(await bucket.run(adapter(), PROJECT, 2)).toEqual({ status: 'complete', partial: false });
      expect(api.fileReads.slice(reads)).toEqual(['c.md']);
      expect(bucket.state(PROJECT).heldBack).toEqual({});
    });

    it('(a) a retry the compare does not name is read once, from the head and the path', async () => {
      const { api, adapter, bucket } = await withHeldBack();
      api.projects[PROJECT]!['a.md'] = '# A\nchanged';
      api.options.compare = { diffs: [diff('a.md')] };
      const reads = api.fileReads.length;
      await bucket.run(adapter(), PROJECT, 2);
      expect(api.fileReads.slice(reads).sort()).toEqual(['a.md', 'c.md']);
      expect(bucket.state(PROJECT).heldBack).toEqual({});
    });

    it('(b) a compare deleted_file for a key due for retry removes it, with no read', async () => {
      const { api, adapter, bucket } = await withHeldBack();
      delete api.projects[PROJECT]!['c.md'];
      api.options.compare = { diffs: [diff('c.md', { deleted: true })] };
      const reads = api.fileReads.length;
      expect(await bucket.run(adapter(), PROJECT, 2)).toEqual({ status: 'complete', partial: false });
      expect(api.fileReads.slice(reads)).toEqual([]);
      const after = bucket.state(PROJECT);
      expect(after.heldBack).toEqual({});
      expect(Object.keys(after.docs)).toEqual(['a.md']);
      expect(bucket.corpusKeys()).toEqual([`gitlab/${PROJECT}/a.md`, `gitlab/${PROJECT}/a.md.metadata.json`]);
    });
  });

  it('a paused tree walk resumes through the scope run and writes the same documents', async () => {
    const bucket = new Bucket('gitlab');
    const { adapter } = make({ [PROJECT]: FILES }, { pageSize: 1 });
    let stop = true;
    const shouldStop = (): boolean => {
      const was = stop;
      stop = !stop;
      return was;
    }; // true, false, true, false ...
    const first = await bucket.run(adapter(), PROJECT, 1, { shouldStop });
    expect(first).toEqual({ status: 'more' });
    expect(bucket.state(PROJECT).listing).toMatchObject({ stage: 'listing', phase: 'tree', next: '2' });
    let result = first;
    for (let n = 0; result.status === 'more' && n < 10; n++)
      result = await bucket.run(adapter(), PROJECT, 1, { shouldStop });
    expect(result).toEqual({ status: 'complete', partial: false });
    expect(Object.keys(bucket.state(PROJECT).docs)).toEqual(['a.md', 'b.md', 'c.md']);
  });

  it('a paused compare resumes as a compare: the saved refs are read with no tree walk', async () => {
    const bucket = new Bucket('gitlab');
    const { api, adapter } = make({ [PROJECT]: FILES });
    await bucket.run(adapter(), PROJECT, 1);
    api.projects[PROJECT]!['a.md'] = '# A\nchanged';
    api.projects[PROJECT]!['b.md'] = '# B\nchanged';
    api.options.compare = { diffs: [diff('a.md'), diff('b.md')] };
    let checks = 0;
    const stopAfterOneRead = (): boolean => ++checks > 1; // the run checks the time before each read: a.md, then stop
    expect(await bucket.run(adapter(), PROJECT, 2, { shouldStop: stopAfterOneRead })).toEqual({ status: 'more' });
    expect(bucket.state(PROJECT).listing).toMatchObject({
      stage: 'fetching',
      kind: 'delta',
      pending: [{ key: 'b.md', path: 'b.md', v: null }],
    });
    const urls = api.urls.length;
    expect(await bucket.run(adapter(), PROJECT, 2)).toEqual({ status: 'complete', partial: false });
    expect(api.kinds().slice(urls)).toEqual(['project', 'files', 'commits']); // 1 project read (for the web address), then b.md
  });
});
