// The pages that point a reader at files cite only files that exist. A rename or a delete that forgets
// one of these pages fails here. The matcher is simple on purpose: a backticked string counts as a
// repo path when it starts with a top folder of the repo, or when it holds a "/" and ends in a file
// extension. Placeholders (<...>, *, $, {...}) and URLs are skipped.
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readDoc } from './support/live-docs.js';
import { repoPath } from './support/repo.js';

const PAGES = [
  'docs/system/architecture.md',
  'docs/system/answering.md',
  'docs/system/code.md',
  'docs/system/importing-and-indexing.md',
  'docs/system/code-tour.md',
  'docs/system/system-map.md',
  'docs/when-you-change-something.md',
  'docs/system/requirements-evidence.md',
];

const TOP_FOLDERS = /^(assets|bruno|contracts|deployment|docs|eval|frontend|infra|ingestion|presentation|sample-confluence|sample-corpus|scripts|skills|src|tests)\//;

/**
 * Backticked strings that look like a path but name something else. Each entry says what it is.
 */
const NOT_REPO_PATHS = new Set([
  'eval/company/evaluation_set.json', // the Deployer creates eval/company/ in the company copy only
  'eval/company/pass_marks.json', // same
  'eval/company/', // same
  'services/checkout-api.md', // a source path inside the sample corpus, as the Evaluation set names it
]);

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

describe('pages that cite files cite only files that exist', () => {
  it('finds paths to check (a matcher that finds nothing would pass silently)', () => {
    expect(PAGES.flatMap((page) => citedPaths(readDoc(page))).length).toBeGreaterThan(200);
  });

  it.each(PAGES)('%s cites only paths that exist in the repo', (page) => {
    const missing = [...new Set(citedPaths(readDoc(page)))].filter((path) => !NOT_REPO_PATHS.has(path) && !existsSync(repoPath(path)));
    expect(missing, `${page} cites paths that do not exist: fix the path or the page`).toEqual([]);
  });
});
