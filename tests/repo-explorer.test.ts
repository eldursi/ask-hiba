// The repo explorer page stays true to the repo: the file map names every tracked file and no file
// that is gone, every code path map citation anchor names exactly 1 line of its file, and the committed
// page is the output of scripts/repo-explorer/build.mjs.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain .mjs script with no type declarations
import { PAGE, anchorLines, buildExplorer } from '../scripts/repo-explorer/build.mjs';

const ROOT = join(import.meta.dirname, '..');
type Citation = { path: string; anchor: string };
type Item = { id: string; citations: Citation[] };
const codePath = JSON.parse(readFileSync(join(ROOT, 'scripts/repo-explorer/code-path-map.json'), 'utf8')) as { nodes: Item[]; edges: Item[] };
const citations = [...codePath.nodes, ...codePath.edges].flatMap((item) => item.citations.map((c) => ({ owner: item.id, ...c })));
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

  it('the page holds the map as data, and no review view', () => {
    const page = readFileSync(PAGE, 'utf8');
    const data = (name: string) => JSON.parse(page.match(new RegExp(`const ${name} = (.*);\\n`))![1]!.replace(/<\\\/script/gi, '</script'));
    expect(data('MAP')).toEqual(map);
    expect(page).not.toMatch(/const REVIEW =|Review findings/);
  });

  it('the committed page equals the build (run node scripts/repo-explorer/build.mjs)', () => {
    expect(readFileSync(PAGE, 'utf8') === buildExplorer()).toBe(true);
  });

  it('the code path map cites code', () => {
    expect(codePath.nodes).toHaveLength(27);
    expect(codePath.edges).toHaveLength(36);
    expect(citations.length).toBeGreaterThan(100);
  });

  it('every code path map citation anchor occurs on exactly 1 line of its file (fix the anchor in scripts/repo-explorer/code-path-map.json)', () => {
    const wrong = citations.flatMap((c) => {
      const found = anchorLines(c.path, c.anchor) as number[] | undefined;
      return found?.length === 1 ? [] : [`${c.owner} ${c.path} ${JSON.stringify(c.anchor)}: ${found ? `${found.length} lines` : 'file missing'}`];
    });
    expect(wrong).toEqual([]);
  });
});
