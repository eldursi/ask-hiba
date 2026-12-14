// The Markdown files that describe the system now, for the doc checks (`doc-drift`, `doc-unsafe-commands`).
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { REPO, walkFiles } from './repo.js';

/** Dated records of what was true; excluded by path so their history stays as written. */
const HISTORICAL = [
  'docs/decision-log.md',
  'docs/adr/',
  'docs/plans/',
];

/** Every live (non-historical) markdown file in the repository, repo-relative. */
export const LIVE_DOCS = walkFiles(REPO, (name) => name.endsWith('.md'))
  .map((full) => relative(REPO, full).split('\\').join('/'))
  .filter((rel) => !HISTORICAL.some((h) => rel.startsWith(h)));

/** Read a live document by its repo-relative path. */
export const readDoc = (rel: string): string => readFileSync(join(REPO, rel), 'utf8');
