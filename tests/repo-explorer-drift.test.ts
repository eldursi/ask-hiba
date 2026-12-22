// The repo explorer file map and the code tour follow the code: every tracked file has a map.json entry,
// every entry names a tracked file or folder, and every symbol the code tour cites occurs in its file.
// The checks live in scripts/repo-explorer/check.mjs, which the pre-commit hook also runs.
import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain .mjs script with no type declarations
import { mapProblems, tourPairs, tourProblems, trackedFiles } from '../scripts/repo-explorer/check.mjs';

describe('repo explorer and code tour drift', () => {
  it('finds files and code tour symbols to check', () => {
    expect((trackedFiles() as string[]).length).toBeGreaterThan(500);
    expect((tourPairs() as unknown[]).length).toBeGreaterThan(20);
  });

  it('map.json lists every tracked file and names only tracked paths (edit scripts/repo-explorer/map.json, then run node scripts/repo-explorer/build.mjs)', () => {
    expect(mapProblems() as string[]).toEqual([]);
  });

  it('every symbol the code tour cites occurs in the file it is paired with (edit docs/system/code-tour.md)', () => {
    expect(tourProblems() as string[]).toEqual([]);
  });
});
