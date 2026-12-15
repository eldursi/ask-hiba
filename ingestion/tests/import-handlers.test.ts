// The importer handlers, switched to the scope run. Both entry points (`gitlab-import.ts`,
// `confluence-import.ts`) run through their `run` function with the AWS clients replaced by the fake S3 and
// the fake control table, and the source over a fake `fetch`. Every environment holds exactly the variables
// the construct sets, so a body that read another variable would fail here.
// Covers: the allowlist, secrets, https, read scopes, a scope that cannot be listed, pacing, the log line,
// no document text in a log, and layering.
import { GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CorpusStore } from '../aws/corpus-store.js';
import { RetryPolicy } from '../core/retry.js';
import { TIME_MARGIN_MS } from '../core/scope-worker.js';
import { handler as confluenceHandler, run as runConfluence } from '../handlers/confluence-import.js';
import { handler as gitlabHandler, run as runGitLab } from '../handlers/gitlab-import.js';
import { workerRetry, type RunImportDeps } from '../handlers/run-import.js';
import { ConfluenceApi } from './support/confluence-api.js';
import { FakeDynamo } from './support/fake-dynamo.js';
import { FakeS3, md5Etag } from './support/fake-s3.js';
import { GitLabApi } from './support/gitlab-api.js';
import { SleepRecorder } from './support/fake-http.js';

const OWNER = 'import#2026-12-03T03:00:00Z-aaaa';
const SENTINEL = 'SENTINEL-7f3a-document-text';
const GITLAB_TOKEN = 'glpat-SECRET-tok';
const CONFLUENCE_EMAIL = 'robot-SECRET@example.test';
const CONFLUENCE_TOKEN = 'atl-SECRET-token-9876543210';
const context = (remaining = 900_000, awsRequestId = 'invocation-1') => ({ awsRequestId, getRemainingTimeInMillis: () => remaining });

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'import-handlers-'));
  writeFileSync(join(dir, 'allowed-projects.json'), JSON.stringify(['team/a', 'team/b', 'team/c']));
  writeFileSync(join(dir, 'allowed-spaces.json'), JSON.stringify(['ENG', 'OPS']));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const GITLAB_ENV = {
  S3_BUCKET: 'corpus', SOURCE_NAME: 'gitlab', SYSTEM_STATE_TABLE_NAME: 'control', REQUESTS_PER_MINUTE: '200', CONCURRENCY: '4',
  GITLAB_TOKEN_SECRET_ARN: 'arn:secret:gitlab', GITLAB_BASE_URL: 'https://gitlab.example.com',
};
const CONFLUENCE_ENV = {
  S3_BUCKET: 'corpus', SOURCE_NAME: 'confluence', SYSTEM_STATE_TABLE_NAME: 'control', REQUESTS_PER_MINUTE: '300', CONCURRENCY: '4',
  CONFLUENCE_SECRET_ARN: 'arn:secret:confluence', CONFLUENCE_BASE_URL: 'https://acme.atlassian.net',
};

/** The secret store: the secret that `secretId` names, and a record of every id read. */
function secrets(values: Record<string, string>) {
  const read: string[] = [];
  return {
    read,
    send: async (command: unknown) => {
      expect(command).toBeInstanceOf(GetSecretValueCommand);
      const id = (command as GetSecretValueCommand).input.SecretId!;
      read.push(id);
      return { SecretString: values[id] };
    },
  };
}

