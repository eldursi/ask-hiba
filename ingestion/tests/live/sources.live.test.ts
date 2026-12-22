// Opt-in live suite for the source clients. The unit tests read hand-written replies; this suite lists and reads
// 1 real project and 1 real space, so a changed reply shape (and the `[VERIFY]` fields of the Confluence client)
// shows here. It runs only when the variables below are set, and it only reads.
//
//   RAG_LIVE_GITLAB_URL=<base url> RAG_LIVE_GITLAB_TOKEN=<read token> RAG_LIVE_GITLAB_PROJECT=<group/project>
//   RAG_LIVE_CONFLUENCE_URL=<site url> RAG_LIVE_CONFLUENCE_EMAIL=<email> RAG_LIVE_CONFLUENCE_TOKEN=<api token>
//   RAG_LIVE_CONFLUENCE_SPACE=<space key>
//   pnpm exec vitest run ingestion/tests/live/sources.live.test.ts
import { describe, expect, it } from 'vitest';
import { RetryPolicy } from '../../core/retry.js';
import { ConfluenceHttpSource } from '../../sources/confluence-client.js';
import { GitLabHttpSource } from '../../sources/gitlab-client.js';

const env = process.env;
const gitlab = env.RAG_LIVE_GITLAB_URL && env.RAG_LIVE_GITLAB_TOKEN && env.RAG_LIVE_GITLAB_PROJECT;
const confluence =
  env.RAG_LIVE_CONFLUENCE_URL &&
  env.RAG_LIVE_CONFLUENCE_EMAIL &&
  env.RAG_LIVE_CONFLUENCE_TOKEN &&
  env.RAG_LIVE_CONFLUENCE_SPACE;

describe.skipIf(!gitlab)('GitLab client against a real project', () => {
  it('reads the head, lists the tree and reads 1 Markdown file', async () => {
    const source = new GitLabHttpSource({
      baseUrl: env.RAG_LIVE_GITLAB_URL!,
      token: env.RAG_LIVE_GITLAB_TOKEN!,
      retry: new RetryPolicy({ sleepBudget: () => 60 }),
    });
    const project = env.RAG_LIVE_GITLAB_PROJECT!;
    const head = await source.head(project);
    expect(head.sha).toMatch(/^[0-9a-f]{40}$/);
    expect(head.branch).not.toBe('');
    const [files] = await source.listTreePage(project, head, '1');
    const markdown = files.find((f) => f.path.endsWith('.md'));
    expect(markdown, 'the project needs 1 Markdown file on the first tree page').toBeDefined();
    const doc = await source.readFile(markdown!);
    expect(doc?.blobId).toBeTruthy();
    expect(doc?.commitSha).toBeTruthy();
  });
});

describe.skipIf(!confluence)('Confluence client against a real space', () => {
  it('finds the space, lists its pages and reads 1 page with its site url', async () => {
    const source = new ConfluenceHttpSource({
      baseUrl: env.RAG_LIVE_CONFLUENCE_URL!,
      email: env.RAG_LIVE_CONFLUENCE_EMAIL!,
      apiToken: env.RAG_LIVE_CONFLUENCE_TOKEN!,
      retry: new RetryPolicy({ sleepBudget: () => 60 }),
    });
    const key = env.RAG_LIVE_CONFLUENCE_SPACE!;
    const spaceId = await source.spaceId(key);
    const [pages] = await source.listSpacePage(key, spaceId, null);
    expect(pages.length, 'the space needs 1 page').toBeGreaterThan(0);
    const page = await source.readPage(pages[0]!);
    expect(page?.version).toBeGreaterThan(0);
    expect(page?.url).toMatch(/^https:\/\//);
  });
});
