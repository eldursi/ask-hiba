// Architecture test (ADR-0025): only the importer handlers read `process.env`. Core, the AWS
// adapters and the source clients get every setting as an argument, so a test can pass an environment in and no
// hidden global can change a rule. This reads source text: a read of the global has no runtime link a test could
// observe.
import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO, repoPath, walkFiles } from '../support/repo.js';

const production = (name: string): boolean => name.endsWith('.ts') && !name.endsWith('.test.ts');
const readers = (dir: string): string[] =>
  walkFiles(repoPath(dir), production)
    .filter((file) => /process\.env/.test(readFileSync(file, 'utf8')))
    .map((file) => relative(REPO, file));

describe('process.env is read only under ingestion/handlers', () => {
  for (const dir of ['ingestion/core', 'ingestion/aws', 'ingestion/sources']) {
    it(`${dir} reads no process.env`, () => {
      expect(
        walkFiles(repoPath(dir), production).length,
        `${dir} has no .ts files: the scan would pass on nothing`,
      ).toBeGreaterThan(0);
      expect(readers(dir)).toEqual([]);
    });
  }

  it('the handlers read it (the scan sees the reads it guards)', () => {
    expect(readers('ingestion/handlers').length).toBeGreaterThan(0);
  });

  // `ingestion/tests/` holds test helpers (a live-test child process reads its own environment).
  it('no other production file under ingestion/ reads it', () => {
    const outside = walkFiles(repoPath('ingestion'), production)
      .map((file) => relative(REPO, file))

      .filter(
        (file) =>
          !file.startsWith('ingestion/handlers/') &&
          !file.startsWith('ingestion/tests/') &&
          /process\.env/.test(readFileSync(repoPath(file), 'utf8')),
      );
    expect(outside).toEqual([]);
  });
});
