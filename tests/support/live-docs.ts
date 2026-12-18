// The Markdown files that describe the system now, for the doc checks (`doc-drift`, `doc-unsafe-commands`).
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { REPO, walkFiles } from './repo.js';

/** Dated records; excluded by path so their text stays as written. */
const HISTORICAL = [
  'docs/adr/',
];

/** Every live (non-historical) markdown file in the repository, repo-relative. */
export const LIVE_DOCS = walkFiles(REPO, (name) => name.endsWith('.md'))
  .map((full) => relative(REPO, full).split('\\').join('/'))
  .filter((rel) => !HISTORICAL.some((h) => rel.startsWith(h)));

/** Read a live document by its repo-relative path. */
export const readDoc = (rel: string): string => readFileSync(join(REPO, rel), 'utf8');

/** Top-level repository folders recognized as repo paths in doc checks. */
export const TOP_FOLDERS = /^(assets|bruno|contracts|deployment|docs|eval|frontend|infra|ingestion|presentation|sample-confluence|sample-corpus|scripts|skills|src|tests)\//;
