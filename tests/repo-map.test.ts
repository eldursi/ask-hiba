// The code path map page stays true to the code: every citation anchor names exactly 1 line of its file,
// and the committed page is the output of scripts/repo-map/build.mjs.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain .mjs script with no type declarations
import { PAGE, anchorLines, buildRepoMap } from '../scripts/repo-map/build.mjs';

const ROOT = join(import.meta.dirname, '..');
type Citation = { path: string; anchor: string };
type Item = { id: string; citations: Citation[] };
const data = JSON.parse(readFileSync(join(ROOT, 'scripts/repo-map/map-data.json'), 'utf8')) as { nodes: Item[]; edges: Item[] };
const citations = [...data.nodes, ...data.edges].flatMap((item) => item.citations.map((c) => ({ owner: item.id, ...c })));

describe('code path map', () => {
  it('cites code', () => {
    expect(data.nodes).toHaveLength(27);
    expect(data.edges).toHaveLength(36);
    expect(citations.length).toBeGreaterThan(100);
  });

  it('every citation anchor occurs on exactly 1 line of its file (fix the anchor in scripts/repo-map/map-data.json)', () => {
    const wrong = citations.flatMap((c) => {
      const found = anchorLines(c.path, c.anchor) as number[] | undefined;
      return found?.length === 1 ? [] : [`${c.owner} ${c.path} ${JSON.stringify(c.anchor)}: ${found ? `${found.length} lines` : 'file missing'}`];
    });
    expect(wrong).toEqual([]);
  });

  it('the committed page equals the build (run node scripts/repo-map/build.mjs)', () => {
    expect(readFileSync(PAGE, 'utf8') === buildRepoMap(), 'docs/system/repo-map.html differs from the build: run node scripts/repo-map/build.mjs').toBe(true);
  });
});
