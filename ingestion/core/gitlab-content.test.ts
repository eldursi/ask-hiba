// GitLab content: normalization, front matter, identifiers, keys and the
// metadata file. Also `titleFor` and `inScope`.
import { describe, expect, it } from 'vitest';
import { contentSha, trimText, trimTextEnd } from './formats.js';
import { metadataKey } from './state.js';
import {
  buildMetadata,
  cleanMarkdown,
  inScope,
  normalize,
  parseFrontMatter,
  parseIdentifiers,
  titleFor,
  type SourceDoc,
} from './gitlab-content.js';

const sourceDoc = (content: string): SourceDoc => ({
  path: 'p.md',
  repo: 'r',
  commitSha: 'sha',
  content,
  url: 'http://u',
  title: 'Title',
});

describe('normalize and SHA', () => {
  it('crlf and trailing whitespace do not change sha', () => {
    // Cosmetic differences give the SAME body SHA, or the KB re-embeds for nothing.
    const a = cleanMarkdown('# Title\r\nhello world  \r\n\r\n\r\n');
    const b = cleanMarkdown('# Title\nhello world\n');
    expect(contentSha(a)).toBe(contentSha(b));
  });

  it('real content change changes sha', () => {
    expect(contentSha(cleanMarkdown('hello'))).not.toBe(contentSha(cleanMarkdown('hello!')));
  });

  it('empty body normalizes to empty', () => {
    expect(normalize('\n\n  \n')).toBe('');
  });
});

describe('front matter', () => {
  it('parses title and strips block from body', () => {
    const { meta, body } = parseFrontMatter('---\ntitle: Deploy Runbook\n---\n# Deploy\nsteps');
    expect(meta.get('title')).toBe('Deploy Runbook');
    expect(body.startsWith('# Deploy')).toBe(true);
    expect(body).not.toContain('title:');
  });

  it('no front matter returns body unchanged', () => {
    const { meta, body } = parseFrontMatter('# Just a doc\ntext');
    expect(meta).toEqual(new Map());
    expect(body).toBe('# Just a doc\ntext');
  });

  it('unterminated fence is treated as body', () => {
    const md = '---\ntitle: x\n# no closing fence';
    const { meta, body } = parseFrontMatter(md);
    expect(meta).toEqual(new Map());
    expect(body).toBe(md);
  });

  it('crlf front matter is parsed', () => {
    const { meta, body } = parseFrontMatter('---\r\ntitle: X\r\n---\r\n# body');
    expect(meta.get('title')).toBe('X');
    expect(body).toBe('# body');
  });

  it('bom front matter is parsed', () => {
    expect(parseFrontMatter('﻿---\ntitle: Y\n---\nbody').meta.get('title')).toBe('Y');
  });

  it('horizontal rule in body is not a false fence', () => {
    // A '---' line inside the body is not the closing fence (exact-line match).
    const { meta, body } = parseFrontMatter('---\ntitle: Z\n---\nintro\n---\nmore');
    expect(meta.get('title')).toBe('Z');
    expect(body).toContain('more');
  });

  it('front matter excluded from body sha', () => {
    // A title-only change does NOT change the body SHA: front matter is not embedded content.
    expect(contentSha(cleanMarkdown('---\ntitle: A\n---\nbody'))).toBe(
      contentSha(cleanMarkdown('---\ntitle: B\n---\nbody')),
    );
  });

  it('a front matter key named like an object property is plain data', () => {
    const { meta } = parseFrontMatter('---\n__proto__: x\nconstructor: y\n---\nbody');
    expect(meta.get('__proto__')).toBe('x');
    expect(meta.get('constructor')).toBe('y');
  });
});

describe('identifiers', () => {
  it('parses known kinds and drops unknown', () => {
    expect(parseIdentifiers('service-repo:payments, route:/checkout, bogus:thing')).toEqual([
      { kind: 'service-repo', value: 'payments' },
      { kind: 'route', value: '/checkout' },
    ]);
  });

  it('dedupes preserving order', () => {
    expect(parseIdentifiers('jira-key:ABC-1, jira-key:ABC-1, feature-flag:new')).toEqual([
      { kind: 'jira-key', value: 'ABC-1' },
      { kind: 'feature-flag', value: 'new' },
    ]);
  });
});

