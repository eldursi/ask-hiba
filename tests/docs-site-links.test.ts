// Every page of the docs site is in the menu and on the docs home, and no page is an orphan: each page has
// at least 1 link from another page besides the menu and the docs home. A new page that is not linked
// fails here. `zensical build --strict` checks that links resolve; this checks that pages are linked.
// It reads the source text because the menu and the links have no runtime form outside the site build.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LIVE_DOCS, readDoc } from './support/live-docs.js';
import { REPO, repoPath, walkFiles } from './support/repo.js';

const DOCS = repoPath('docs');
/** Folders under docs/ that hold assets, not pages. */
const NOT_PAGES = ['assets/', 'javascripts/', 'stylesheets/'];
const HOME = 'index.md';

/** Every page under docs/, relative to docs/. */
const pages = walkFiles(DOCS, (name) => name.endsWith('.md') || name.endsWith('.html'))
  .map((full) => relative(DOCS, full).split('\\').join('/'))
  .filter((page) => !NOT_PAGES.some((folder) => page.startsWith(folder)));

/** The pages named in the `nav` block of mkdocs.yml. A line-scan: no YAML parser is a declared dependency. */
const navPages = (): Set<string> => {
  const lines = readFileSync(repoPath('mkdocs.yml'), 'utf8').split('\n');
  const start = lines.findIndex((line) => line === 'nav:');
  const end = lines.findIndex((line, i) => i > start && /^\S/.test(line));
  return new Set(lines.slice(start + 1, end).flatMap((line) => /:\s*(\S+\.(?:md|html))\s*$/.exec(line)?.[1] ?? []));
};

/** Link targets in a file: Markdown inline links, reference definitions and HTML href attributes. */
const linkTargets = (text: string): string[] => [
  ...[...text.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]!),
  ...[...text.matchAll(/^\s*\[[^\]]+\]:\s*(\S+)/gm)].map((m) => m[1]!),
  ...[...text.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!),
];

/**
 * The docs pages that a file links to, relative to docs/. A link is resolved from the file's own folder.
 * A page that includes a repo file (`--8<-- "GLOSSARY.md"`) also links to what that file links to.
 */
const linksFrom = (page: string): Set<string> => {
  const sources = [join(DOCS, page)];
  const text = readFileSync(sources[0]!, 'utf8');
  // A snippet can name a line range after the path (`AGENTS.md:3:`); the file is the part before it.
  for (const [, included] of text.matchAll(/^--8<-- "([^":]+)(?::\d*)*"/gm)) sources.push(join(REPO, included!));
  const out = new Set<string>();
  for (const source of sources) {
    for (const target of linkTargets(readFileSync(source, 'utf8'))) {
      if (/^[a-z]+:/i.test(target) || target.startsWith('#')) continue;
      const path = target.split('#')[0]!;
      const resolved = relative(DOCS, normalize(join(dirname(source), path)))
        .split('\\')
        .join('/');
      const asPage =
        resolved.endsWith('.html') && existsSync(join(DOCS, resolved.replace(/\.html$/, '.md')))
          ? resolved.replace(/\.html$/, '.md')
          : resolved;
      if (pages.includes(asPage) && asPage !== page) out.add(asPage);
    }
  }
  return out;
};

describe('the docs site links every page', () => {
  it('finds the pages and the menu (a scan that finds nothing would pass silently)', () => {
    expect(pages.length).toBeGreaterThan(40);
    expect(navPages().size).toBeGreaterThan(40);
  });

  it('every page is in the mkdocs.yml menu (add it to nav)', () => {
    const nav = navPages();
    expect(pages.filter((page) => !nav.has(page))).toEqual([]);
  });

  it('every menu entry is a page that exists', () => {
    expect([...navPages()].filter((page) => !pages.includes(page))).toEqual([]);
  });

  it('every page is linked from the docs home (add a row to its section in docs/index.md)', () => {
    const home = linksFrom(HOME);
    // The ADRs are listed on the ADR index, which the docs home links.
    expect(
      pages.filter(
        (page) => page !== HOME && !page.startsWith('adr/0') && page !== 'adr/template.md' && !home.has(page),
      ),
    ).toEqual([]);
  });

  it('every page has a link from another page besides the menu and the docs home (link it from a related page)', () => {
    const inbound = new Set(pages.filter((page) => page !== HOME).flatMap((page) => [...linksFrom(page)]));
    expect(pages.filter((page) => page !== HOME && !inbound.has(page))).toEqual([]);
  });
});

/** GitHub/Markdown heading slug, matching standard Markdown anchor generation. */
const slugify = (heading: string): string =>
  heading
    .toLowerCase()
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');