interface World {
  s3: FakeS3; dynamo: FakeDynamo; sleeps: SleepRecorder; secrets: ReturnType<typeof secrets>;
  deps: (fetch: typeof globalThis.fetch) => RunImportDeps;
  lock: (owner: string, patch?: Record<string, unknown>) => void;
}
function world(secretValues: Record<string, string>, source: 'gitlab' | 'confluence' = 'gitlab', s3 = new FakeS3()): World {
  const dynamo = new FakeDynamo();
  const sleeps = new SleepRecorder();
  const store = secrets(secretValues);
  const w: World = {
    s3, dynamo, sleeps, secrets: store,
    deps: (fetch) => ({
      createClients: () => ({ s3, dynamo: { send: dynamo.send }, secrets: store as never }),
      fetch, retryOptions: { sleep: sleeps.sleep, jitter: () => 0 },
    }),
    lock: (owner, patch = {}) => { dynamo.items[`lock#${source}`] = { pk: `lock#${source}`, lockOwner: owner, lockExpiresAt: '2999-01-01T00:00:00Z', ...patch }; },
  };
  w.lock(OWNER);
  return w;
}
const gitlabWorld = (): World => world({ 'arn:secret:gitlab': GITLAB_TOKEN });
const confluenceWorld = (): World => world({ 'arn:secret:confluence': JSON.stringify({ email: CONFLUENCE_EMAIL, token: CONFLUENCE_TOKEN }) }, 'confluence');
const event = (source: string, projectOrSpace: string, owner = OWNER) => ({ source, projectOrSpace, owner });
const env = (base: Record<string, string>, extra: Record<string, string> = {}) => ({ ...base, LAMBDA_TASK_ROOT: dir, ...extra });
const md = (title: string, text = 'text') => `# ${title}\n\n${text}\n`;
const corpusKeys = (s3: FakeS3): string[] => [...s3.objects.keys()].filter((k) => !k.startsWith('ingestion-state/')).sort();

describe('the Lambda handlers pass process.env to the shared body', () => {
  it.each([['gitlab', gitlabHandler], ['confluence', confluenceHandler]] as const)('%s: the real environment is read at the call', async (_name, handler) => {
    vi.stubEnv('SOURCE_NAME', '');
    await expect(handler(event('gitlab', 'team/a'), context())).rejects.toThrow('missing required env var: SOURCE_NAME');
    vi.unstubAllEnvs();
  });
});

describe('the allowlist is read at the start and decides the scope', () => {
  const api = () => new GitLabApi({ 'team/a': { 'a.md': md('A') } });

  it.each([
    ['missing', undefined, /allowed-projects\.json is missing/],
    ['empty', '[]', /is empty/],
    ['malformed', '{"not":"a list"}', /must be a JSON array/],
    ['not JSON', 'team/a', /is not valid JSON/],
    ['a blank entry', '["team/a", " "]', /non-empty strings/],
    ['an overlapping pair', '["team/a", "team/a/sub"]', /\/-prefix/],
  ])('a %s list fails the call before it reads the secret or any S3 object', async (_name, text, message) => {
    rmSync(join(dir, 'allowed-projects.json'));
    if (text !== undefined) writeFileSync(join(dir, 'allowed-projects.json'), text);
    const w = gitlabWorld();
    await expect(runGitLab(event('gitlab', 'team/a'), context(), env(GITLAB_ENV), w.deps(api().fetch))).rejects.toThrow(message);
    expect(w.secrets.read).toEqual([]);
    expect(w.s3.gets).toEqual([]);
    expect(w.dynamo.reads).toEqual([]);
  });

  it('a list of 960 paths (about 47 KB) reaches the code: its last path is imported', async () => {
    const paths = Array.from({ length: 960 }, (_, i) => `group-${String(i).padStart(3, '0')}/project-name-${i}`);
    writeFileSync(join(dir, 'allowed-projects.json'), JSON.stringify(paths));
    const last = paths[959]!;
    const w = gitlabWorld();
    const out = await runGitLab(event('gitlab', last), context(), env(GITLAB_ENV), w.deps(new GitLabApi({ [last]: { 'a.md': md('A') } }).fetch));
    expect(out).toEqual({ status: 'complete', partial: false });
  });

  it('a scope outside the allowlist is ImportRequestInvalid and nothing is read or written', async () => {
    const w = gitlabWorld();
    await expect(runGitLab(event('gitlab', 'team/other'), context(), env(GITLAB_ENV), w.deps(api().fetch)))
      .rejects.toMatchObject({ name: 'ImportRequestInvalid' });
    expect(w.s3.gets).toEqual([]);
    expect(w.s3.puts).toEqual([]);
    expect(w.dynamo.reads).toEqual([]);
  });

  it('the Confluence list is allowed-spaces.json', async () => {
    const w = confluenceWorld();
    const api = new ConfluenceApi({ ENG: { id: '1', pages: { '100': { title: 'P', version: 1 } } } });
    expect(await runConfluence(event('confluence', 'ENG'), context(), env(CONFLUENCE_ENV), w.deps(api.fetch))).toEqual({ status: 'complete', partial: false });
    await expect(runConfluence(event('confluence', 'OTHER'), context(), env(CONFLUENCE_ENV), w.deps(api.fetch)))
      .rejects.toMatchObject({ name: 'ImportRequestInvalid' });
  });
});

