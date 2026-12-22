// SourceMock (infra/constructs/source-mock-construct.ts, infra/lambdas/source-mock): fake GitLab and
// Confluence APIs for a dev sync test. The paths below are the ones the ingestion clients build
// (ingestion/sources/gitlab-client.ts, ingestion/sources/confluence-client.ts).
import { afterEach, describe, it, expect, vi } from 'vitest';
import { handler, rateLimited } from './index.js';
import { synthIngestion } from '../../../tests/support/synth.js';

const call = async (rawPath: string, query: Record<string, string> = {}) => {
  const res = await handler({ rawPath, queryStringParameters: query, requestContext: { domainName: 'mock.example' } });
  return { status: res.statusCode, body: JSON.parse(res.body) as Record<string, unknown> & unknown[] };
};
const SHA = '0123456789abcdef0123456789abcdef01234567';
const PROJECT = '/gitlab/api/v4/projects/meridian%2Fhandbook';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('SourceMock GitLab', () => {
  it.each(['%', '%ZZ', '%E0%A4%A'])('returns 400 for malformed URL encoding (%s)', async (encoded) => {
    expect(await call(`/gitlab/${encoded}`)).toEqual({ status: 400, body: { message: '400 Bad Request' } });
  });

  it('delays GitLab only when the dev mock delay is enabled', async () => {
    vi.useFakeTimers();
    vi.stubEnv('MOCK_SLOW_GITLAB', 'true');
    let completed = false;
    const gitlab = call(PROJECT).then((response) => {
      completed = true;
      return response;
    });
    expect((await call('/confluence/wiki/api/v2/spaces', { keys: 'ENG' })).status).toBe(200);
    expect(completed).toBe(false);
    await vi.advanceTimersByTimeAsync(20_000);
    expect((await gitlab).status).toBe(200);
  });
  it('answers head, tree and file reads for meridian/handbook', async () => {
    expect((await call(PROJECT)).body).toMatchObject({ default_branch: 'main' });
    expect((await call(`${PROJECT}/repository/branches/main`)).body).toEqual({ commit: { id: SHA } });
    const tree = (await call(`${PROJECT}/repository/tree`, { recursive: 'true', ref: SHA })).body;
    expect((tree as unknown as { path: string }[]).map((f) => f.path)).toEqual(['README.md', 'docs/onboarding.md']);
    const file = await call(`${PROJECT}/repository/files/docs%2Fonboarding.md`, { ref: SHA });
    expect(Buffer.from(String(file.body.content), 'base64').toString()).toContain('# Onboarding');
  });

  it('returns 404 for another project and for compare, so the importer walks the tree', async () => {
    expect((await call('/gitlab/api/v4/projects/other%2Frepo')).status).toBe(404);
    expect((await call(`${PROJECT}/repository/compare`, { from: 'x', to: SHA })).status).toBe(404);
  });
});

describe('SourceMock Confluence', () => {
  it('answers the space, page listing, labels and page reads for ENG', async () => {
    expect((await call('/confluence/wiki/api/v2/spaces', { keys: 'ENG' })).body).toEqual({
      results: [{ id: '100', key: 'ENG' }],
    });
    const pages = (await call('/confluence/wiki/api/v2/spaces/100/pages', { status: 'current', limit: '250' })).body;
    expect((pages.results as { id: string }[]).map((p) => p.id)).toEqual(['1001', '1002']);
    expect((await call('/confluence/wiki/api/v2/spaces/100/content/labels')).body).toEqual({ results: [] });
    const page = (await call('/confluence/wiki/api/v2/pages/1001', { 'body-format': 'export_view' })).body;
    expect(page).toMatchObject({ body: { export_view: { value: expect.stringContaining('Engineering overview') } } });
  });
});

describe('SourceMock 429 windows', () => {
  it('answers 429 with Retry-After in a closed window and nothing in an open one', () => {
    expect(rateLimited(0, 0)).toBeUndefined();
    const closed = rateLimited(100_000, 900); // 100 s into the first 900 s window
    expect(closed?.statusCode).toBe(429);
    expect(closed?.headers['retry-after']).toBe('800');
    expect(rateLimited(900_000 + 1, 900)).toBeUndefined();
    expect(rateLimited(1_800_000, 900)?.statusCode).toBe(429);
  });

  it('sets the switches only from their context keys', () => {
    const fns = (context: Record<string, string>) =>
      JSON.stringify(Object.values(synthIngestion(context).findResources('AWS::Lambda::Function')));
    const base = { gitlabProjects: 'meridian/handbook', sourceMock: 'true' };
    expect(fns(base)).not.toContain('MOCK_RETRY_AFTER_SECONDS');
    const on = fns({ ...base, sourceMockLatencyMs: '500', sourceMockRetryAfterSeconds: '900' });
    expect(on).toContain('"MOCK_LATENCY_MS":"500"');
    expect(on).toContain('"MOCK_RETRY_AFTER_SECONDS":"900"');
  });
});

describe('SourceMock wiring', () => {
  const importerEnv = (context: Record<string, string>) => {
    const fns = Object.values(synthIngestion(context).findResources('AWS::Lambda::Function')) as {
      Properties: { Environment?: { Variables?: Record<string, unknown> } };
    }[];
    return fns.map((f) => f.Properties.Environment?.Variables ?? {}).filter((v) => 'REQUESTS_PER_MINUTE' in v); // the importers, not the cleanup Lambdas;
  };

  it('points both importers at the mock only with the flag', () => {
    const off = importerEnv({ gitlabProjects: 'meridian/handbook', confluenceSpaces: 'ENG' });
    expect(off.map((v) => v.GITLAB_BASE_URL ?? v.CONFLUENCE_BASE_URL)).toEqual([
      'https://gitlab.com',
      'https://example.atlassian.net',
    ]);
    const on = importerEnv({ gitlabProjects: 'meridian/handbook', confluenceSpaces: 'ENG', sourceMock: 'true' });
    expect(JSON.stringify(on)).toContain('/gitlab');
    expect(JSON.stringify(on)).toContain('/confluence');
    expect(JSON.stringify(on)).not.toContain('https://gitlab.com');
  });

  it('refuses the flag in a production build', () => {
    expect(() => synthIngestion({ gitlabProjects: 'meridian/handbook', sourceMock: 'true' }, true)).toThrow(/dev only/);
  });

  it('enables the GitLab delay only when requested for the dev mock', () => {
    const template = synthIngestion({
      gitlabProjects: 'meridian/handbook',
      confluenceSpaces: 'ENG',
      sourceMock: 'true',
      sourceMockSlowGitlab: 'true',
    });
    const fns = Object.values(template.findResources('AWS::Lambda::Function')) as {
      Properties: { Environment?: { Variables?: Record<string, unknown> } };
    }[];
    expect(fns.some((f) => f.Properties.Environment?.Variables?.MOCK_SLOW_GITLAB === 'true')).toBe(true);
  });
});