const headingSlugs = (filePath: string): Set<string> => {
  const counts = new Map<string, number>();
  const out = new Set<string>();
  let inFence = false;
  for (const line of readFileSync(filePath, 'utf8').split('\n')) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    for (const [, id] of line.matchAll(/<a\s+id="([^"]+)"\s*>/g)) out.add(id!.toLowerCase());
    const m = /^#{1,6}\s+(.+?)\s*$/.exec(line);
    if (!m) continue;
    const base = slugify(m[1]!);
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    out.add(seen === 0 ? base : `${base}-${seen}`);
  }
  return out;
};

const pageAnchors = (page: string): Set<string> => {
  const full = join(DOCS, page);
  const sources = [full];
  const raw = readFileSync(full, 'utf8');
  for (const [, included] of raw.matchAll(/^--8<-- "([^":]+)(?::\d*)*"/gm)) sources.push(join(REPO, included!));
  const counts = new Map<string, number>();
  const out = new Set<string>();
  for (const src of sources) {
    let inFence = false;
    for (const line of readFileSync(src, 'utf8').split('\n')) {
      if (/^\s*```/.test(line)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      for (const [, id] of line.matchAll(/<a\s+id="([^"]+)"\s*>/g)) out.add(id!.toLowerCase());
      const m = /^#{1,6}\s+(.+?)\s*$/.exec(line);
      if (!m) continue;
      const base = slugify(m[1]!);
      const seen = counts.get(base) ?? 0;
      counts.set(base, seen + 1);
      out.add(seen === 0 ? base : `${base}-${seen}`);
    }
  }
  return out;
};

describe('published docs URLs and anchors stay stable (tests/fixtures/docs-url-manifest.json)', () => {
  const manifest = JSON.parse(readFileSync(repoPath('tests/fixtures/docs-url-manifest.json'), 'utf8')) as Record<
    string,
    string[]
  >;

  it('tracks every current docs page in the URL manifest', () => {
    const untracked = pages.filter((p) => !(p in manifest));
    expect(untracked, 'Add new docs pages to tests/fixtures/docs-url-manifest.json').toEqual([]);
  });

  it('keeps every previously published page and anchor reachable (use <a id="..."> when renaming a heading)', () => {
    const missingPages = Object.keys(manifest).filter((p) => !pages.includes(p));
    const missingAnchors: string[] = [];
    for (const [page, expectedAnchors] of Object.entries(manifest)) {
      if (!pages.includes(page) || !page.endsWith('.md')) continue;
      const live = pageAnchors(page);
      for (const anchor of expectedAnchors) {
        if (!live.has(anchor)) missingAnchors.push(`${page}#${anchor}`);
      }
    }
    expect(
      { missingPages, missingAnchors },
      'Preserve removed headings with <a id="..."> compatibility anchors or intentionally update tests/fixtures/docs-url-manifest.json',
    ).toEqual({
      missingPages: [],
      missingAnchors: [],
    });
  });
});

describe('non-docs Markdown files have no broken relative links', () => {
  // Zensical checks links inside docs/; this covers root and per-area Markdown files outside docs/.
  const nonDocsMarkdown = LIVE_DOCS.filter(
    (rel) =>
      !rel.startsWith('docs/') &&
      !rel.startsWith('sample-corpus/') &&
      !rel.startsWith('sample-confluence/') &&
      !rel.startsWith('presentation/'),
  );

  it('finds root and per-area Markdown files to check', () => {
    expect(nonDocsMarkdown).toContain('README.md');
    expect(nonDocsMarkdown).toContain('AGENTS.md');
    expect(nonDocsMarkdown).toContain('DEPLOYER.md');
  });

  it('every relative link and Markdown heading anchor resolves to an existing file', () => {
    const broken: string[] = [];
    for (const rel of nonDocsMarkdown) {
      const full = repoPath(rel);
      const text = readDoc(rel);
      for (const target of linkTargets(text)) {
        if (/^[a-z]+:/i.test(target) || target.startsWith('/')) continue;
        if (target.startsWith('#')) {
          const anchor = target.slice(1);
          if (anchor && !headingSlugs(full).has(anchor.toLowerCase())) {
            broken.push(`${rel} -> ${target} (heading #${anchor} not found)`);
          }
          continue;
        }
        const [rawPath, anchor] = target.split('#');
        const resolved = normalize(join(dirname(full), rawPath!));
        if (!existsSync(resolved)) {
          broken.push(`${rel} -> ${target} (file missing)`);
          continue;
        }
        if (anchor && resolved.endsWith('.md')) {
          const slugs = headingSlugs(resolved);
          if (!slugs.has(anchor.toLowerCase())) {
            broken.push(`${rel} -> ${target} (heading #${anchor} not found)`);
          }
        }
      }
    }
    expect(broken).toEqual([]);
  });
});
