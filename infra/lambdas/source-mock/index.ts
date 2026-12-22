// Fake GitLab and Confluence APIs for a dev sync test (context `sourceMock=true`, dev only).
// Default data: GitLab project `meridian/handbook` and Confluence space `ENG`, read-only and fixed.
// It answers only the calls the importers make (ingestion/sources/gitlab-client.ts,
// ingestion/sources/confluence-client.ts). It ignores credentials.
//
// Switches (how to set them):
// - `MOCK_LATENCY_MS`: delays every answer. Set by context `sourceMockLatencyMs`.
// - `MOCK_RETRY_AFTER_SECONDS`: alternating n-second windows of 429 with `Retry-After`. Context `sourceMockRetryAfterSeconds`.
// - `MOCK_SLOW_GITLAB=true`: GitLab answers 20 s late. Context `sourceMockSlowGitlab`.
// - `MOCK_SCENARIO`: a JSON object (the `Scenario` type below) that changes the content between runs. It is an
//   environment variable, not an S3 object: it stays far under the 4 KB Lambda limit and needs no extra
//   permission. The dev test changes it with
//     aws lambda update-function-configuration --function-name <mock> \
//       --environment 'Variables={MOCK_SCENARIO={"gitlab":{"sha":"..."}}}'
//   (the call replaces all variables: repeat the other MOCK_* ones). Switches by key:
//   gitlab.files (change text / delete with null / add or rename target), gitlab.sha (new HEAD),
//   gitlab.compare (timeout, or diffs with renamed_file / deleted_file; absent = 404 so the importer walks the tree),
//   gitlab.nonUtf8, gitlab.unreadable (500 on every read; a changed file gets a new blob id, which clears it),
//   confluence.pages (version bump, title change, new body), confluence.deleted, confluence.deprecated
//   (label read over paginated `Link` answers), confluence.unreadable, confluence.labelRetryAfter.

import { createHash } from 'node:crypto';

