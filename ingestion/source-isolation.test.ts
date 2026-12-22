// The isolation rules of the sources. A source needs an adapter only, and no source imports another source. Files of a source are named
// `gitlab-*` or `confluence-*` in `core/` and `sources/`; the handlers `gitlab-import.ts` and `confluence-import.ts`
// each wire their own HTTP client. The scans read the code files only: a test sits next to its code and may name both sources.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { walkFiles } from '../tests/support/repo.js';
import { describe, expect, it } from 'vitest';

const INGESTION = new URL('.', import.meta.url).pathname;
const sourceOf = (file: string): 'gitlab' | 'confluence' | null =>
  file.startsWith('gitlab-') ? 'gitlab' : file.startsWith('confluence-') ? 'confluence' : null;
const tsFiles = (dir: string): string[] =>
  readdirSync(join(INGESTION, dir)).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
const importedModules = (dir: string, file: string): string[] =>
  [...readFileSync(join(INGESTION, dir, file), 'utf8').matchAll(/(?:from|import)\s+'(\.[^']+)'/g)].map((m) => m[1]!);
const namesASource = (module: string): boolean => /\/(gitlab|confluence)-/.test(module);

describe('source isolation', () => {
  it('no GitLab file imports a Confluence file, and no Confluence file a GitLab file', () => {
    const offenders = ['core', 'sources', 'handlers'].flatMap((dir) =>
      tsFiles(dir)
        .filter((f) => sourceOf(f) !== null)
        .flatMap((f) =>
          importedModules(dir, f)
            .filter((m) => ['gitlab', 'confluence'].some((s) => s !== sourceOf(f) && new RegExp(`/${s}-`).test(m)))
            .map((m) => `${dir}/${f} imports ${m}`),
        ),
    );
    expect(offenders).toEqual([]);
  });

  it('the files that belong to no source (core, sources, aws) import no source file', () => {
    const offenders = ['core', 'sources', 'aws'].flatMap((dir) =>
      tsFiles(dir)
        .filter((f) => sourceOf(f) === null)
        .flatMap((f) =>
          importedModules(dir, f)
            .filter(namesASource)
            .map((m) => `${dir}/${f} imports ${m}`),
        ),
    );
    expect(offenders).toEqual([]);
  });

  it('the cleanup code names no source module', () => {
    for (const file of ['core/cleanup-by-prefix.ts', 'handlers/cleanup-removed-content.ts']) {
      expect(readFileSync(join(INGESTION, file), 'utf8'), file).not.toMatch(/from '[^']*(gitlab|confluence)-[^']*'/);
    }
  });

  it('the scan sees the files it guards', () => {
    expect(tsFiles('core').filter((f) => sourceOf(f) === 'gitlab').length).toBeGreaterThan(0);
    expect(tsFiles('sources').filter((f) => sourceOf(f) === 'confluence').length).toBeGreaterThan(0);
  });
});

describe('test isolation', () => {
  it('no test module imports another test module', () => {
    const tests = walkFiles(INGESTION, (name) => name.endsWith('.test.ts'));
    expect(tests.length).toBeGreaterThan(0);
    const offenders = tests.flatMap((path) =>
      [...readFileSync(path, 'utf8').matchAll(/(?:from|import)\s+'(\.[^']+)'/g)]
        .map((m) => m[1]!)
        .filter((m) => m.endsWith('.test.js'))
        .map((m) => `${path} imports ${m}`),
    );
    expect(offenders).toEqual([]);
  });
});
