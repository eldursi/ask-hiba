// The repo explorer file map and the code tour follow the code: every tracked file has a map.json entry,
// every entry names a tracked file or folder, every key symbol of an entry occurs in its file, and every symbol
// the code tour cites occurs in its file. The checks live in scripts/repo-explorer/check.mjs, and the sync that
// fixes the first 2 problems automatically lives in scripts/repo-explorer/sync.mjs (`pnpm run explorer`).
// Both run in the pre-commit hook. The sync tests below pass the tracked files and file contents in, so they need no git.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  keyProblems,
  mapProblems,
  todoSummaries,
  tourPairs,
  tourProblems,
  trackedFiles,
  // @ts-expect-error: a plain .mjs script with no type declarations
} from '../scripts/repo-explorer/check.mjs';
// @ts-expect-error: a plain .mjs script with no type declarations
import { serialise, syncMap } from '../scripts/repo-explorer/sync.mjs';
import { repoPath } from './support/repo.js';

type Entry = { path: string; type: 'file' | 'folder'; summary: string; details: string; key: string[] };
const entry = (path: string, over: Partial<Entry> = {}): Entry => ({
  path,
  type: path.endsWith('/') ? 'folder' : 'file',
  summary: `About ${path}.`,
  details: '',
  key: [],
  ...over,
});
const readFrom = (files: Record<string, string>) => (path: string) => files[path] ?? null;

describe('repo explorer and code tour drift', () => {
  it('finds files and code tour symbols to check', () => {
    expect((trackedFiles() as string[]).length).toBeGreaterThan(500);
    expect((tourPairs() as unknown[]).length).toBeGreaterThan(20);
  });

  it('map.json lists every tracked file and names only tracked paths (run pnpm run explorer)', () => {
    expect(mapProblems() as string[]).toEqual([]);
  });

  it('every key symbol of a map.json entry occurs in its file (fix the key in scripts/repo-explorer/map.json)', () => {
    expect(keyProblems() as string[]).toEqual([]);
  });

  it('every symbol the code tour cites occurs in the file it is paired with (edit docs/system/code-tour.md)', () => {
    expect(tourProblems() as string[]).toEqual([]);
  });
});

describe('repo explorer sync', () => {
  it('adds an entry for a new tracked file next to its siblings, with the leading comment as the summary', () => {
    const entries = [entry('src/'), entry('src/a.ts'), entry('src/b.ts'), entry('tests/'), entry('tests/t.ts')];
    const files = ['src/a.ts', 'src/b.ts', 'src/c.ts', 'tests/t.ts'];
    const read = readFrom({
      'src/c.ts': '// Parses the widget header. It also checks the length.\nexport const x = 1;\n',
    });
    const { entries: out, added } = syncMap(entries, files, read);
    expect(out.map((e: Entry) => e.path)).toEqual(['src/', 'src/a.ts', 'src/b.ts', 'src/c.ts', 'tests/', 'tests/t.ts']);
    expect(out[3]).toEqual({
      path: 'src/c.ts',
      type: 'file',
      summary: 'Parses the widget header.',
      details: '',
      key: [],
    });
    expect(added).toEqual(['src/c.ts']);
  });

  it('uses a placeholder summary when the file has no leading comment, and adds a folder entry for a new folder', () => {
    const entries = [entry('src/'), entry('src/a.ts')];
    const files = ['src/a.ts', 'src/new/x.ts'];
    const { entries: out } = syncMap(entries, files, readFrom({ 'src/new/x.ts': 'export const x = 1;\n' }));
    expect(out.map((e: Entry) => e.path)).toEqual(['src/', 'src/a.ts', 'src/new/', 'src/new/x.ts']);
    expect(out[3].summary).toBe('TODO: describe this file.');
    expect(todoSummaries(out)).toEqual(['src/new/', 'src/new/x.ts']);
  });

  it('removes the entry of a path that git no longer tracks, and an emptied folder', () => {
    const entries = [entry('src/'), entry('src/a.ts'), entry('old/'), entry('old/b.ts')];
    const { entries: out, removed } = syncMap(entries, ['src/a.ts'], readFrom({}));
    expect(out.map((e: Entry) => e.path)).toEqual(['src/', 'src/a.ts']);
    expect(removed).toEqual(['old/', 'old/b.ts']);
  });

  it('writes the current map.json back byte for byte', () => {
    const text = readFileSync(repoPath('scripts/repo-explorer/map.json'), 'utf8');
    expect(serialise(JSON.parse(text))).toBe(text);
  });
});

describe('repo explorer key check', () => {
  it('fails on a key symbol that its file does not contain, and passes on a whole-word match', () => {
    const entries = [entry('src/a.ts', { key: ['present', 'gone'] }), entry('src/', { key: ['ignored'] })];
    const read = readFrom({ 'src/a.ts': 'export const present = 1;\nconst presentation = 2;\n' });
    const problems = keyProblems(entries, read) as string[];
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('src/a.ts');
    expect(problems[0]).toContain('gone');
  });

  it('warns about a placeholder summary and does not count it as a problem', () => {
    const entries = [entry('src/a.ts', { summary: 'TODO: describe this file.' })];
    expect(todoSummaries(entries)).toEqual(['src/a.ts']);
    expect(keyProblems(entries, readFrom({ 'src/a.ts': '' }))).toEqual([]);
  });
});
