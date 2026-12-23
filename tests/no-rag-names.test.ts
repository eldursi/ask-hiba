// The service is called ask-hiba. Log terms, environment variables, email subjects and AWS descriptions
// must not use the old RAG name. Generic prose about retrieval-augmented generation is allowed.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..');
const DIRS = ['contracts', 'infra', 'ingestion', 'scripts', 'eval', 'docs', 'src'];
const SKIP = new Set(['node_modules', 'dist', 'cdk.out', 'rename-cutover.md', 'map.json', 'repo-explorer.html']);
const TEXT = /\.(ts|mjs|js|sh|md|py|json)$/;
const THIS_FILE = 'tests/no-rag-names.test.ts';
const OLD_NAMES = /\bRAG_[A-Z]|RAG sync|RAG unanswered|rag (request|upstream)/;

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name)) return [];
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : TEXT.test(name) ? [path] : [];
  });

describe('no old rag names at runtime', () => {
  it('leaves no RAG_ term, RAG sync subject or rag log message outside the cutover page', () => {
    const hits = DIRS.flatMap((d) => walk(join(ROOT, d)))
      .filter((f) => !relative(ROOT, f).endsWith(THIS_FILE))
      .filter((f) => OLD_NAMES.test(readFileSync(f, 'utf8')))
      .map((f) => relative(ROOT, f));
    expect(hits).toEqual([]);
  });
});