describe('the environment reaches the handler as an argument', () => {
  it.each(['S3_BUCKET', 'SOURCE_NAME', 'SYSTEM_STATE_TABLE_NAME', 'REQUESTS_PER_MINUTE', 'GITLAB_TOKEN_SECRET_ARN'])(
    'a missing %s fails the call with its name, before the secret is read', async (name) => {
      const w = gitlabWorld();
      const without = { ...env(GITLAB_ENV) } as Record<string, string | undefined>;
      delete without[name];
      await expect(runGitLab(event('gitlab', 'team/a'), context(), without, w.deps(new GitLabApi({ 'team/a': {} }).fetch))).rejects.toThrow(`missing required env var: ${name}`);
      expect(w.secrets.read).toEqual([]);
    });

  it('with no injected clients the handler builds the real SDK clients (no request is sent here)', async () => {
    await expect(runGitLab(event('gitlab', 'team/other'), context(), env(GITLAB_ENV, { AWS_REGION: 'eu-west-1' }), { fetch: new GitLabApi({}).fetch }))
      .rejects.toThrow();
  });
});

describe('credentials, https and read scopes', () => {
  it('the GitLab secret is read once per call (a raw token or {"token"}) and sent as PRIVATE-TOKEN', async () => {
    for (const secret of [GITLAB_TOKEN, JSON.stringify({ token: GITLAB_TOKEN })]) {
      const w = world({ 'arn:secret:gitlab': secret });
      const api = new GitLabApi({ 'team/a': { 'a.md': md('A') } });
      await runGitLab(event('gitlab', 'team/a'), context(), env(GITLAB_ENV), w.deps(api.fetch));
      expect(w.secrets.read).toEqual(['arn:secret:gitlab']);
      expect(api.fake.inits.length).toBeGreaterThan(0);
      for (const init of api.fake.inits) expect((init.headers as Record<string, string>)['PRIVATE-TOKEN']).toBe(GITLAB_TOKEN);
    }
  });

  it('the Confluence secret needs email and token and is sent as Basic auth', async () => {
    const w = confluenceWorld();
    const api = new ConfluenceApi({ ENG: { id: '1', pages: { '100': { title: 'P', version: 1 } } } });
    await runConfluence(event('confluence', 'ENG'), context(), env(CONFLUENCE_ENV), w.deps(api.fetch));
    const expected = `Basic ${Buffer.from(`${CONFLUENCE_EMAIL}:${CONFLUENCE_TOKEN}`).toString('base64')}`;
    expect(api.fake.inits.length).toBeGreaterThan(0);
    for (const init of api.fake.inits) expect((init.headers as Record<string, string>).Authorization).toBe(expected);
    const incomplete = world({ 'arn:secret:confluence': '{"email":"e"}' }, 'confluence');
    await expect(runConfluence(event('confluence', 'ENG'), context(), env(CONFLUENCE_ENV), incomplete.deps(api.fetch))).rejects.toThrow(/email.*token/);
  });

  it.each([
    ['http://gitlab.example.com', /plain https URL/],
    ['https://user:hunter2@gitlab.example.com', /plain https URL/],
    ['https://gitlab.example.com/?x=1', /plain https URL/],
  ])('GITLAB_BASE_URL %s is refused, and the error does not repeat a password', async (baseUrl, message) => {
    const w = gitlabWorld();
    const failure = await runGitLab(event('gitlab', 'team/a'), context(), env(GITLAB_ENV, { GITLAB_BASE_URL: baseUrl }), w.deps(new GitLabApi({}).fetch)).catch((e: Error) => e);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toMatch(message);
    expect((failure as Error).message).not.toContain('hunter2');
  });

  it.each(['http://acme.atlassian.net', 'https://robot:hunter2@acme.atlassian.net'])('CONFLUENCE_BASE_URL %s is refused', async (baseUrl) => {
    const w = confluenceWorld();
    const failure = await runConfluence(event('confluence', 'ENG'), context(), env(CONFLUENCE_ENV, { CONFLUENCE_BASE_URL: baseUrl }), w.deps(new ConfluenceApi({}).fetch)).catch((e: Error) => e);
    expect((failure as Error).message).toMatch(/plain https URL/);
    expect((failure as Error).message).not.toContain('hunter2');
  });

  it('the importer only reads the source: every request is a GET, no redirect is followed, nothing is sent in a body', async () => {
    const w = gitlabWorld();
    const api = new GitLabApi({ 'team/a': { 'a.md': md('A') } });
    await runGitLab(event('gitlab', 'team/a'), context(), env(GITLAB_ENV), w.deps(api.fetch));
    const wc = confluenceWorld();
    const capi = new ConfluenceApi({ ENG: { id: '1', pages: { '100': { title: 'P', version: 1 } } } });
    await runConfluence(event('confluence', 'ENG'), context(), env(CONFLUENCE_ENV), wc.deps(capi.fetch));
    for (const init of [...api.fake.inits, ...capi.fake.inits]) {
      expect(init.method ?? 'GET').toBe('GET');
      expect(init.body).toBeUndefined();
      expect(init.redirect).toBe('error');
    }
    expect(api.fake.inits.length + capi.fake.inits.length).toBeGreaterThan(2);
  });
});

