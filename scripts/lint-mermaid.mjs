#!/usr/bin/env node
// Guards the docs' Mermaid diagrams against known silent syntax faults.
//
// Why this exists: Mermaid treats `;` as a statement separator, so a semicolon inside a
// sequence-diagram message or a node label throws a parse error, and mermaid.run() halts
// the whole batch on the first error - leaving that diagram AND every one after it as raw
// source. It fails the same way in GitHub, Cursor, and Zensical, and the failure is silent
// (no build error), so it is easy to reintroduce. This check makes it a red checkpoint.
//
// Scans every ```mermaid fenced block under docs/ and fails on a semicolon in a content
// line. Runs with zero dependencies (Node built-ins only).
//
// It checks 1 failure class only. Another Mermaid syntax error (an unbalanced alt/end, a bad
// arrow, a misspelled diagram type) passes the build and shows raw source, and `pnpm run check`
// does not catch it. To check by hand: `zensical build` puts a bundled Mermaid at
// `site/javascripts/mermaid.min.js`; open any built docs page, then run `await mermaid.parse(src)`
// on each fenced block.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const DOCS_DIR = 'docs';
const FENCE_OPEN = /^\s*```mermaid\s*$/;
const FENCE_CLOSE = /^\s*```\s*$/;

/** Recursively collect every .md file under a directory. */
const markdownFiles = (dir) => {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...markdownFiles(full));
    else if (entry.endsWith('.md')) out.push(full);
  }
  return out;
};

const findings = [];
for (const file of markdownFiles(DOCS_DIR)) {
  const lines = readFileSync(file, 'utf8').split('\n');
  let inBlock = false;
  lines.forEach((line, i) => {
    if (!inBlock && FENCE_OPEN.test(line)) {
      inBlock = true;
      return;
    }
    if (inBlock && FENCE_CLOSE.test(line)) {
      inBlock = false;
      return;
    }
    if (inBlock && line.includes(';')) {
      findings.push({ file: relative('.', file), line: i + 1, text: line.trim() });
    }
  });
}

if (findings.length > 0) {
  console.error('Mermaid lint: found semicolon(s) inside mermaid block(s).');
  console.error('Mermaid reads `;` as a statement separator - replace it (for example with a comma or a hyphen).\n');
  for (const f of findings) console.error(`  ${f.file}:${f.line}: ${f.text}`);
  console.error(`\n${findings.length} issue(s).`);
  process.exit(1);
}

console.log('Mermaid lint: OK (no semicolons inside mermaid blocks).');
