// Brings scripts/repo-explorer/map.json in line with the files git tracks, then rebuilds the explorer page.
// It adds an entry for each tracked file that has none, removes entries for paths git does not track,
// and lists the entries that still have the placeholder summary. The pre-commit hook runs it.
// Run: pnpm run explorer
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildExplorer, PAGE } from './build.mjs';
import { NO_ENTRY, readMap, readText, TODO_SUMMARY, todoSummaries, trackedFiles } from './check.mjs';

const MAP = join(import.meta.dirname, 'map.json');
const LINE_WIDTH = 120;

/** map.json in the format Biome writes: 2-space JSON where a "key" list stays on 1 line when it fits in 120 columns. */
export const serialise = (entries) =>
  `${JSON.stringify(entries, null, 2).replace(/^( {4}"key": )\[\n((?: {6}.*\n)*?) {4}\]/gm, (block, prefix, body) => {
    const line = `${prefix}[${body
      .trim()
      .split(/,\n\s*/)
      .join(', ')}]`;
    return line.length <= LINE_WIDTH ? line : block;
  })}\n`;

const cap = (text) => {
  const sentence = text.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? text;
  return sentence.length <= 160 ? sentence : `${sentence.slice(0, 157).replace(/\s+\S*$/, '')}...`;
};

/** The first sentence of the first comment of a file (// or /* or # or <!--), or the first heading of a Markdown file. Empty when there is none. */
export const leadingSummary = (path, text) => {
  const lines = text.replace(/^#!.*\n/, '').split('\n');
  if (path.endsWith('.md')) {
    const line = lines.find((l) => l.trim());
    return line ? cap(line.replace(/^#+\s*/, '').trim()) : '';
  }
  const first = lines.findIndex((l) => l.trim());
  if (first < 0) return '';
  const start = lines[first].trim();
  let words;
  if (/^(\/\/|#)/.test(start)) {
    const marker = start.startsWith('//') ? '//' : '#';
    const block = [];
    for (const l of lines.slice(first)) {
      if (!l.trim().startsWith(marker)) break;
      block.push(l.trim().slice(marker.length).trim());
    }
    words = block.join(' ');
  } else if (/^(\/\*|<!--)/.test(start)) {
    const close = start.startsWith('/*') ? '*/' : '-->';
    const body = lines.slice(first).join('\n');
    words = body
      .slice(0, body.indexOf(close) < 0 ? undefined : body.indexOf(close))
      .replace(/^(\/\*+|<!--)/, '')
      .split('\n')
      .map((l) => l.replace(/^\s*\*+\s?/, '').trim())
      .join(' ');
  } else return '';
  return cap(words.trim());
};

const dirsOf = (path) => {
  const parts = path.replace(/\/$/, '').split('/').slice(0, -1);
  return parts.map((_, i) => `${parts.slice(0, i + 1).join('/')}/`);
};

/**
 * Adds an entry for each file without one (next to its siblings, after the last entry under the same folder) and a
 * folder entry for each new folder, and removes entries for paths that are not tracked. Pure: files come in as a list
 * and readFile(path) returns the text or null.
 */
export const syncMap = (entries, files, readFile) => {
  const keep = (e) => (e.type === 'folder' ? files.some((f) => f.startsWith(e.path)) : files.includes(e.path));
  const removed = entries.filter((e) => !keep(e)).map((e) => e.path);
  const out = entries.filter(keep);
  const added = [];
  const listed = new Set(out.map((e) => e.path));
  for (const f of files.filter((f) => !listed.has(f) && !NO_ENTRY.some((re) => re.test(f))).sort()) {
    const newEntries = [];
    for (const d of dirsOf(f)) if (!listed.has(d) && !out.some((e) => e.path.startsWith(d))) newEntries.push(d);
    newEntries.push(f);
    for (const p of newEntries) {
      const folder = p.endsWith('/');
      const summary = folder ? '' : leadingSummary(p, readFile(p) ?? '');
      const entry = {
        path: p,
        type: folder ? 'folder' : 'file',
        summary: summary || TODO_SUMMARY,
        details: '',
        key: [],
      };
      const parent = dirsOf(p).at(-1);
      let at = out.length;
      if (parent) {
        const last = out.findLastIndex((e) => e.path.startsWith(parent));
        if (last >= 0) at = last + 1;
      }
      out.splice(at, 0, entry);
      listed.add(p);
      added.push(p);
    }
  }
  return { entries: out, added, removed };
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { entries, added, removed } = syncMap(readMap(), trackedFiles(), readText);
  writeFileSync(MAP, serialise(entries));
  writeFileSync(PAGE, buildExplorer());
  for (const p of added) console.log(`added ${p}`);
  for (const p of removed) console.log(`removed ${p}`);
  console.log(`Repo explorer synced: ${added.length} added, ${removed.length} removed, page rebuilt.`);
  const todo = todoSummaries(entries);
  if (todo.length)
    console.warn(
      `Warning: ${todo.length} entries in scripts/repo-explorer/map.json still say "${TODO_SUMMARY}". Replace the summary, details and key of:\n${todo.map((p) => `  - ${p}`).join('\n')}`,
    );
}
