// Reads source text because no runtime link shows that a test file skipped
// the helper: a CDK `App` without an `outdir` leaves a `cdk.outXXXXXX` folder in `os.tmpdir()`.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { REPO, repoPath, walkFiles } from './support/repo.js';

/** Every `new App(` in `text` whose arguments do not name an `outdir`, and every `buildApp(` call without 2 arguments. */
const appsWithoutOutdir = (text: string): number =>
  [...text.matchAll(/new App\(([^)]*)/g)].filter((m) => !/\boutdir\b/.test(m[1] ?? '')).length
  + [...text.matchAll(/(?<![\w.])buildApp\(([^)]*)\)/g)].filter((m) => !/\btestOutdir\(/.test(text.slice(m.index, m.index + m[0].length + 20))).length;

describe('test CDK apps have an outdir', () => {
  it('flags a planted App without an outdir', () => {
    expect(appsWithoutOutdir('const a = new App();')).toBe(1);
    expect(appsWithoutOutdir('new App({ context })')).toBe(1);
    expect(appsWithoutOutdir('new App({ outdir, context })')).toBe(0);
    expect(appsWithoutOutdir('buildApp()')).toBe(1);
    expect(appsWithoutOutdir('buildApp(context, testOutdir())')).toBe(0);
  });

  it('no test file calls new App( without an outdir; use testApp (tests/support/test-app.ts)', () => {
    const files = [...walkFiles(repoPath('tests'), (n) => n.endsWith('.ts')),
      ...['src', 'infra', 'ingestion'].flatMap((root) => walkFiles(repoPath(root), (n) => n.endsWith('.test.ts')))]
      .filter((f) => !f.endsWith('test-app-outdir.test.ts'));
    expect(files.length).toBeGreaterThan(50);
    const offenders = files.filter((f) => appsWithoutOutdir(readFileSync(f, 'utf8')) > 0).map((f) => relative(REPO, f));
    expect(offenders).toEqual([]);
  });
});