describe('keys and metadata', () => {
  it('metadata file key is the object key plus .metadata.json', () => {
    expect(metadataKey('gitlab/a.md')).toBe('gitlab/a.md.metadata.json');
  });

  it('metadata file uses the typed attribute form', () => {
    // The typed metadataAttributes form the managed S3 connector requires (not a flat map).
    expect(buildMetadata(sourceDoc('x'), 1793491200)).toContain(
      '"source":{"value":{"stringValue":"gitlab","type":"STRING"}}',
    );
  });
});

// The title and the files the importer reads.
describe('title and scope', () => {
  it.each(['```', '~~~'])('keeps a %s fence with trailing text inside the code block', (fence) => {
    const body = [fence, '# hidden', `${fence}md`, '# still code', fence, '# Actual'].join('\n');
    expect(titleFor(new Map(), body, 'README.md')).toBe('Actual');
  });

  it.each(['```', '~~~'])('accepts a longer %s closing fence with trailing spaces and tabs', (fence) => {
    const body = [`${fence}md`, '# hidden', `  ${fence}${fence[0]} \t`, '# Actual'].join('\n');
    expect(titleFor(new Map(), body, 'README.md')).toBe('Actual');
  });

  it('the title is the front matter title then the first heading then the file name', () => {
    expect(titleFor(new Map([['title', 'Front']]), '# Heading', 'docs/a.md')).toBe('Front');
    expect(titleFor(new Map(), 'intro\r\n# Heading  \nmore', 'docs/a.md')).toBe('Heading');
    expect(titleFor(new Map(), '## Not level 1', 'docs/a.md')).toBe('a.md');
    // A `# ` line inside a fenced code block (a shell comment) is code, not the title.
    expect(titleFor(new Map(), '```sh\n# restart the pod\nkubectl rollout\n```\n# Real title', 'docs/a.md')).toBe(
      'Real title',
    );
    expect(titleFor(new Map(), '~~~\n# only code\n~~~\n', 'docs/a.md')).toBe('a.md');
    expect(titleFor(new Map(), '```\n# never closed', 'docs/a.md')).toBe('a.md');
  });

  it('only markdown files are in scope', () => {
    expect(inScope('docs/A.MD')).toBe(true);
    expect(inScope('docs/a.txt')).toBe(false);
  });
});

// Freshness metadata: deprecated (always present) and the commit date.
describe('FreshnessMetadata', () => {
  it('metadata file always carries deprecated false', () => {
    expect(buildMetadata(sourceDoc('no front matter'), 1793491200)).toContain(
      '"deprecated":{"value":{"booleanValue":false,"type":"BOOLEAN"}}',
    );
  });

  it('front matter deprecated true flows into metadata file', () => {
    expect(buildMetadata(sourceDoc('---\ndeprecated: true\n---\nbody'), 1793491200)).toContain(
      '"deprecated":{"value":{"booleanValue":true,"type":"BOOLEAN"}}',
    );
  });

  it('status deprecated also marks deprecated', () => {
    expect(buildMetadata(sourceDoc('---\nstatus: deprecated\n---\nbody'), 1793491200)).toContain('"booleanValue":true');
  });
});

