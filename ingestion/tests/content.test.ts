// Twin of test_content.py. GitLab content: normalization, front matter, identifiers, keys and the
// metadata file (I1). Also `titleFor` and `inScope`, from gitlab_client.py.
import { describe, expect, it } from 'vitest';
import { contentSha, pyStrip, pyStripEnd } from '../core/formats.js';
import { metadataKey } from '../core/state.js';
import {
  buildMetadata, cleanMarkdown, inScope, normalize, parseFrontMatter, parseIdentifiers, titleFor,
  type SourceDoc,
} from '../core/gitlab-content.js';

const sourceDoc = (content: string): SourceDoc =>
  ({ path: 'p.md', repo: 'r', commitSha: 'sha', content, url: 'http://u', title: 'Title' });

describe('TestNormalizeAndSha', () => {
  it('crlf and trailing whitespace do not change sha', () => {
    // I1: cosmetic differences give the SAME body SHA, or the KB re-embeds for nothing.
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

describe('TestFrontMatter', () => {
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
    expect(contentSha(cleanMarkdown('---\ntitle: A\n---\nbody'))).toBe(contentSha(cleanMarkdown('---\ntitle: B\n---\nbody')));
  });

  it('a front matter key named like an object property is plain data', () => {
    const { meta } = parseFrontMatter('---\n__proto__: x\nconstructor: y\n---\nbody');
    expect(meta.get('__proto__')).toBe('x');
    expect(meta.get('constructor')).toBe('y');
  });
});

describe('TestIdentifiers', () => {
  it('parses known kinds and drops unknown', () => {
    expect(parseIdentifiers('service-repo:payments, route:/checkout, bogus:thing'))
      .toEqual([{ kind: 'service-repo', value: 'payments' }, { kind: 'route', value: '/checkout' }]);
  });

  it('dedupes preserving order', () => {
    expect(parseIdentifiers('jira-key:ABC-1, jira-key:ABC-1, feature-flag:new'))
      .toEqual([{ kind: 'jira-key', value: 'ABC-1' }, { kind: 'feature-flag', value: 'new' }]);
  });
});

describe('TestKeysAndMetadata', () => {
  it('metadata file key is the object key plus .metadata.json', () => {
    expect(metadataKey('gitlab/a.md')).toBe('gitlab/a.md.metadata.json');
  });

  it('metadata file uses the typed attribute form', () => {
    // The typed metadataAttributes form the managed S3 connector requires (not a flat map).
    expect(buildMetadata(sourceDoc('x'))).toContain('"source":{"value":{"stringValue":"gitlab","type":"STRING"}}');
  });
});

// From gitlab_client.py: the title and the files the importer reads.
describe('TestTitleAndScope', () => {
  it('the title is the front matter title then the first heading then the file name', () => {
    expect(titleFor(new Map([['title', 'Front']]), '# Heading', 'docs/a.md')).toBe('Front');
    expect(titleFor(new Map(), 'intro\r\n# Heading  \nmore', 'docs/a.md')).toBe('Heading');
    expect(titleFor(new Map(), '## Not level 1', 'docs/a.md')).toBe('a.md');
  });

  it('only markdown files are in scope', () => {
    expect(inScope('docs/A.MD')).toBe(true);
    expect(inScope('docs/a.txt')).toBe(false);
  });
});

// Freshness metadata: deprecated (always present) and modified_at (best effort).
describe('FreshnessMetadata', () => {
  it('metadata file always carries deprecated false', () => {
    expect(buildMetadata(sourceDoc('no front matter'))).toContain('"deprecated":{"value":{"booleanValue":false,"type":"BOOLEAN"}}');
  });

  it('front matter deprecated true flows into metadata file', () => {
    expect(buildMetadata(sourceDoc('---\ndeprecated: true\n---\nbody'))).toContain('"deprecated":{"value":{"booleanValue":true,"type":"BOOLEAN"}}');
  });

  it('status deprecated also marks deprecated', () => {
    expect(buildMetadata(sourceDoc('---\nstatus: deprecated\n---\nbody'))).toContain('"booleanValue":true');
  });

  it('front matter date becomes numeric modified at', () => {
    expect(buildMetadata(sourceDoc('---\nupdated: 2024-06-01\n---\nbody'))).toContain('"modified_at":{"value":{"numberValue":1717200000,"type":"NUMBER"}}');
  });

  it('absent date omits modified at', () => {
    expect(buildMetadata(sourceDoc('no date here'))).not.toContain('modified_at');
  });
});

// The whitespace and line-break sets of `pyStrip`, `pyStripEnd` and `pySplitLines` (`ingestion/core/formats.ts`).
// JS trim() differs: it also trims U+FEFF and keeps U+001C to U+001F and U+0085.
describe('whitespace rules', () => {
  it('normalize strips trailing whitespace per line, and keeps U+FEFF', () => {
    expect(normalize('line one\u0085\nline two\u3000\n\n')).toBe('line one\nline two\n');
    expect(normalize('a\ufeff\n')).toBe('a\ufeff\n');
    expect(normalize('x\u001c\n\u001f\n')).toBe('x\n');
    expect(normalize('keep\u200b\n')).toBe('keep\u200b\n');
  });

  it('front matter fences and values are stripped of whitespace', () => {
    expect(Object.fromEntries(parseFrontMatter('---\ndeprecated: true\u0085\n---\nbody').meta)).toEqual({ deprecated: 'true' });
    expect(parseFrontMatter('---\u001c\ntitle: T\n---\nbody')).toMatchObject({ body: 'body' });
    expect(Object.fromEntries(parseFrontMatter('---\u001c\ntitle: T\n---\nbody').meta)).toEqual({ title: 'T' });
    expect(Object.fromEntries(parseFrontMatter('---\nstatus:\u3000deprecated\n---\n').meta)).toEqual({ status: 'deprecated' });
    expect(Object.fromEntries(parseFrontMatter('---\ndeprecated: true\ufeff\n---\n').meta)).toEqual({ deprecated: 'true\ufeff' });
  });

  it('deprecated: true followed by U+0085 is deprecated; followed by U+FEFF it is not', () => {
    const flag = (content: string): boolean => JSON.parse(buildMetadata(sourceDoc(content))).metadataAttributes.deprecated.value.booleanValue;
    expect(flag('---\ndeprecated: true\u0085\n---\nbody')).toBe(true);
    expect(flag('---\nstatus:\u3000deprecated\n---\n')).toBe(true);
    expect(flag('---\ndeprecated: true\ufeff\n---\n')).toBe(false);
  });

  it('identifiers are stripped of whitespace', () => {
    expect(parseIdentifiers('route:/a\u0085, service-repo:\u2003x')).toEqual([{ kind: 'route', value: '/a' }, { kind: 'service-repo', value: 'x' }]);
    expect(parseIdentifiers('\u001croute:/b')).toEqual([{ kind: 'route', value: '/b' }]);
  });

  it('the heading title splits lines at every line break and strips whitespace', () => {
    expect(titleFor(new Map(), '# Heading\u2028more', 'd/f.md')).toBe('Heading');
    expect(titleFor(new Map(), 'intro\u0085# Second\n', 'd/f.md')).toBe('Second');
    expect(titleFor(new Map(), '#\u00a0No\n# Yes \u0085\n', 'd/f.md')).toBe('Yes');
  });
});

// Ticket 23, item 1: the trailing strip runs in linear time. An end-anchored regex such as `[ws]+$` tries every start in a
// long run inside a line, so 1 line `'a' + 80,000 spaces + 'b'` took seconds. The leading `a` keeps the leading strip from
// removing the run first.
describe('Linear-time trailing strip (ticket 23, item 1)', () => {
  const inputs = { spaces: `a${' '.repeat(1_000_000)}b`, newlines: `a${'\n'.repeat(1_000_000)}b` };
  const elapsedMs = (run: () => unknown): number => {
    const start = performance.now();
    run();
    return performance.now() - start;
  };
  for (const [name, text] of Object.entries(inputs)) {
    it(`normalize finishes under 200 ms on 1 million ${name} between 2 letters`, () => {
      expect(elapsedMs(() => normalize(text))).toBeLessThan(200);
    });
    it(`pyStrip finishes under 200 ms on 1 million ${name} between 2 letters`, () => {
      expect(elapsedMs(() => pyStrip(text))).toBeLessThan(200);
    });
    it(`pyStripEnd finishes under 200 ms on 1 million ${name} between 2 letters`, () => {
      expect(elapsedMs(() => pyStripEnd(text))).toBeLessThan(200);
    });
  }
});
