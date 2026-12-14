// The repo explorer page stays true to the repo: the file map names every tracked file and no file
// that is gone, and the committed page is the output of scripts/repo-explorer/build.mjs.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain .mjs script with no type declarations
import { PAGE, buildExplorer } from '../scripts/repo-explorer/build.mjs';

const ROOT = join(import.meta.dirname, '..');
const map = JSON.parse(readFileSync(join(ROOT, 'scripts/repo-explorer/map.json'), 'utf8')) as { path: string }[];
const mapped = new Set(map.map((entry) => entry.path.replace(/\/$/, '')));
const tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n');
const trackedSet = new Set(tracked);
// Every folder that holds a tracked file: "a/b/c.ts" gives "a" and "a/b".
const trackedFolders = new Set(
  tracked.flatMap((file) => {
    const parts = file.split('/');
    return parts.slice(1).map((_, i) => parts.slice(0, i + 1).join('/'));
  })
);

describe('repo explorer', () => {
  it('maps every tracked file (add a new file to scripts/repo-explorer/map.json, then rebuild)', () => {
    const page = 'docs/system/repo-explorer.html';
    expect(tracked.filter((file) => file !== page && !mapped.has(file))).toEqual([]);
  });

  it('maps no file or folder that is gone (remove it from scripts/repo-explorer/map.json, then rebuild)', () => {
    expect([...mapped].filter((path) => !trackedSet.has(path) && !trackedFolders.has(path))).toEqual([]);
  });

  it('the page holds the map and the review as data', () => {
    const page = readFileSync(PAGE, 'utf8');
    const data = (name: string) => JSON.parse(page.match(new RegExp(`const ${name} = (.*);\\n`))![1]!.replace(/<\\\/script/gi, '</script'));
    expect(data('MAP')).toEqual(map);
    expect(data('REVIEW')).toEqual(JSON.parse(readFileSync(join(ROOT, 'scripts/repo-explorer/review.json'), 'utf8')));
  });

  it('the committed page equals the build (run node scripts/repo-explorer/build.mjs)', () => {
    expect(readFileSync(PAGE, 'utf8') === buildExplorer()).toBe(true);
  });
});