// The whitespace and line-break sets of `trimText`, `trimTextEnd` and `splitTextLines` (`ingestion/core/formats.ts`).
// JS trim() differs: it also trims U+FEFF and keeps U+001C to U+001F and U+0085.
describe('whitespace rules', () => {
  it('normalize strips trailing whitespace per line, and keeps U+FEFF', () => {
    expect(normalize('line one\u0085\nline two\u3000\n\n')).toBe('line one\nline two\n');
    expect(normalize('a\ufeff\n')).toBe('a\ufeff\n');
    expect(normalize('x\u001c\n\u001f\n')).toBe('x\n');
    expect(normalize('keep\u200b\n')).toBe('keep\u200b\n');
  });

  it('front matter fences and values are stripped of whitespace', () => {
    expect(Object.fromEntries(parseFrontMatter('---\ndeprecated: true\u0085\n---\nbody').meta)).toEqual({
      deprecated: 'true',
    });
    expect(parseFrontMatter('---\u001c\ntitle: T\n---\nbody')).toMatchObject({ body: 'body' });
    expect(Object.fromEntries(parseFrontMatter('---\u001c\ntitle: T\n---\nbody').meta)).toEqual({ title: 'T' });
    expect(Object.fromEntries(parseFrontMatter('---\nstatus:\u3000deprecated\n---\n').meta)).toEqual({
      status: 'deprecated',
    });
    expect(Object.fromEntries(parseFrontMatter('---\ndeprecated: true\ufeff\n---\n').meta)).toEqual({
      deprecated: 'true\ufeff',
    });
  });

  it('deprecated: true followed by U+0085 is deprecated; followed by U+FEFF it is not', () => {
    const flag = (content: string): boolean =>
      JSON.parse(buildMetadata(sourceDoc(content), 1793491200)).metadataAttributes.deprecated.value.booleanValue;
    expect(flag('---\ndeprecated: true\u0085\n---\nbody')).toBe(true);
    expect(flag('---\nstatus:\u3000deprecated\n---\n')).toBe(true);
    expect(flag('---\ndeprecated: true\ufeff\n---\n')).toBe(false);
  });

  it('identifiers are stripped of whitespace', () => {
    expect(parseIdentifiers('route:/a\u0085, service-repo:\u2003x')).toEqual([
      { kind: 'route', value: '/a' },
      { kind: 'service-repo', value: 'x' },
    ]);
    expect(parseIdentifiers('\u001croute:/b')).toEqual([{ kind: 'route', value: '/b' }]);
  });

  it('the heading title splits lines at every line break and strips whitespace', () => {
    expect(titleFor(new Map(), '# Heading\u2028more', 'd/f.md')).toBe('Heading');
    expect(titleFor(new Map(), 'intro\u0085# Second\n', 'd/f.md')).toBe('Second');
    expect(titleFor(new Map(), '#\u00a0No\n# Yes \u0085\n', 'd/f.md')).toBe('Yes');
  });
});

// The trailing strip runs in linear time. An end-anchored regex such as `[ws]+$` tries every start in a
// long run inside a line, so 1 line `'a' + 80,000 spaces + 'b'` took seconds. The leading `a` keeps the leading strip from
// removing the run first.
// The test does not compare against a fixed time, which depends on machine load. It runs each function on a
// run of 250,000 and on a run 4 times as long, in the same process, and takes the fastest of 5 runs of each. Linear
// code takes about 4 times as long on the longer run and quadratic code about 16 times; the limit is 10 times.
// The baseline has a 2 ms floor, so a function that returns at once cannot fail on timer noise.
describe('Linear-time trailing strip', () => {
  const SHORT = 250_000;
  const GROWTH = 4;
  const MAX_RATIO = 10;
  const BASELINE_FLOOR_MS = 2;
  const fastestMs = (run: () => unknown): number => {
    let best = Infinity;
    for (let i = 0; i < 5; i += 1) {
      const start = performance.now();
      run();
      best = Math.min(best, performance.now() - start);
    }
    return best;
  };
  const runs = { spaces: ' ', newlines: '\n' };
  const functions = { normalize, trimText, trimTextEnd };
  for (const [name, unit] of Object.entries(runs)) {
    for (const [fn, f] of Object.entries(functions)) {
      it(`${fn} takes time in proportion to the length of ${name} between 2 letters`, () => {
        const input = (n: number): string => `a${unit.repeat(n)}b`;
        const short = input(SHORT);
        const long = input(SHORT * GROWTH);
        const base = Math.max(
          fastestMs(() => f(short)),
          BASELINE_FLOOR_MS,
        );
        expect(fastestMs(() => f(long))).toBeLessThan(base * MAX_RATIO);
      });
    }
  }
});
