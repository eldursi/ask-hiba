// Twin of test_confluence_content.py. Confluence content: the stored HTML document around the
// rendered body, and the page metadata file.
import { describe, expect, it } from 'vitest';
import { buildPageMetadata, pageText } from '../core/confluence-content.js';
import { confluencePage } from './support/docs.js';

describe('TestPageText', () => {
  it('page text is the rendered body under an escaped title heading', () => {
    // The export_view body is stored as is; the title heading is added (the body has none).
    const text = pageText(confluencePage(1, { title: `Deploy <prod> & roll "back" 'now'`, body: '<table><tr><td>a</td></tr></table>' }));
    const title = 'Deploy &lt;prod&gt; &amp; roll &quot;back&quot; &#x27;now&#x27;';
    expect(text).toBe(
      `<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>${title}</title></head>\n`
      + `<body>\n<h1>${title}</h1>\n<table><tr><td>a</td></tr></table>\n</body></html>\n`,
    );
  });

  it('a body that already starts with the title heading gets no second one', () => {
    const text = pageText(confluencePage(1, { title: 'Runbook', body: '<h1>Runbook</h1><p>Restart the pod.</p>' }));
    expect(text.split('<h1>').length - 1).toBe(1);
    expect(text).toContain('<body>\n<h1>Runbook</h1><p>Restart the pod.</p>\n</body>');
  });

  it('a body that starts with U+0085 before the title heading gets no second one (D-284)', () => {
    // JavaScript trimStart keeps U+0085, but the whitespace rule removes it, so no second heading is added.
    const text = pageText(confluencePage(1, { title: 'Runbook', body: '\u0085<h1>Runbook</h1><p>Restart the pod.</p>' }));
    expect(text.split('<h1>').length - 1).toBe(1);
  });
});

// The page metadata file carries deprecated (always) and modified_at (from the version's createdAt).
describe('TestPageFreshnessMetadata', () => {
  it('metadata file always carries deprecated false', () => {
    expect(buildPageMetadata(confluencePage(1))).toContain('"deprecated":{"value":{"booleanValue":false,"type":"BOOLEAN"}}');
  });

  it('deprecated page flows into metadata file', () => {
    expect(buildPageMetadata(confluencePage(1, { deprecated: true }))).toContain('"deprecated":{"value":{"booleanValue":true,"type":"BOOLEAN"}}');
  });

  it('version time becomes numeric modified at', () => {
    expect(buildPageMetadata(confluencePage(1, { updatedAt: '2024-06-01T00:00:00.000Z' })))
      .toContain('"modified_at":{"value":{"numberValue":1717200000,"type":"NUMBER"}}');
    // Item 10: a compact createdAt.
    expect(buildPageMetadata(confluencePage(1, { updatedAt: '20260601' })))
      .toContain('"modified_at":{"value":{"numberValue":1780272000,"type":"NUMBER"}}');
  });
});
