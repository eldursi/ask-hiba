// The custom docs CSS matches the markup the pages actually emit, and inline code can wrap without
// forcing table or viewport overflow. Reads source text because CSS selectors and Markdown wrappers
// have no runtime form outside the site build.
import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readDoc } from './support/live-docs.js';
import { repoPath } from './support/repo.js';

const extraCss = () => readDoc('docs/stylesheets/extra.css');

it('uses the green wordmark in the header without replacing the favicon', () => {
  expect(readDoc('mkdocs.yml')).toContain('logo: assets/wordmark.svg');
  expect(readDoc('mkdocs.yml')).toContain('favicon: assets/favicon-32.png');
  expect(readDoc('docs/assets/wordmark.svg')).toContain('#3f9e46');
});

describe('home page role cards CSS matches docs/index.md', () => {
  it('wraps the role table in .hiba-role-cards with md_in_html enabled and no stale #who-are-you selector', () => {
    const index = readDoc('docs/index.md');
    const mkdocs = readDoc('mkdocs.yml');
    const css = extraCss();

    expect(mkdocs).toMatch(/^\s*-\s+md_in_html\s*$/m);
    expect(index).toMatch(/^hide:\s*\n\s*-\s+navigation\b/m);
    expect(index).toMatch(/^\s*-\s+toc\b/m);
    expect(index).toContain('<div class="hiba-home" markdown>');
    expect(index).toContain('<div class="hiba-role-cards" markdown>');
    expect(css).toContain('.md-tabs__list');
    expect(css).toContain('justify-content: center');
    expect(css).toContain('.md-typeset .hiba-bento');
    expect(css).toContain('.md-typeset .hiba-role-cards .md-typeset__scrollwrap');
    expect(css).toContain('.md-typeset .hiba-role-cards table:not([class]) td');
    expect(css).toContain('.md-typeset .hiba-role-cards table:not([class]) tbody tr:hover');
    expect(css).not.toContain('#who-are-you');
    expect(index).toContain('<figure class="hiba-home-shot">');
    expect(index).toContain('assets/chat-messages/answer-crop.png');
    expect(css).toMatch(
      /@media \(max-width: 44\.9375em\)\s*\{[^}]*\.md-typeset \.hiba-home-shot\s*\{\s*display:\s*none/,
    );
  });

  it('keeps the primary sidebar available as the menu drawer on the home page below desktop width', () => {
    // Below 76.25em the primary sidebar is the menu drawer. Hiding it on the home page
    // without the desktop media query opens an empty drawer.
    expect(extraCss()).not.toContain('.md-main__inner:has(.hiba-home) > .md-sidebar--primary[hidden]');
  });
});

describe('inline code wrapping prevents table and viewport overflow', () => {
  it('lets inline code break words when needed and wide tables scroll inside their wrapper', () => {
    const css = extraCss();

    const codeRule = css.match(/\.md-typeset code,\s*\.md-typeset kbd\s*\{([^}]+)\}/);
    expect(codeRule, 'missing .md-typeset code rule').not.toBeNull();
    expect(codeRule![1]).toContain('white-space: normal');
    expect(codeRule![1]).toContain('overflow-wrap: break-word');

    const tableCodeRule = css.match(/\.md-typeset table:not\(\[class\]\) :is\(td, th\) code\s*\{([^}]+)\}/);
    expect(tableCodeRule, 'missing table cell inline code rule').not.toBeNull();
    // A name in a cell breaks only between words; a table too wide for the column scrolls in its wrapper.
    expect(tableCodeRule![1]).toContain('overflow-wrap: break-word');
    // Every rule for the wrapper counts: a later rule with another overflow-x would win.
    const wrapRules = [...css.matchAll(/(?:^|\})\s*\.md-typeset \.md-typeset__table\s*\{([^}]+)\}/g)].map((m) => m[1]);
    expect(wrapRules.length, 'missing table scroll wrapper rule').toBeGreaterThan(0);
    const overflows = wrapRules.flatMap((body) =>
      [...body.matchAll(/overflow-x:\s*([^;]+);/g)].map((m) => m[1].trim()),
    );
    expect(overflows).toContain('auto');
    expect(overflows.every((value) => value === 'auto')).toBe(true);
    // The scroll wrapper around the table box must not clip it either.
    const outerRules = [...css.matchAll(/(?:^|\}|\*\/)\s*\.md-typeset \.md-typeset__scrollwrap\s*\{([^}]+)\}/g)].map(
      (m) => m[1],
    );
    expect(outerRules.length, 'missing scroll wrapper rule').toBeGreaterThan(0);
    const outerOverflows = outerRules.flatMap((body) =>
      [...body.matchAll(/overflow(?:-x)?:\s*([^;]+);/g)].map((m) => m[1].trim()),
    );
    expect(outerOverflows.filter((value) => value === 'hidden' || value === 'clip')).toEqual([]);

    const preCodeRule = css.match(/\.md-typeset pre > code\s*\{([^}]+)\}/);
    expect(preCodeRule, 'missing pre > code rule').not.toBeNull();
    expect(preCodeRule![1]).toContain('white-space: pre');
  });
});

describe('vendored web fonts are used', () => {
  it('declares only font families referenced in docs styles, with matching .woff2 files', () => {
    const fontsCss = readDoc('docs/stylesheets/fonts.css');
    const styles = [
      readDoc('docs/stylesheets/extra.css'),
      readDoc('docs/stylesheets/players.css'),
      readDoc('scripts/repo-explorer/template.html'),
    ].join('\n');

    const declaredFamilies = [...new Set([...fontsCss.matchAll(/font-family:\s*'([^']+)'/g)].map((m) => m[1]!))];
    expect(declaredFamilies.length).toBeGreaterThan(0);
    expect(declaredFamilies.filter((family) => !styles.includes(family))).toEqual([]);

    const declaredFiles = new Set([...fontsCss.matchAll(/url\('fonts\/([^']+)'\)/g)].map((m) => m[1]!));
    const diskFiles = readdirSync(repoPath('docs/stylesheets/fonts'))
      .filter((f) => f.endsWith('.woff2'))
      .sort();
    expect(diskFiles).toEqual([...declaredFiles].sort());
  });
});
