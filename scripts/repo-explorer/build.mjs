// Builds docs/system/repo-explorer.html, the only generated page, from template.html and 2 data files:
// - map.json: the file map (the Files tab).
// - code-path-map.json: the Code path map tab. Each citation names a file and an anchor, a string that
//   occurs on exactly 1 line of that file; the build finds the line and reads the excerpt from the working
//   tree, so the tab follows the code. The build fails when a file is missing or an anchor matches 0 or more than 1 line.
// It also copies the step-by-step players (players.js, players.css) to docs/javascripts/ and docs/stylesheets/,
// where the explorer page and the docs pages load them.
// tests/repo-explorer.test.ts checks the file map, every anchor and that the committed page and copies equal this build.
// Run: node scripts/repo-explorer/build.mjs
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = import.meta.dirname;
const ROOT = join(HERE, '..', '..');
export const PAGE = join(ROOT, 'docs', 'system', 'repo-explorer.html');
/** Each player file and where the build copies it. */
export const PLAYER_FILES = [
  { source: 'players.js', copy: join(ROOT, 'docs', 'javascripts', 'players.js') },
  { source: 'players.css', copy: join(ROOT, 'docs', 'stylesheets', 'players.css') },
];

const readJson = (name) => JSON.parse(readFileSync(join(HERE, name), 'utf8'));
// A "</script" inside the data would end the page's script element early.
const inline = (value) => JSON.stringify(value).replace(/<\/script/gi, '<\\/script');

const round2 = (x) => Math.round(x * 100) / 100;

const sources = new Map();
/** The lines of a file in the working tree, or undefined when it does not exist. */
const linesOf = (path) => {
  if (!sources.has(path)) {
    const file = join(ROOT, path);
    if (!existsSync(file)) return undefined;
    const lines = readFileSync(file, 'utf8').split('\n');
    if (lines.at(-1) === '') lines.pop();
    sources.set(path, lines);
  }
  return sources.get(path);
};

/** The line numbers (from 1) of the lines that contain the anchor; undefined when the file does not exist. */
export const anchorLines = (path, anchor) => {
  const lines = linesOf(path);
  if (!lines) return undefined;
  return lines.flatMap((text, i) => (text.includes(anchor) ? [i + 1] : []));
};

/** Resolves one citation to its line and a short excerpt; throws a message that names the citation when it fails. */
const resolve = (owner, citation) => {
  const { path, anchor, role } = citation;
  const where = `code path map: ${owner} cites ${path}`;
  const found = anchorLines(path, anchor);
  if (!found)
    throw new Error(
      `${where}, but that file does not exist. Fix the path in scripts/repo-explorer/code-path-map.json.`,
    );
  if (found.length !== 1) {
    const how = found.length === 0 ? 'matches no line' : `matches ${found.length} lines (${found.join(', ')})`;
    throw new Error(
      `${where}, and the anchor ${JSON.stringify(anchor)} ${how}. Use a string that occurs on exactly 1 line.`,
    );
  }
  const lines = linesOf(path);
  const line = found[0];
  const excerpt = [];
  for (let i = Math.max(0, line - 3); i < Math.min(lines.length, line + 9); i++)
    excerpt.push(`${String(i + 1).padStart(4)}  ${lines[i]}`);
  return { path, line, role, excerpt: excerpt.join('\n') };
};

/** The data the Code path map tab embeds: the hand-written fields, the resolved citations and the layout worked out from the graph. */
const buildCodePathData = () => {
  const raw = readJson('code-path-map.json');
  const nodes = raw.nodes.map((n) => {
    const citations = n.citations.map((c) => resolve(n.id, c));
    const files = [...new Set(citations.map((c) => c.path))];
    const loc = files.reduce((sum, f) => sum + linesOf(f).length, 0);
    return {
      id: n.id,
      name: n.name,
      kind: n.kind,
      layer: n.layer,
      responsibility: n.responsibility,
      citations,
      lane: n.lane,
      views: n.views,
      loc,
      files: files.length,
      height: round2(28 + Math.log2(loc + 1) * 6),
      footprint: round2(0.55 + Math.min(0.25, files.length * 0.05)),
    };
  });
  const edges = raw.edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    channel: e.channel,
    payload: e.payload,
    citations: e.citations.map((c) => resolve(e.id, c)),
    views: e.views,
    detail: e.detail,
    wiring: e.wiring,
  }));
  // Grid depth: the longest path from an entrypoint over the whole directed graph, wiring links included.
  const depth = Object.fromEntries(nodes.map((n) => [n.id, 0]));
  const indegree = Object.fromEntries(nodes.map((n) => [n.id, 0]));
  for (const e of edges) {
    if (!(e.source in indegree) || !(e.target in indegree))
      throw new Error(`code path map: edge ${e.id} names a source or target that is not a node.`);
    indegree[e.target]++;
  }
  const ready = Object.keys(indegree).filter((id) => indegree[id] === 0);
  let seen = 0;
  while (ready.length > 0) {
    const a = ready.shift();
    seen++;
    for (const e of edges.filter((x) => x.source === a)) {
      depth[e.target] = Math.max(depth[e.target], depth[a] + 1);
      if (--indegree[e.target] === 0) ready.push(e.target);
    }
  }
  if (seen !== nodes.length)
    throw new Error('code path map: the connections in scripts/repo-explorer/code-path-map.json contain a cycle.');
  for (const n of nodes) {
    n.depth = depth[n.id];
    n.gx = -2 * n.depth + 2 * n.lane;
    n.gy = -2 * n.depth - 2 * n.lane;
  }
  const entry = nodes.find((n) => n.kind === 'entrypoint' && n.depth !== 0);
  if (entry)
    throw new Error(
      `code path map: the entrypoint ${entry.id} has a connection into it; entrypoints must start the graph.`,
    );
  if (new Set(nodes.map((n) => `${n.gx},${n.gy}`)).size !== nodes.length)
    throw new Error(
      'code path map: 2 parts share a grid position; change a lane in scripts/repo-explorer/code-path-map.json.',
    );
  return { nodes, edges };
};

/** The page text. */
export const buildExplorer = () => {
  const code = buildCodePathData();
  const values = {
    MAP_DATA: inline(readJson('map.json')),
    CODE_PATH_DATA: inline(code),
    CODE_PATH_NODES: String(code.nodes.length),
    CODE_PATH_EDGES: String(code.edges.length),
  };
  // 1 pass over the template, so text inside inserted data is never read as a placeholder,
  // and a replacer function, so a "$" in that text is not read as a replacement pattern.
  return readFileSync(join(HERE, 'template.html'), 'utf8').replace(
    /__(MAP_DATA|CODE_PATH_DATA|CODE_PATH_NODES|CODE_PATH_EDGES)__/g,
    (_, key) => values[key],
  );
};

/** The text of a player file's copy: the source, under a line that names it. */
export const buildPlayerFile = (source) => {
  return `/* Generated from scripts/repo-explorer/${source} by scripts/repo-explorer/build.mjs. Edit that file, then run the build. */\n${readFileSync(join(HERE, source), 'utf8')}`;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(PAGE, buildExplorer());
  console.log(`wrote ${PAGE}`);
  for (const { source, copy } of PLAYER_FILES) {
    writeFileSync(copy, buildPlayerFile(source));
    console.log(`wrote ${copy}`);
  }
}
