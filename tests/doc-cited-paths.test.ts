// Every live documentation page (docs/, READMEs and AGENTS.md files) cites only repo paths that exist.
// A rename or a delete that forgets any page fails here. The matcher is simple on purpose: a backticked
// string counts as a repo path when it starts with a top folder of the repo, or when it holds a "/" and
// ends in a file extension. Placeholders (<...>, *, $, {...}) and URLs are skipped.
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LIVE_DOCS, readDoc } from './support/live-docs.js';
import { repoPath } from './support/repo.js';

const PAGES = LIVE_DOCS.filter(
  (doc) =>
    doc.startsWith('docs/') ||
    doc === 'README.md' ||
    doc === 'AGENTS.md' ||
    doc === 'DEPLOYER.md' ||
    doc.endsWith('/AGENTS.md') ||
    doc.endsWith('/README.md'),
).filter((doc) => !doc.startsWith('sample-corpus/') && !doc.startsWith('sample-confluence/'));

const TOP_FOLDERS = /^(assets|bruno|contracts|deployment|docs|eval|frontend|infra|ingestion|presentation|sample-confluence|sample-corpus|scripts|skills|src|tests)\//;

/**
 * Backticked strings that look like a path but live outside this repository (company copy, Backstage host,
 * git-ignored local files, or mock/sample source paths). Each entry says what it is.
 */
const NOT_REPO_PATHS = new Set([
  'eval/company/evaluation_set.json', // the Deployer creates eval/company/ in the company copy only
  'eval/company/pass_marks.json', // same
  'eval/company/', // same
  'company/evaluation_set.json', // same (relative to eval/AGENTS.md)
  'company/pass_marks.json', // same (relative to eval/AGENTS.md)
  'services/checkout-api.md', // a source path inside the sample corpus, as the Evaluation set names it
  'docs/onboarding.md', // a mock GitLab document path in docs/deploy-dev-from-a-laptop.md
  'environments/prod.bru', // git-ignored local Bruno environment copied from template.bru
  'packages/app/package.json', // path inside the company Backstage host app
  'packages/backend/package.json', // same
  'packages/app/src/App.tsx', // same
  'packages/backend/src/index.ts', // same
]);

/** Extra search roots for docs that cite paths relative to a package or sub-area. */
const SUB_ROOTS: Record<string, readonly string[]> = {
  'docs/call-the-api-by-hand.md': ['bruno/rag-system'],
  'docs/system/chat-widget.md': ['frontend/packages/backstage-plugin-rag', 'frontend/packages/backstage-plugin-rag-backend'],
  'frontend/AGENTS.md': ['frontend/packages/backstage-plugin-rag', 'frontend/packages/backstage-plugin-rag-backend'],
  'frontend/README.md': ['frontend/packages/backstage-plugin-rag', 'frontend/packages/backstage-plugin-rag-backend'],
  'src/AGENTS.md': ['src/core', 'src/implementations'],
};

/** Every backticked repo path in a page, with the leading ../ or ./ removed. */
function citedPaths(text: string): string[] {
  const out: string[] = [];
  for (const [, raw] of text.matchAll(/`([^`\n]+)`/g)) {
    const path = raw!.trim().replace(/^(\.\.?\/)+/, '');
    if (/[\s<>*${}:|()]/.test(path)) continue;
    const looksLikeFile = path.includes('/') && /\.[a-z]{1,5}$/i.test(path);
    if (TOP_FOLDERS.test(path) || looksLikeFile) out.push(path);
  }
  return out;
}

/** A cited path exists at repo root, relative to the page's folder, under a documented sub-root, or as an architecture test shorthand. */
function pathExists(page: string, path: string): boolean {
  if (existsSync(repoPath(path))) return true;
  const pageDir = dirname(page);
  if (pageDir !== '.' && existsSync(repoPath(join(pageDir, path)))) return true;
  if (path.startsWith('tests/architecture/') && existsSync(repoPath(`${path}.architecture.test.ts`))) return true;
  for (const root of SUB_ROOTS[page] ?? []) {
    if (existsSync(repoPath(join(root, path)))) return true;
  }
  return false;
}

describe('pages that cite files cite only files that exist', () => {
  it('finds paths to check across the live docs (a matcher that finds nothing would pass silently)', () => {
    expect(PAGES.length).toBeGreaterThan(50);
    expect(PAGES.flatMap((page) => citedPaths(readDoc(page))).length).toBeGreaterThan(300);
  });

  it.each(PAGES)('%s cites only paths that exist in the repo', (page) => {
    const missing = [...new Set(citedPaths(readDoc(page)))].filter(
      (path) => !NOT_REPO_PATHS.has(path) && !pathExists(page, path),
    );
    expect(missing, `${page} cites paths that do not exist: fix the path or the page`).toEqual([]);
  });
});
