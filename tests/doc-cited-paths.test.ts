// Every live documentation page (docs/, READMEs and AGENTS.md files) cites only repo paths that exist.
// A rename or a delete that forgets any page fails here. The matcher is simple on purpose: a backticked
// string counts as a repo path when it starts with a top folder of the repo, or when it holds a "/" and
// ends in a file extension. Placeholders (<...>, *, $, {...}) and URLs are skipped.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LIVE_DOCS, TOP_FOLDERS, readDoc } from './support/live-docs.js';
import { REPO, repoPath } from './support/repo.js';

const PAGES = LIVE_DOCS.filter(
  (doc) =>
    doc.startsWith('docs/') ||
    doc === 'README.md' ||
    doc === 'AGENTS.md' ||
    doc === 'DEPLOYER.md' ||
    doc.endsWith('/AGENTS.md') ||
    doc.endsWith('/README.md'),
).filter((doc) => !doc.startsWith('sample-corpus/') && !doc.startsWith('sample-confluence/'));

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
  'docs/call-the-api-by-hand.md': ['bruno/ask-hiba'],
  'docs/system/chat-widget.md': [
    'frontend/packages/backstage-plugin-ask-hiba',
    'frontend/packages/backstage-plugin-ask-hiba-backend',
  ],
  'frontend/AGENTS.md': [
    'frontend/packages/backstage-plugin-ask-hiba',
    'frontend/packages/backstage-plugin-ask-hiba-backend',
  ],
  'frontend/README.md': [
    'frontend/packages/backstage-plugin-ask-hiba',
    'frontend/packages/backstage-plugin-ask-hiba-backend',
  ],
  'src/AGENTS.md': ['src/core', 'src/implementations'],
};

/** Every backticked repo path in a page, with the leading ../ or ./ removed. */
const citedPaths = (text: string): string[] => {
  const out: string[] = [];
  for (const [, raw] of text.matchAll(/`([^`\n]+)`/g)) {
    const path = raw!.trim().replace(/^(\.\.?\/)+/, '');
    if (/[\s<>*${}:|()]/.test(path)) continue;
    const looksLikeFile = path.includes('/') && /\.[a-z]{1,5}$/i.test(path);
    if (TOP_FOLDERS.test(path) || looksLikeFile) out.push(path);
  }
  return out;
};

// Non-ignored repo paths (tracked or new untracked files not excluded by .gitignore / .git/info/exclude),
// so citing a local git-ignored file fails locally instead of only failing on a clean checkout.
const NON_IGNORED_FILES = new Set(
  execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: REPO, encoding: 'utf8' })
    .trim()
    .split('\n')
    .filter(Boolean),
);
const NON_IGNORED_DIRS = new Set(
  [...NON_IGNORED_FILES].flatMap((file) => {
    const parts = file.split('/');
    return parts.slice(1).map((_, i) => parts.slice(0, i + 1).join('/'));
  }),
);

const nonIgnoredExists = (absPath: string): boolean => {
  if (!existsSync(absPath)) return false;
  const rel = relative(REPO, absPath).split('\\').join('/').replace(/\/+$/, '');
  return NON_IGNORED_FILES.has(rel) || NON_IGNORED_DIRS.has(rel);
};

/** A cited path exists at repo root, relative to the page's folder, under a documented sub-root, or as an architecture test shorthand. */
const pathExists = (page: string, path: string): boolean => {
  if (nonIgnoredExists(repoPath(path))) return true;
  const pageDir = dirname(page);
  if (pageDir !== '.' && nonIgnoredExists(repoPath(join(pageDir, path)))) return true;
  if (path.startsWith('tests/architecture/') && nonIgnoredExists(repoPath(`${path}.architecture.test.ts`))) return true;
  for (const root of SUB_ROOTS[page] ?? []) {
    if (nonIgnoredExists(repoPath(join(root, path)))) return true;
  }
  return false;
};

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