describe('each worker paces itself at rate / concurrency', () => {
  it('workerRetry needs REQUESTS_PER_MINUTE and defaults the concurrency to 1', () => {
    const ctx = { getRemainingTimeInMillis: () => 600_000 };
    expect(() => workerRetry({}, ctx)).toThrow('missing required env var: REQUESTS_PER_MINUTE');
    expect(workerRetry({ REQUESTS_PER_MINUTE: '200' }, ctx).intervalSeconds).toBeCloseTo(60 / 200);
    expect(workerRetry({ REQUESTS_PER_MINUTE: '200', CONCURRENCY: '4' }, ctx).intervalSeconds).toBeCloseTo(60 / 50);
  });

  it('a call spaces its source requests by 60 / (rate / concurrency) seconds', async () => {
    const w = gitlabWorld();
    const api = new GitLabApi({ 'team/a': { 'a.md': md('A'), 'b.md': md('B') } });
    await runGitLab(event('gitlab', 'team/a'), context(), env(GITLAB_ENV), { ...w.deps(api.fetch), retryOptions: { sleep: w.sleeps.sleep, jitter: () => 0, clock: () => 0 } });
    expect(w.sleeps.waits[0]).toBeCloseTo(60 / (200 / 4));
  });

  it('a Retry-After longer than the time left before the margin is handed back as retry', async () => {
    const w = gitlabWorld();
    const limited = (async () => new Response('slow down', { status: 429, headers: { 'retry-after': '30' } })) as typeof fetch;
    const out = await runGitLab(event('gitlab', 'team/a'), context(TIME_MARGIN_MS + 10_000), env(GITLAB_ENV), w.deps(limited));
    expect(out).toEqual({ status: 'retry', retryAfterSeconds: 30 });
  });
});

describe('a scope that cannot be listed', () => {
  it('answers failed ListingUnavailable, records it, and logs 1 RAG_INGEST_PROJECT_STALE line; the next scope still runs', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const w = gitlabWorld();
    const api = new GitLabApi({ 'team/a': { 'a.md': md('A') }, 'team/b': { 'a.md': md('A') } }, { failing: { 'team/a': 503 } });
    expect(await runGitLab(event('gitlab', 'team/a'), context(), env(GITLAB_ENV), w.deps(api.fetch))).toEqual({ status: 'failed', error: 'ListingUnavailable' });
    expect(errors.mock.calls.filter(([line]) => String(line).startsWith('RAG_INGEST_PROJECT_STALE '))).toHaveLength(1);
    expect(await runGitLab(event('gitlab', 'team/b'), context(), env(GITLAB_ENV), w.deps(api.fetch))).toEqual({ status: 'complete', partial: false });
    expect(corpusKeys(w.s3).every((k) => k.startsWith('gitlab/team/b/'))).toBe(true);
  });
});

