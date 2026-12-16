// Twin of test_metadata_size_budget.py. Every metadata file an importer writes fits the engine's
// metadata budget. A Bedrock KB on S3 Vectors fails the WHOLE ingestion job when one vector's metadata
// is over 1 KB or 35 keys (D-25), so the engine holds back a document over the budget. These tests
// call the real builders with realistic and worst-case documents: none may need that hold-back.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { repoPath, walkFiles } from '../../tests/support/repo.js';
import { buildPageMetadata } from '../core/confluence-content.js';
import { buildMetadata } from '../core/gitlab-content.js';
import { METADATA_MAX_BYTES, METADATA_MAX_KEYS } from '../core/metadata.js';

const SAMPLE_CORPORA = ['sample-corpus', 'sample-confluence'];
const LONG_TITLE = 'Token Audience Mismatch (AUTH-4031): Diagnosis, Mitigation and Escalation Runbook';

function gitlab(repo: string, path: string, title: string): string {
  const sha = 'a'.repeat(40);
  return buildMetadata({
    path, repo, commitSha: sha, content: `---\ntitle: ${title}\ndate: 2026-09-24\n---\nbody`,
    url: `https://gitlab.example.com/${repo}/-/blob/${sha}/${path}`, title,
  }, 1793491200);
}

function confluence(space: string, pageId: string, title: string): string {
  return buildPageMetadata({
    space, pageId, title, version: 137,
    url: `https://company.atlassian.net/wiki/spaces/${space}/pages/${pageId}/${title.replaceAll(' ', '+')}`,
    bodyHtml: '', updatedAt: '2026-09-01T10:00:00.000Z',
  });
}

const CASES: Record<string, string> = {
  'gitlab, smallest document': gitlab('a', 'b.md', 'c'),
  'gitlab, realistic document': gitlab(
    'company/platform/core-services/identity/auth-platform',
    'documentation/operations/runbooks/incidents/authentication/token-audience-mismatch-auth-4031.md',
    LONG_TITLE),
  'gitlab, deep path and long title': gitlab(
    'company/platform/core-services/identity/auth-platform',
    'documentation/operations/runbooks/incidents/authentication/severity-one/'
    + 'token-audience-mismatch-auth-4031-diagnosis-and-escalation.md',
    LONG_TITLE),
  'confluence, realistic page': confluence('ENGINEERING', '123456789', 'Incident Response Runbook'),
  // The title is charged twice: on its own and inside the page URL.
  'confluence, long title and long space key': confluence(
    'PLATFORM-ENGINEERING', '987654321012',
    'Payments Platform Incident Response and Escalation Runbook for Tier One Services'),
};

function sizeAndKeys(metadataJson: string): [number, number] {
  const attrs = (JSON.parse(metadataJson) as { metadataAttributes: Record<string, unknown> }).metadataAttributes;
  return [Buffer.byteLength(metadataJson, 'utf8'), Object.keys(attrs).length];
}

describe('MetadataFitsTheBudget', () => {
  it('every case fits the engine budget', () => {
    for (const [name, metadataJson] of Object.entries(CASES)) {
      const [size, keys] = sizeAndKeys(metadataJson);
      expect(size, name).toBeLessThanOrEqual(METADATA_MAX_BYTES);
      expect(keys, name).toBeLessThanOrEqual(METADATA_MAX_KEYS);
    }
  });

  it('every committed sample metadata file fits the engine budget', () => {
    const files = SAMPLE_CORPORA.flatMap((root) => walkFiles(repoPath(root), (name) => name.endsWith('.metadata.json')));
    expect(files.length, 'no sample metadata files found').toBeGreaterThan(0);
    for (const f of files) {
      const [size, keys] = sizeAndKeys(readFileSync(f, 'utf8'));
      expect(size, f).toBeLessThanOrEqual(METADATA_MAX_BYTES);
      expect(keys, f).toBeLessThanOrEqual(METADATA_MAX_KEYS);
    }
  });

  it('gitlab charges the path once inside the url', () => {
    // repo and path are not their own attributes (D-44): url already holds both, so a deeper path
    // costs its length once, not twice.
    const extra = 'docs/runbooks/oncall/';
    const [short] = sizeAndKeys(gitlab('g/r', 'a.md', 'T'));
    const [deep] = sizeAndKeys(gitlab('g/r', `${extra}a.md`, 'T'));
    expect(deep - short).toBe(extra.length);
    const attrs = (JSON.parse(gitlab('g/r', 'docs/a.md', 'T')) as { metadataAttributes: object }).metadataAttributes;
    expect(attrs).not.toHaveProperty('repo');
    expect(attrs).not.toHaveProperty('path');
  });
});
