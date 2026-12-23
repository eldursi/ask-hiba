// The custom docs CSS matches the markup the pages actually emit, and inline code can wrap without
// forcing table or viewport overflow. Reads source text because CSS selectors and Markdown wrappers
// have no runtime form outside the site build.
import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readDoc } from './support/live-docs.js';
import { repoPath } from './support/repo.js';

const extraCss = () => readDoc('docs/stylesheets/extra.css');

it('keeps the roof wordmark in Dunelm green in both themes', () => {
  const logo = readDoc('docs/assets/logo.svg');
  expect(logo).toContain('fill="#3f9e46"');
  expect(logo).toContain('stroke="#3f9e46"');
  expect(extraCss()).not.toMatch(/\.md-logo img\s*\{[^}]*filter:/);
  expect(readDoc('scripts/repo-explorer/template.html')).not.toMatch(/\.brand img\s*\{[^}]*filter:/);
});

it('does not hide the home page navigation drawer below the desktop breakpoint', () => {
  // The theme emits a hidden sidebar on the home page and displays it as a drawer on mobile.
  // An unconditional display:none overrides that behaviour, leaving only the dimmed overlay.
  const css = extraCss();
  const [baseCss, desktopCss] = css.split('@media screen and (min-width: 76.25em)');
  expect(baseCss).not.toMatch(/\.md-sidebar--primary\[hidden\][^{]*\{\s*display:\s*none/);
  expect(desktopCss).toMatch(/\.md-sidebar--primary\[hidden\]\s*\{\s*display:\s*none/);
});

it('leaves hidden mobile header controls under the theme display rules', () => {
  const iconRule = extraCss().match(/\.md-header__button\.md-icon\s*\{([^}]+)\}/);
  expect(iconRule?.[1] ?? '').not.toMatch(/display:/);
});

it('lets the walkthrough layout override the theme visible-list display rule', () => {
  // The theme uses .md-typeset ol:not([hidden]); including ol gives our later rules equal specificity.
  const rules = [...extraCss().matchAll(/\.md-typeset ol\.hiba-question-steps\s*\{([^}]+)\}/g)].map((m) => m[1]!);
  expect(rules.some((rule) => rule.includes('display: flex'))).toBe(true);
  expect(rules.some((rule) => rule.includes('display: grid'))).toBe(true);
});

describe('home page role cards CSS matches docs/index.md', () => {
  it('keeps the full name, labelled static example and 6 task guides on the home page', () => {
    const index = readDoc('docs/index.md');

    expect(index).toContain('# Home of Intelligent Business Answers (HIBA)');
    expect(index).toContain('class="hiba-answer-example"');
    expect(index).toContain('Illustrative');
    expect(index).toContain('[1] Release guide</a>');
    expect(index).not.toMatch(/<(?:input|form|textarea)\b/);
    const cards = index.split('<div class="hiba-role-cards" markdown>')[1]!.split('</div>')[0]!;
    expect(cards.match(/^\| <svg /gm)).toHaveLength(6);
    for (const target of [
      'system/journey-employee.md',
      'system/journey-content-owner.md',
      'system/status-and-risks.md',
      'RUNBOOK.md',
      'developer-getting-started.md',
      'deployer-guide.md',
    ]) {
      expect(cards).toContain(`](${target})`);
    }
    expect(index).toContain('??? note "Every page, by menu section"');
  });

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
  });
});

describe('inline code wrapping prevents table and viewport overflow', () => {
  it('allows prose inline code to break words when needed and table cell code to break anywhere', () => {
    const css = extraCss();

    const codeRule = css.match(/\.md-typeset code,\s*\.md-typeset kbd\s*\{([^}]+)\}/);
    expect(codeRule, 'missing .md-typeset code rule').not.toBeNull();
    expect(codeRule![1]).toContain('white-space: normal');
    expect(codeRule![1]).toContain('overflow-wrap: break-word');

    const tableCodeRule = css.match(/\.md-typeset table:not\(\[class\]\) :is\(td, th\) code\s*\{([^}]+)\}/);
    expect(tableCodeRule, 'missing table cell inline code rule').not.toBeNull();
    expect(tableCodeRule![1]).toContain('overflow-wrap: anywhere');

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