describe('RAG_INGEST_SCOPE_DONE', () => {
  it('1 line per call with the request counters (calls, http429, rateRemaining) and stateBytes', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const w = gitlabWorld();
    const api = new GitLabApi({ 'team/a': { 'a.md': md('A') } });
    // 1 request answers 429, then the policy retries it; every reply carries a RateLimit-Remaining header.
    let first = true;
    const fetchWith = (async (input: string | URL | Request, init?: RequestInit) => {
      if (first) { first = false; return new Response('slow', { status: 429, headers: { 'retry-after': '1' } }); }
      const reply = await api.fetch(input, init);
      return new Response(await reply.arrayBuffer(), { status: reply.status, headers: { ...Object.fromEntries(reply.headers), 'RateLimit-Remaining': '42' } });
    }) as typeof fetch;
    await runGitLab(event('gitlab', 'team/a'), context(), env(GITLAB_ENV), w.deps(fetchWith));
    const lines = info.mock.calls.map(([l]) => String(l)).filter((l) => l.startsWith('RAG_INGEST_SCOPE_DONE '));
    expect(lines).toHaveLength(1);
    const payload = JSON.parse(lines[0]!.slice('RAG_INGEST_SCOPE_DONE '.length)) as Record<string, unknown>;
    expect(payload).toMatchObject({ source: 'gitlab', projectOrSpace: 'team/a', status: 'complete', partial: false, http429: 1, rateRemaining: '42' });
    expect(payload.calls).toBe(api.urls.length + 1);
    expect(payload.stateBytes).toBeGreaterThan(0);
  });
});