interface HttpEvent {
  rawPath: string;
  queryStringParameters?: Record<string, string>;
  requestContext: { domainName: string };
}
interface HttpResult {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

const PROJECT = 'meridian/handbook';
const SHA = '0123456789abcdef0123456789abcdef01234567';
const GITLAB_FILES: Record<string, string> = {
  'README.md':
    '# Meridian handbook\n\nThis mock handbook explains how the Meridian team works.\n\nThe team ships every Tuesday.\n',
  'docs/onboarding.md': '# Onboarding\n\nNew starters get a laptop on day 1 and a buddy for the first 2 weeks.\n',
};
const NOT_UTF8 = Buffer.from([0xff, 0xfe, 0xfd]); // an invalid UTF-8 sequence
const SPACE = { key: 'ENG', id: '100' };
const PAGES = [
  {
    id: '1001',
    title: 'Engineering overview',
    html: '<h1>Engineering overview</h1><p>The engineering group has 4 teams.</p>',
  },
  { id: '1002', title: 'On-call rota', html: '<h1>On-call rota</h1><p>Each team is on call for 1 week at a time.</p>' },
];

/** The scenario switches. Every key is optional; an empty scenario is the static data above. */
interface Scenario {
  gitlab?: {
    sha?: string; // a new HEAD commit; only this ref reads
    files?: Record<string, string | null>; // text override or new file; null deletes. A changed text gets a new blob id
    nonUtf8?: string[]; // paths whose bytes are not UTF-8
    unreadable?: string[]; // paths that answer 500 on every read (until the scenario changes the file)
    compare?: {
      timeout?: boolean;
      diffs?: { old_path: string; new_path: string; renamed_file?: boolean; deleted_file?: boolean }[];
    };
  };
  confluence?: {
    pages?: Record<string, { version?: number; title?: string; html?: string }>;
    deleted?: string[]; // not listed, 404 on read
    deprecated?: string[]; // pages with the `deprecated` label
    unreadable?: string[]; // pages that answer 500 on every read
    labelRetryAfter?: number; // every label request answers 429 with this Retry-After (seconds)
  };
}

const scenario = (): Scenario => {
  const text = process.env.MOCK_SCENARIO;
  if (!text) return {};
  try {
    return JSON.parse(text) as Scenario;
  } catch (e) {
    throw new Error(`MOCK_SCENARIO is not valid JSON: ${(e as Error).message}`);
  }
};

const json = (body: unknown, statusCode = 200, headers: Record<string, string> = {}): HttpResult => ({
  statusCode,
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(body),
});
const notFound = (): HttpResult => json({ message: '404 Not Found' }, 404);
const failed = (): HttpResult => json({ message: '500 Internal Server Error' }, 500);

const gitlab = (
  rest: string,
  q: Record<string, string>,
  origin: string,
  sc: NonNullable<Scenario['gitlab']>,
): HttpResult => {
  const prefix = `/api/v4/projects/${PROJECT}`;
  if (!rest.startsWith(prefix)) return notFound();
  const sha = sc.sha ?? SHA;
  const overrides = sc.files ?? {};
  const files: Record<string, string> = { ...GITLAB_FILES };
  for (const [path, text] of Object.entries(overrides)) {
    if (text === null) delete files[path];
    else files[path] = text;
  }
  const blobId = (path: string): string =>
    path in overrides
      ? `blob-${path}-${createHash('sha1')
          .update(files[path] ?? '')
          .digest('hex')
          .slice(0, 8)}`
      : `blob-${path}`;
  const tail = rest.slice(prefix.length);
  if (tail === '') return json({ default_branch: 'main', web_url: `${origin}/gitlab/${PROJECT}` });
  if (tail === '/repository/branches/main') return json({ commit: { id: sha } });
  if (tail === '/repository/tree') {
    return json(
      Object.keys(files)
        .sort()
        .map((path) => ({ type: 'blob', path, id: blobId(path) })),
    );
  }
  // The commit of HEAD: a fixed `committed_date` per sha, the documents' `modified_at`.
  if (tail === `/repository/commits/${sha}`) {
    return json({
      id: sha,
      committed_date: sha === SHA ? '2026-12-01T09:00:00.000+00:00' : '2026-12-02T09:00:00.000+00:00',
    });
  }
  if (tail === '/repository/compare') {
    if (!sc.compare) return notFound(); // no scenario: the importer walks the tree
    return json(
      sc.compare.timeout
        ? { compare_timeout: true, diffs: [] }
        : { compare_timeout: false, diffs: sc.compare.diffs ?? [] },
    );
  }
  if (tail.startsWith('/repository/files/')) {
    const path = tail.slice('/repository/files/'.length);
    const text = files[path];
    if (text === undefined || q.ref !== sha) return notFound();
    if (sc.unreadable?.includes(path)) return failed();
    const bytes = sc.nonUtf8?.includes(path) ? NOT_UTF8 : Buffer.from(text);
    return json({ content: bytes.toString('base64'), blob_id: blobId(path), last_commit_id: sha });
  }
  return notFound();
};

const API = '/wiki/api/v2';

const confluence = (
  rest: string,
  q: Record<string, string>,
  origin: string,
  sc: NonNullable<Scenario['confluence']>,
): HttpResult => {
  const deleted = new Set(sc.deleted ?? []);
  const deprecated = sc.deprecated ?? [];
  const pages = PAGES.filter((p) => !deleted.has(p.id)).map((p) => ({
    ...p,
    ...sc.pages?.[p.id],
    version: sc.pages?.[p.id]?.version ?? 1,
  }));
  const limited = (): HttpResult =>
    json({ message: '429 Too Many Requests' }, 429, { 'retry-after': String(sc.labelRetryAfter) });
  if (rest === `${API}/spaces`)
    return json({ results: q.keys === SPACE.key ? [{ id: SPACE.id, key: SPACE.key }] : [] });
  if (rest === `${API}/spaces/${SPACE.id}/pages`) {
    return json({
      results: pages.map((p) => ({ id: p.id, title: p.title, version: { number: p.version }, parentId: null })),
    });
  }
  if (rest === `${API}/spaces/${SPACE.id}/content/labels`) {
    if (sc.labelRetryAfter) return limited();
    if (deprecated.length === 0) return json({ results: [] });
    // The `deprecated` label sits on page 2, so the client must follow the `Link` header.
    if (q.cursor !== '2') {
      const next = `<${API}/spaces/${SPACE.id}/content/labels?cursor=2&limit=250>; rel="next"`;
      return json({ results: [{ id: '900', name: 'handbook' }] }, 200, { link: next });
    }
    return json({ results: [{ id: '901', name: 'deprecated' }] });
  }
  if (rest === `${API}/labels/901/pages`) {
    if (sc.labelRetryAfter) return limited();
    const index = Math.max(1, Number(q.cursor ?? 1)); // 1 page id per answer: it exercises the `Link` header
    const id = deprecated[index - 1];
    const headers: Record<string, string> =
      index < deprecated.length
        ? { link: `<${API}/labels/901/pages?space-id=${SPACE.id}&cursor=${index + 1}&limit=250>; rel="next"` }
        : {};
    return json({ results: id === undefined ? [] : [{ id }] }, 200, headers);
  }
  const page = pages.find((p) => rest === `${API}/pages/${p.id}`);
  if (!page) return notFound();
  if (sc.unreadable?.includes(page.id)) return failed();
  return json({
    id: page.id,
    title: page.title,
    parentId: null,
    version: { number: page.version, createdAt: '2026-12-01T00:00:00Z' },
    body: { export_view: { value: page.html } },
    labels: { results: deprecated.includes(page.id) ? [{ name: 'deprecated' }] : [] },
    _links: { base: `${origin}/confluence/wiki`, webui: `/spaces/${SPACE.key}/pages/${page.id}` },
  });
};

/**
 * Scenario switches. `MOCK_LATENCY_MS` delays every answer. `MOCK_RETRY_AFTER_SECONDS` = n closes the API in
 * alternating n-second windows: a request in a closed window gets 429 with `Retry-After` = the seconds left in
 * that window. Stateless, so it holds across Lambda containers and across a Step Functions wait.
 */
export const rateLimited = (nowMs: number, retryAfterSeconds: number): HttpResult | undefined => {
  if (!(retryAfterSeconds > 0)) return undefined;
  const window = retryAfterSeconds * 1000;
  const phase = nowMs % (2 * window);
  if (phase >= window) return undefined;
  const left = Math.max(1, Math.ceil((window - phase) / 1000));
  return {
    statusCode: 429,
    headers: { 'content-type': 'application/json', 'retry-after': String(left) },
    body: '{"message":"429 Too Many Requests"}',
  };
};

export const handler = async (event: HttpEvent): Promise<HttpResult> => {
  const latency = Number(process.env.MOCK_LATENCY_MS ?? 0);
  if (latency > 0) await new Promise((resolve) => setTimeout(resolve, latency));
  const limited = rateLimited(Date.now(), Number(process.env.MOCK_RETRY_AFTER_SECONDS ?? 0));
  if (limited) return limited;
  // GitLab sends the project and file path URL-encoded (`meridian%2Fhandbook`), so match on the decoded path.
  let path: string;
  try {
    path = decodeURIComponent(event.rawPath);
  } catch {
    return json({ message: '400 Bad Request' }, 400);
  }
  const q = event.queryStringParameters ?? {};
  const origin = `https://${event.requestContext.domainName}`;
  const sc = scenario();
  if (path.startsWith('/gitlab/')) {
    if (process.env.MOCK_SLOW_GITLAB === 'true') await new Promise((resolve) => setTimeout(resolve, 20_000));
    return gitlab(path.slice('/gitlab'.length), q, origin, sc.gitlab ?? {});
  }
  if (path.startsWith('/confluence/'))
    return confluence(path.slice('/confluence'.length), q, origin, sc.confluence ?? {});
  return notFound();
};
