// Confluence content: the stored HTML document around the
// rendered body, and the page metadata file.
import { describe, expect, it } from 'vitest';
import { buildPageMetadata, pageText } from './confluence-content.js';
import { METADATA_MAX_BYTES, inspectMetadata, serializeMetadata } from './metadata.js';
import { confluencePage } from '../tests/support/docs.js';

describe('page text', () => {
  it('page text is the rendered body under an escaped title heading', () => {
    // The export_view body is stored as is; the title heading is added (the body has none).
    const text = pageText(
      confluencePage(1, { title: `Deploy <prod> & roll "back" 'now'`, body: '<table><tr><td>a</td></tr></table>' }),
    );
    const title = 'Deploy &lt;prod&gt; &amp; roll &quot;back&quot; &#x27;now&#x27;';
    expect(text).toBe(
      `<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>${title}</title></head>\n` +
        `<body>\n<h1>${title}</h1>\n<table><tr><td>a</td></tr></table>\n</body></html>\n`,
    );
  });

  it('a body that already starts with the title heading gets no second one', () => {
    const text = pageText(confluencePage(1, { title: 'Runbook', body: '<h1>Runbook</h1><p>Restart the pod.</p>' }));
    expect(text.split('<h1>').length - 1).toBe(1);
    expect(text).toContain('<body>\n<h1>Runbook</h1><p>Restart the pod.</p>\n</body>');
  });

  it('a body that starts with U+0085 before the title heading gets no second one', () => {
    // JavaScript trimStart keeps U+0085, but the whitespace rule removes it, so no second heading is added.
    const text = pageText(
      confluencePage(1, { title: 'Runbook', body: '\u0085<h1>Runbook</h1><p>Restart the pod.</p>' }),
    );
    expect(text.split('<h1>').length - 1).toBe(1);
  });
});

// The page metadata file carries deprecated (always) and modified_at (from the version's createdAt).
describe('page freshness metadata', () => {
  it('metadata file always carries deprecated false', () => {
    expect(buildPageMetadata(confluencePage(1))).toContain(
      '"deprecated":{"value":{"booleanValue":false,"type":"BOOLEAN"}}',
    );
  });

  it('deprecated page flows into metadata file', () => {
    expect(buildPageMetadata(confluencePage(1, { deprecated: true }))).toContain(
      '"deprecated":{"value":{"booleanValue":true,"type":"BOOLEAN"}}',
    );
  });

  it('version time becomes numeric modified at', () => {
    expect(buildPageMetadata(confluencePage(1, { updatedAt: '2024-06-01T00:00:00.000Z' }))).toContain(
      '"modified_at":{"value":{"numberValue":1717200000,"type":"NUMBER"}}',
    );
    // A time that is not ISO leaves `modified_at` out.
    expect(buildPageMetadata(confluencePage(1, { updatedAt: '20260601' }))).not.toContain('modified_at');
  });
});

// A page whose title and address are long and not ASCII must not be held back for its metadata size (921 bytes).
describe('page metadata budget', () => {
  const longTitle = '手順書'.repeat(30); // 90 characters, 270 bytes
  const longUrl = `https://x.atlassian.net/wiki/spaces/ENG/pages/7/${encodeURIComponent(longTitle)}`; // about 1900 bytes
  const attributes = (text: string) => JSON.parse(text).metadataAttributes;

  it('a long address falls back to the short address of the page and the page fits', () => {
    const page = {
      ...confluencePage(7, { title: longTitle }),
      url: longUrl,
      shortUrl: 'https://x.atlassian.net/wiki/pages/viewpage.action?pageId=7',
    };
    const text = buildPageMetadata(page);
    expect(inspectMetadata(text).ok).toBe(true);
    expect(attributes(text).url.value.stringValue).toBe(page.shortUrl);
    expect(attributes(text).title.value.stringValue).toBe(longTitle); // the title is kept whole while it fits
  });

  it('a page that fits keeps its own address', () => {
    const page = {
      ...confluencePage(7, { title: 'Short' }),
      shortUrl: 'https://x.atlassian.net/wiki/pages/viewpage.action?pageId=7',
    };
    expect(attributes(buildPageMetadata(page)).url.value.stringValue).toBe(page.url);
  });

  it('a title that is still too long is cut at a character boundary', () => {
    const title = '手'.repeat(400); // 1200 bytes
    const page = {
      ...confluencePage(7, { title }),
      shortUrl: 'https://x.atlassian.net/wiki/pages/viewpage.action?pageId=7',
    };
    const text = buildPageMetadata(page);
    expect(inspectMetadata(text).ok).toBe(true);
    const stored = attributes(text).title.value.stringValue as string;
    expect(stored.endsWith('…')).toBe(true);
    expect(title.startsWith(stored.slice(0, -1))).toBe(true);
    expect(stored).not.toContain('\uFFFD');
  });

  it('trimmed title with 4-byte emoji is the exact longest code-point prefix + ellipsis within METADATA_MAX_BYTES', () => {
    const title = '😀'.repeat(300); // 1200 UTF-8 bytes, 600 UTF-16 code units
    const shortUrl = 'https://x.atlassian.net/wiki/pages/viewpage.action?pageId=7';
    const page = { ...confluencePage(7, { title }), shortUrl };
    const text = buildPageMetadata(page);
    expect(inspectMetadata(text).ok).toBe(true);
    expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(METADATA_MAX_BYTES);

    const stored = attributes(text).title.value.stringValue as string;
    expect(stored.endsWith('…')).toBe(true);
    expect(stored).not.toContain('\uFFFD');
    const kept = [...stored.slice(0, -1)];
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.every((c) => c === '😀')).toBe(true);

    // One additional 4-byte emoji before '…' must exceed METADATA_MAX_BYTES.
    const oneMore = serializeMetadata({
      source: 'confluence',
      space: page.space,
      page_id: page.pageId,
      version: String(page.version),
      url: shortUrl,
      title: `${[...title].slice(0, kept.length + 1).join('')}…`,
      deprecated: false,
      modified_at: null,
    });
    expect(Buffer.byteLength(oneMore, 'utf8')).toBeGreaterThan(METADATA_MAX_BYTES);
  });

  it('the same page always gives the same text', () => {
    const page = {
      ...confluencePage(7, { title: longTitle }),
      url: longUrl,
      shortUrl: 'https://x.atlassian.net/wiki/pages/viewpage.action?pageId=7',
    };
    expect(buildPageMetadata(page)).toBe(buildPageMetadata(page));
  });
});