describe('3 projects, 2 runs through the handler entry point', () => {
  const projects = {
    'team/a': { 'README.md': md('A'), 'docs/guide.md': md('Guide', 'one') },
    'team/b': { 'README.md': md('B'), 'docs/faq.md': md('FAQ', 'two') },
    'team/c': { 'README.md': md('C'), 'notes/n.md': md('N', 'three') },
  };

  it('run 1 writes every document and its metadata file; run 2 writes and deletes nothing', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const w = gitlabWorld();
    const api = new GitLabApi(projects);
    for (const scope of Object.keys(projects)) {
      expect(await runGitLab(event('gitlab', scope), context(), env(GITLAB_ENV), w.deps(api.fetch))).toEqual({ status: 'complete', partial: false });
    }
    expect(corpusKeys(w.s3)).toHaveLength(12); // 6 documents + 6 metadata files
    const [puts, deletes] = [w.s3.puts.length, w.s3.deletes.length];
    const states = Object.keys(projects).map((s) => w.s3.objects.get(`ingestion-state/gitlab/${encodeURIComponent(s)}.json`)!.etag);

    const run2 = 'import#2026-12-04T03:00:00Z-bbbb';
    w.lock(run2);
    for (const scope of Object.keys(projects)) {
      expect(await runGitLab(event('gitlab', scope, run2), context(), env(GITLAB_ENV), w.deps(api.fetch))).toEqual({ status: 'complete', partial: false });
    }
    expect(w.s3.puts.length).toBe(puts); // 0 writes: not even a state file
    expect(w.s3.deletes.length).toBe(deletes);
    expect(Object.keys(projects).map((s) => w.s3.objects.get(`ingestion-state/gitlab/${encodeURIComponent(s)}.json`)!.etag)).toEqual(states);
  });

  it('every S3 request, state and corpus, goes to S3_BUCKET; every control read goes to SYSTEM_STATE_TABLE_NAME', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const w = gitlabWorld();
    const buckets = new Set<unknown>();
    const send = w.s3.send;
    (w.s3 as { send: unknown }).send = (async (command: { input: { Bucket?: string } }) => {
      buckets.add(command.input.Bucket);
      return (send as (c: unknown) => Promise<unknown>)(command);
    });
    await runGitLab(event('gitlab', 'team/a'), context(), env(GITLAB_ENV), w.deps(new GitLabApi(projects).fetch));
    expect([...buckets]).toEqual(['corpus']);
    expect(w.dynamo.reads.length).toBeGreaterThan(0);
    expect(new Set(w.dynamo.reads.map((r) => r.TableName))).toEqual(new Set(['control']));
  });

  it('a changed file is the only write of run 2', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const w = gitlabWorld();
    const api = new GitLabApi(structuredClone(projects));
    for (const scope of Object.keys(projects)) await runGitLab(event('gitlab', scope), context(), env(GITLAB_ENV), w.deps(api.fetch));
    const before = w.s3.puts.length;
    api.projects['team/b']!['docs/faq.md'] = md('FAQ', 'changed');
    // The fake's compare answers 404, so the adapter falls back to a full listing: the blob id decides what is read.
    const run2 = 'import#2026-12-04T03:00:00Z-bbbb';
    w.lock(run2);
    for (const scope of Object.keys(projects)) await runGitLab(event('gitlab', scope, run2), context(), env(GITLAB_ENV), w.deps(api.fetch));
    const written = w.s3.puts.slice(before).map((p) => p.Key).filter((k) => !k.startsWith('ingestion-state/'));
    expect(written.sort()).toEqual(['gitlab/team/b/docs/faq.md', 'gitlab/team/b/docs/faq.md.metadata.json']);
  });

  it('a Confluence space runs twice the same way', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const w = confluenceWorld();
    const api = new ConfluenceApi({ ENG: { id: '1', pages: { '100': { title: 'One', version: 1 }, '101': { title: 'Two', version: 3, labels: ['deprecated'] } } } });
    expect(await runConfluence(event('confluence', 'ENG'), context(), env(CONFLUENCE_ENV), w.deps(api.fetch))).toEqual({ status: 'complete', partial: false });
    expect(corpusKeys(w.s3)).toEqual([
      'confluence/ENG/100.html', 'confluence/ENG/100.html.metadata.json', 'confluence/ENG/101.html', 'confluence/ENG/101.html.metadata.json',
    ]);
    const puts = w.s3.puts.length;
    const run2 = 'import#2026-12-04T03:00:00Z-bbbb';
    w.lock(run2);
    expect(await runConfluence(event('confluence', 'ENG', run2), context(), env(CONFLUENCE_ENV), w.deps(api.fetch))).toEqual({ status: 'complete', partial: false });
    expect(w.s3.puts.length).toBe(puts);
  });
});

describe('the lock decides before any write', () => {
  it('a draining lock stops the call before it writes, even though the source answers', async () => {
    const w = gitlabWorld();
    w.lock(OWNER, { draining: true, drainUntil: '2999-01-01T00:00:00Z' });
    const api = new GitLabApi({ 'team/a': { 'a.md': md('A') } });
    await expect(runGitLab(event('gitlab', 'team/a'), context(), env(GITLAB_ENV), w.deps(api.fetch))).rejects.toMatchObject({ name: 'LockLost' });
    expect(w.s3.puts).toEqual([]);
    expect(w.s3.gets).toEqual([]);
    expect(api.urls).toEqual([]);
  });
});

