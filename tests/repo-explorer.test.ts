// The repo explorer page stays true to the repo: the file map names every file of the working tree and no file
// that is gone, every code path map citation anchor names exactly 1 line of its file, and the committed
// page and the player copies are the output of scripts/repo-explorer/build.mjs.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain .mjs script with no type declarations
import { PAGE, PLAYER_FILES, anchorLines, buildExplorer, buildPlayerFile } from '../scripts/repo-explorer/build.mjs';
import { TOP_FOLDERS } from './support/live-docs.js';
import { REPO, repoPath, walkFiles } from './support/repo.js';

type Citation = { path: string; anchor: string };
type Item = { id: string; citations: Citation[] };
const codePath = JSON.parse(readFileSync(repoPath('scripts/repo-explorer/code-path-map.json'), 'utf8')) as { nodes: Item[]; edges: Item[] };
const citations = [...codePath.nodes, ...codePath.edges].flatMap((item) => item.citations.map((c) => ({ owner: item.id, ...c })));
const map = JSON.parse(readFileSync(repoPath('scripts/repo-explorer/map.json'), 'utf8')) as { path: string }[];
const mapped = new Set(map.map((entry) => entry.path.replace(/\/$/, '')));
// The files of the working tree: tracked files and files not yet added (not ignored), so a new file is
// checked before it is staged. A tracked file deleted in the working tree is gone, so it is left out.
const tracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: REPO, encoding: 'utf8' })
  .trim()
  .split('\n')
  .filter((file, i, all) => all.indexOf(file) === i && existsSync(repoPath(file)));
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

  it('the page holds the map as data', () => {
    const page = readFileSync(PAGE, 'utf8');
    const data = (name: string) => JSON.parse(page.match(new RegExp(`const ${name} = (.*);\\n`))![1]!.replace(/<\\\/script/gi, '</script'));
    expect(data('MAP')).toEqual(map);
  });

  it('the committed page equals the build (run node scripts/repo-explorer/build.mjs)', () => {
    expect(readFileSync(PAGE, 'utf8') === buildExplorer()).toBe(true);
  });

  it('the committed player copies equal the build (run node scripts/repo-explorer/build.mjs)', () => {
    const files = PLAYER_FILES as { source: string; copy: string }[];
    expect(files.map((f) => f.source)).toEqual(['players.js', 'players.css']);
    expect(files.filter((f) => readFileSync(f.copy, 'utf8') !== buildPlayerFile(f.source)).map((f) => f.copy)).toEqual([]);
  });

  it('the code path map cites code', () => {
    expect(citations.length).toBeGreaterThan(100);
  });

  it('every code path map citation anchor occurs on exactly 1 line of its file (fix the anchor in scripts/repo-explorer/code-path-map.json)', () => {
    const wrong = citations.flatMap((c) => {
      const found = anchorLines(c.path, c.anchor) as number[] | undefined;
      return found?.length === 1 ? [] : [`${c.owner} ${c.path} ${JSON.stringify(c.anchor)}: ${found ? `${found.length} lines` : 'file missing'}`];
    });
    expect(wrong).toEqual([]);
  });

  const loadPlayers = () => {
    type StepDef = { id?: string; code?: string };
    type PlayerDef = { scenarios: { steps: StepDef[] }[] };
    const win: { HibaPlayers?: { players: Record<string, PlayerDef> } } = {};
    runInNewContext(readFileSync(repoPath('scripts/repo-explorer/players.js'), 'utf8'), {
      window: win,
      document: { readyState: 'complete', querySelectorAll: () => [] },
    });
    return win.HibaPlayers!.players;
  };

  it('every hiba-player embed in docs names a valid player and step ids', () => {
    const players = loadPlayers();
    const stepsByPlayer = Object.fromEntries(
      Object.entries(players).map(([name, def]) => [
        name,
        new Set(def.scenarios.flatMap((s) => s.steps.map((st) => st.id).filter((id): id is string => Boolean(id)))),
      ]),
    );

    const docFiles = walkFiles(repoPath('docs'), (name) => name.endsWith('.md'));
    const embeds: string[] = [];
    const badEmbeds: string[] = [];
    for (const file of docFiles) {
      const rel = relative(REPO, file).split('\\').join('/');
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/<div\s+[^>]*class="[^"]*\bhiba-player\b[^"]*"[^>]*>/g)) {
        const tag = m[0];
        const player = /\bdata-player="([^"]*)"/.exec(tag)?.[1]?.trim();
        if (!player) {
          badEmbeds.push(`${rel}: hiba-player div missing data-player`);
          continue;
        }
        embeds.push(`${rel}:${player}`);
        const validSteps = stepsByPlayer[player];
        if (!validSteps) {
          badEmbeds.push(`${rel}: unknown data-player="${player}"`);
          continue;
        }
        const rawSteps = /\bdata-steps="([^"]+)"/.exec(tag)?.[1];
        if (rawSteps) {
          for (const stepId of rawSteps.split(',').map((s) => s.trim()).filter(Boolean)) {
            if (!validSteps.has(stepId)) badEmbeds.push(`${rel}: unknown step "${stepId}" for player "${player}"`);
          }
        }
      }
    }
    expect(embeds.length).toBeGreaterThan(10);
    expect(badEmbeds).toEqual([]);
  });

  it('players.js cites only existing repo paths', () => {
    const players = loadPlayers();
    const missingPaths: string[] = [];
    let citedCount = 0;
    for (const [player, def] of Object.entries(players)) {
      for (const step of def.scenarios.flatMap((s) => s.steps)) {
        if (!step.code) continue;
        for (const [, raw] of step.code.matchAll(/`([^`\n]+)`/g)) {
          const p = raw!.trim();
          if (!TOP_FOLDERS.test(p)) continue;
          citedCount++;
          if (!existsSync(repoPath(p))) missingPaths.push(`${player}/${step.id ?? '?'}: ${p}`);
        }
      }
    }
    expect(citedCount).toBeGreaterThan(20);
    expect(missingPaths).toEqual([]);
  });
});