describe('no document text and no secret in any operational log or error', () => {
  /** Every console line, and every error the call raised (message, name, stack and the cause chain). */
  function capture() {
    const lines: string[] = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => { lines.push(args.map((a) => (a instanceof Error ? `${a.name}: ${a.message}\n${a.stack}` : String(a))).join(' ')); });
    }
    const errorText = (error: unknown): string => {
      const parts: string[] = [];
      for (let e: unknown = error; e instanceof Error; e = (e as { cause?: unknown }).cause) parts.push(`${e.name}: ${e.message}\n${e.stack}`);
      return parts.join('\n');
    };
    return { lines, errorText };
  }

  it('GitLab: a read document, a failing read, a held-back document and a thrown CorpusWriteRefused', async () => {
    const { lines, errorText } = capture();
    const w = gitlabWorld();
    // team/b already holds someone else's bytes at the key this call writes: the conditional write is refused.
    const foreign = new TextEncoder().encode(`someone else wrote ${SENTINEL}`);
    w.s3.objects.set('gitlab/team/b/a.md', { body: foreign, etag: md5Etag(foreign) });
    const api = new GitLabApi({
      'team/a': {
        'ok.md': md('Ok', SENTINEL),
        'bin.md': Uint8Array.from([...Buffer.from(`${SENTINEL} `), 0xff, 0xfe]),
        'fail.md': md('Fail', SENTINEL),
      },
      'team/b': { 'a.md': md('A', SENTINEL) },
    });
    // The source echoes the document text in the body of its error reply.
    const echoing = (async (input: string | URL | Request, init?: RequestInit) =>
      String(input).includes('fail.md') && String(input).includes('/repository/files/') ? new Response(SENTINEL, { status: 500 }) : api.fetch(input, init)) as typeof fetch;

    const errors: string[] = [];
    expect(await runGitLab(event('gitlab', 'team/a'), context(), env(GITLAB_ENV), w.deps(echoing))).toEqual({ status: 'failed', error: 'DocumentReadFailed' });
    const refused = await runGitLab(event('gitlab', 'team/b'), context(), env(GITLAB_ENV), w.deps(echoing)).catch((e: unknown) => e);
    expect((refused as Error).name).toBe('CorpusWriteRefused');
    errors.push(errorText(refused));

    const held = lines.filter((l) => l.startsWith('RAG_INGEST_HELD_BACK '));
    expect(held.length, 'the held-back document is logged by path and reason').toBe(1);
    expect(lines.some((l) => l.startsWith('RAG_INGEST_SCOPE_DONE '))).toBe(true);
    expect(corpusKeys(w.s3)).toContain('gitlab/team/a/ok.md'); // the document text did reach the corpus: that is the point of the sentinel
    const everything = [...lines, ...errors].join('\n');
    expect(everything).not.toContain(SENTINEL);
    expect(everything).not.toContain(GITLAB_TOKEN);
    expect(everything).not.toContain('SECRET');
  });

  it('Confluence: a read page, a failing read, and the credentials', async () => {
    const { lines } = capture();
    const w = confluenceWorld();
    const api = new ConfluenceApi({
      ENG: { id: '1', pages: { '100': { title: 'Ok', version: 1, html: `<p>${SENTINEL}</p>` }, '101': { title: 'Fail', version: 1, html: `<p>${SENTINEL}</p>` } } },
    });
    api.readFailures.set('101', 500);
    const echoing = (async (input: string | URL | Request, init?: RequestInit) =>
      String(input).includes('/pages/101') ? new Response(SENTINEL, { status: 500 }) : api.fetch(input, init)) as typeof fetch;
    expect(await runConfluence(event('confluence', 'ENG'), context(), env(CONFLUENCE_ENV), w.deps(echoing))).toEqual({ status: 'failed', error: 'DocumentReadFailed' });
    expect(lines.some((l) => l.startsWith('RAG_INGEST_SCOPE_DONE '))).toBe(true);
    const everything = lines.join('\n');
    for (const secret of [SENTINEL, CONFLUENCE_EMAIL, CONFLUENCE_TOKEN, 'SECRET']) expect(everything).not.toContain(secret);
  });

  it('the corpus adapter names a key in its error, never bytes', async () => {
    const s3 = new FakeS3();
    s3.failNextWrite = new Error('boom');
    const store = new CorpusStore(s3, 'corpus');
    const failure = await store.put('gitlab/g/p/a.md', new TextEncoder().encode(SENTINEL), { ifNoneMatch: true }).catch((e: Error) => e);
    expect((failure as Error).message).not.toContain(SENTINEL);
  });
});

describe('the retry policy is made per call', () => {
  it('each call gets its own policy and its own counters', () => {
    const ctx = { getRemainingTimeInMillis: () => 600_000 };
    expect(workerRetry({ REQUESTS_PER_MINUTE: '200' }, ctx)).not.toBe(workerRetry({ REQUESTS_PER_MINUTE: '200' }, ctx));
    expect(workerRetry({ REQUESTS_PER_MINUTE: '200' }, ctx)).toBeInstanceOf(RetryPolicy);
  });
});
