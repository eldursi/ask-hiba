// The one answer view-model. Every display decision (refusal wording, how a
// cap or pause reads) is made here; the components only draw the result.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import { citationLinker } from '../../src/chat/citation-linker.js';
import {
  askHibaErrorMessage,
  toAnswerView,
  toCitationView,
  toErrorView,
  type CitationView,
} from '../../src/chat/answer-view-model.js';
import { ASK_HIBA_ERROR_KIND } from '../../src/chat/errors.js';
import { GUARDRAIL_BLOCK_TEXT } from '../../src/chat/types.js';
import type { AskHibaAnswer, AskHibaError } from '../../src/chat/types.js';

const answer = (over: Partial<AskHibaAnswer> = {}): AskHibaAnswer => ({
  answer: 'Rotate the key monthly.',
  citations: [],
  refused: false,
  traceId: 'trace-1',
  ...over,
});

describe('toAnswerView: answer', () => {
  it('maps an answer to body, citations and trace id', () => {
    const view = toAnswerView(
      answer({
        citations: [
          { title: ' Runbook ', sourceUri: 'https://docs.example.com/r' },
          { sourceUri: 's3://corpus/x.md' },
          {},
        ],
      }),
    );
    if (view.kind !== 'answer') throw new Error('expected an answer view');
    expect(view.body).toBe('Rotate the key monthly.');
    expect(view.traceId).toBe('trace-1');
    // A card carries only its number, label and link.
    // An s3:// URI is shown as text, never as a link.
    expect(view.citations).toEqual([
      { index: 1, label: 'Runbook', href: 'https://docs.example.com/r' },
      { index: 2, label: 's3://corpus/x.md', href: null },
      { index: 3, label: 'Source 3', href: null },
    ]);
  });
});

// Markers are linked in the parsed Markdown tree (a remark plugin), so these tests render through
// react-markdown, the same parser the chat uses, and read the HTML.
describe('citationLinker: citation markers', () => {
  const twoSources: CitationView[] = [
    { index: 1, label: 'A', href: 'https://docs.example.com/a' },
    { index: 2, label: 'B', href: 'https://docs.example.com/b' },
  ];
  const html = (markdown: string, citations: CitationView[] = twoSources): string =>
    renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [citationLinker(citations)] }, markdown));
  const pill = (n: number, href: string) =>
    `<a href="${href}" title="Source ${n}" data-ask-hiba-marker="true">${n}</a>`;
  const A = pill(1, 'https://docs.example.com/a');
  const B = pill(2, 'https://docs.example.com/b');

  it('links [n] to source n when that source has a web link, and leaves an s3 source and an unknown number as text', () => {
    const citations = [
      { index: 1, label: 'A', href: 'https://docs.example.com/a' },
      { index: 2, label: 'B', href: null },
    ];
    expect(html('See [1], [2] and [7].', citations)).toBe(`<p>See ${A}, [2] and [7].</p>`);
  });

  it('links each of 2 adjacent markers, [1][2]', () => {
    expect(html('See [1][2].')).toBe(`<p>See ${A}${B}.</p>`);
  });

  it('links a marker whose source URL has a space, with the encoded URL', () => {
    const citations = [{ index: 1, label: 'P', href: 'https://c.example/x/Page Name "v2" (old)' }];
    expect(html('See [1].', citations)).toBe(
      '<p>See <a href="https://c.example/x/Page%20Name%20%22v2%22%20(old)" title="Source 1" data-ask-hiba-marker="true">1</a>.</p>',
    );
  });

  it('leaves an existing Markdown link [1](url) alone', () => {
    expect(html('[1](https://x.example) here.')).toBe('<p><a href="https://x.example">1</a> here.</p>');
  });

  it('leaves a reference link [the guide][1] with its definition as the reference link, not a marker', () => {
    expect(html('Read [the guide][1].\n\n[1]: https://x.example/guide')).toBe(
      '<p>Read <a href="https://x.example/guide">the guide</a>.</p>',
    );
  });

  it('leaves an image reference ![img][1] with its definition alone', () => {
    expect(html('![img][1]\n\n[1]: https://x.example/i.png')).toBe(
      '<p><img src="https://x.example/i.png" alt="img"/></p>',
    );
  });

  it('leaves a marker inside link text alone', () => {
    expect(html('[see [1]](https://x.example)')).toBe('<p><a href="https://x.example">see [1]</a></p>');
  });

  it('leaves [n] in inline code literal and still links the text next to it', () => {
    expect(html('Use `a[1]` here [1].')).toBe(`<p>Use <code>a[1]</code> here ${A}.</p>`);
  });

  // No blank line before the fence: it still opens a code block inside the list item.
  it('leaves [n] in a fenced code block nested in a list (fence indented 5 spaces) literal', () => {
    const out = html('1. Step one [1]\n     ```js\n     const x = arr[1];\n     ```\n');
    expect(out).toContain('<code class="language-js">const x = arr[1];\n</code>');
    expect(out).toContain(`Step one ${A}`);
  });

  it('leaves [n] in a fenced code block inside a blockquote literal', () => {
    expect(html('> ```\n> arr[1]\n> ```')).toContain('<code>arr[1]\n</code>');
  });

  // 4 spaces after a blank line inside a list item is a paragraph, not an indented code block.
  it('links a marker in a list continuation paragraph', () => {
    const out = html('- First point.\n\n    More detail [1]\n');
    expect(out).toContain(`<p>More detail ${A}</p>`);
  });

  it('leaves [n] in an indented code block literal', () => {
    expect(html('Example [1].\n\n    const x = arr[1];\n\nDone.')).toBe(
      `<p>Example ${A}.</p>\n<pre><code>const x = arr[1];\n</code></pre>\n<p>Done.</p>`,
    );
  });

  // Regex lookbehind throws at module load on Safari before 16.4 and takes the whole widget down.
  it('uses no regex lookbehind anywhere in the plugin source', () => {
    const srcDir = join(dirname(fileURLToPath(import.meta.url)), '../../src');
    const files = readdirSync(srcDir, { recursive: true, encoding: 'utf8' }).filter((file) => /\.tsx?$/.test(file));
    expect(files).toContain(join('chat', 'answer-view-model.ts'));
    for (const file of files) {
      const source = readFileSync(join(srcDir, file), 'utf8');
      expect(source, file).not.toContain('(?<=');
      expect(source, file).not.toContain('(?<!');
    }
  });
});

describe('toAnswerView: Refusal', () => {
  it('returns a distinct refusal view with the backend wording', () => {
    const view = toAnswerView(answer({ refused: true, answer: 'No source covers this.', citations: [{ title: 'x' }] }));
    expect(view).toEqual({
      kind: 'refusal',
      title: "Couldn't find an answer",
      body: 'No source covers this.',
      hint: 'Try different phrasing, or use the words the page uses.',
      traceId: 'trace-1',
    });
  });

  it('falls back to default wording when the refusal text is empty', () => {
    const view = toAnswerView(answer({ refused: true, answer: '' }));
    expect(view).toMatchObject({
      kind: 'refusal',
      body: 'This question could not be answered from the docs.',
    });
  });
});

describe('toAnswerView: guardrail block', () => {
  // No hint: other words would not change a blocked question.
  it('gives a blocked question its own title and keeps the body and the tone of a refusal', () => {
    const view = toAnswerView(answer({ refused: true, answer: GUARDRAIL_BLOCK_TEXT }));
    expect(view).toEqual({
      kind: 'refusal',
      title: 'Outside what I can answer',
      body: GUARDRAIL_BLOCK_TEXT,
      traceId: 'trace-1',
    });
  });

  it('keeps the old title for the normal refusal text and for other text', () => {
    for (const text of ["I couldn't find an answer to this in the docs.", `${GUARDRAIL_BLOCK_TEXT} Extra.`]) {
      expect(toAnswerView(answer({ refused: true, answer: text }))).toMatchObject({
        title: "Couldn't find an answer",
      });
    }
  });
});

describe('toErrorView', () => {
  const err = (kind: AskHibaError['kind'], message = 'backend text'): AskHibaError => ({ error: message, kind });

  it('a spent daily cap is a warning, not a fault, and keeps the backend sentence', () => {
    expect(toErrorView(err('cost/over-cap', 'Limit hit.'))).toEqual({
      severity: 'warning',
      title: 'Daily limit reached',
      message: 'Limit hit.',
    });
  });

  it('the Spend stop has its own title, not the daily-limit one', () => {
    expect(toErrorView(err('cost/spend-stop', 'Paused by an operator.'))).toEqual({
      severity: 'warning',
      title: 'Paused: spending limit',
      message: 'Paused by an operator.',
    });
  });

  it('a Stop or the deadline is a warning with purpose-written copy', () => {
    expect(toErrorView(err('cancelled'))).toEqual({
      severity: 'warning',
      title: 'Request stopped',
      message: 'Request cancelled.',
    });
    expect(toErrorView(err('timeout')).message).toMatch(/No response after 35 seconds/);
  });

  it('a busy service reads as temporary and keeps the backend sentence', () => {
    expect(toErrorView(err('request/rate-limited', 'HIBA is busy. Try again in a few seconds.'))).toEqual({
      severity: 'warning',
      title: 'HIBA is busy',
      message: 'HIBA is busy. Try again in a few seconds.',
    });
  });

  it('a request refused before the API reads as refused access, not as a fault', () => {
    expect(toErrorView(err('not_allowed'))).toMatchObject({ severity: 'error', title: 'Access refused' });
  });

  // The owner-approved text for a bodiless 401/403 from Backstage.
  it('a refused request says what to do, without naming a proxy', () => {
    for (const kind of ['not_allowed'] as const) {
      expect(toErrorView(err(kind))).toMatchObject({
        severity: 'error',
        title: 'Access refused',
        message: 'HIBA refused this request. If you use Backstage, sign in again.',
      });
    }
  });

  it('a request the API could not take as asked is an error', () => {
    expect(toErrorView(err('request/malformed'))).toMatchObject({ severity: 'error', title: "Couldn't answer that" });
  });

  it('an unexpected backend error reads as something went wrong', () => {
    expect(toErrorView(err('serving/unexpected'))).toMatchObject({ severity: 'error', title: 'Something went wrong' });
  });
});

// The index age and the stale / partial warnings are decided here, once.
describe('index view', () => {
  const NOW = Date.parse('2026-11-18T12:00:00Z');
  const index = (over: Partial<NonNullable<AskHibaAnswer['index']>> = {}) => ({
    updatedAt: '2026-11-18T09:00:00Z',
    stale: false,
    partial: false,
    ...over,
  });

  it('shows the age and no warning for a fresh, complete index', () => {
    const view = toAnswerView(answer({ index: index() }), NOW);
    if (view.kind !== 'answer') throw new Error('expected an answer view');
    expect(view.index).toEqual({ age: 'Docs last refreshed 3 hours ago', warnings: [], warn: false });
  });

  it('words minutes and days, and singular units', () => {
    const age = (updatedAt: string) => {
      const v = toAnswerView(answer({ index: index({ updatedAt }) }), NOW);
      return v.kind === 'answer' ? v.index?.age : undefined;
    };
    expect(age('2026-11-18T11:59:30Z')).toBe('Docs last refreshed just now');
    expect(age('2026-11-18T11:59:00Z')).toBe('Docs last refreshed 1 minute ago');
    expect(age('2026-11-16T12:00:00Z')).toBe('Docs last refreshed 2 days ago');
  });

  it('warns when the index is stale', () => {
    const view = toAnswerView(answer({ index: index({ updatedAt: '2026-11-10T00:00:00Z', stale: true }) }), NOW);
    if (view.kind !== 'answer') throw new Error('expected an answer view');
    expect(view.index?.age).toBe('Docs last refreshed 8 days ago');
    expect(view.index?.warnings).toEqual(['These docs may be out of date. Recent edits could be missing.']);
    // The age line turns amber: decided here, not in the component.
    expect(view.index?.warn).toBe(true);
  });

  it('warns when some docs could not be refreshed', () => {
    const view = toAnswerView(answer({ index: index({ partial: true }) }), NOW);
    if (view.kind !== 'answer') throw new Error('expected an answer view');
    expect(view.index?.warnings).toEqual(['Some docs could not be refreshed.']);
  });

  it('says so when a source has never synced', () => {
    const view = toAnswerView(answer({ index: index({ updatedAt: null, stale: true }) }), NOW);
    if (view.kind !== 'answer') throw new Error('expected an answer view');
    expect(view.index?.age).toBe('Docs not refreshed yet');
    expect(view.index?.warnings).toHaveLength(1);
  });

  it('carries the index on a refusal and on an error', () => {
    const refusal = toAnswerView(answer({ refused: true, index: index() }), NOW);
    expect(refusal.index?.age).toBe('Docs last refreshed 3 hours ago');
    const err: AskHibaError = { error: 'Answering is paused.', kind: 'cost/spend-stop', index: index({ stale: true }) };
    expect(toErrorView(err, NOW).index?.warnings).toHaveLength(1);
  });

  it('shows no index line when the backend sent none', () => {
    const view = toAnswerView(answer(), NOW);
    expect(view.index).toBeUndefined();
    expect(toErrorView({ error: 'x', kind: 'serving/unexpected' }, NOW).index).toBeUndefined();
  });
});

describe('toCitationView link', () => {
  it('links http and https, and nothing else', () => {
    const href = (sourceUri: string | undefined) => toCitationView({ title: 'A', sourceUri }, 1).href;
    expect(href('https://docs.example.com/page')).toBe('https://docs.example.com/page');
    expect(href('http://internal.example/page')).toBe('http://internal.example/page');
    // A cited source can legitimately be an S3 URI rather than a link. Rendering it as an <a>
    // would give the reader a dead click.
    expect(href('s3://corpus/runbooks/incident.md')).toBeNull();
    expect(href('javascript:alert(1)')).toBeNull();
    expect(href('runbooks/incident.md')).toBeNull();
    expect(href(undefined)).toBeNull();
    expect(href('')).toBeNull();
  });
});

describe('toCitationView updated date', () => {
  it('formats modifiedAt (epoch seconds) as a date in the user locale', () => {
    const seconds = Date.UTC(2026, 10, 20, 12) / 1000;
    const view = toCitationView({ title: 'A', modifiedAt: seconds }, 1);
    expect(view.updated).toBe(
      `updated ${new Date(seconds * 1000).toLocaleDateString(undefined, { dateStyle: 'medium' })}`,
    );
    expect(view.updated).toMatch(/2026/);
  });

  it('has no date when modifiedAt is absent', () => {
    expect(toCitationView({ title: 'A' }, 1).updated).toBeUndefined();
  });
});

describe('askHibaErrorMessage', () => {
  // The owner-approved text for a refused request.
  it('asks the reader to sign in again on a refused request', () => {
    const message = askHibaErrorMessage({ error: 'refused (HTTP 401)', kind: ASK_HIBA_ERROR_KIND.notAllowed });
    expect(message).toBe('HIBA refused this request. If you use Backstage, sign in again.');
  });

  it("passes a backend error through untouched and never shows a network failure's raw text", () => {
    expect(askHibaErrorMessage({ error: 'text is required', kind: 'retrieval/invalid-input' })).toBe(
      'text is required',
    );
    expect(askHibaErrorMessage({ error: 'Failed to fetch', kind: ASK_HIBA_ERROR_KIND.network })).toBe(
      "Couldn't connect to HIBA. Check your connection and try again.",
    );
  });

  it('words a busy error the client made from Retry-After, and keeps the backend sentence of a contract 429', () => {
    expect(
      askHibaErrorMessage({ error: 'busy (HTTP 429)', kind: ASK_HIBA_ERROR_KIND.busy, retryAfterSeconds: 5 }),
    ).toBe('HIBA is busy. Try again in 5 seconds.');
    expect(
      askHibaErrorMessage({ error: 'busy (HTTP 429)', kind: ASK_HIBA_ERROR_KIND.busy, retryAfterSeconds: 1 }),
    ).toBe('HIBA is busy. Try again in 1 second.');
    expect(askHibaErrorMessage({ error: 'busy (HTTP 503)', kind: ASK_HIBA_ERROR_KIND.busy })).toBe(
      'HIBA is busy. Try again in a few seconds.',
    );
    expect(
      askHibaErrorMessage({ error: 'You already have a question in progress.', kind: 'request/rate-limited' }),
    ).toBe('You already have a question in progress.');
    expect(
      toErrorView({ error: 'busy (HTTP 429)', kind: ASK_HIBA_ERROR_KIND.busy, retryAfterSeconds: 5 }),
    ).toMatchObject({
      title: 'HIBA is busy',
      message: 'HIBA is busy. Try again in 5 seconds.',
    });
  });

  it('client.ts does not import from answer-view-model', () => {
    const clientPath = join(dirname(fileURLToPath(import.meta.url)), '../../src/chat/client.ts');
    const source = readFileSync(clientPath, 'utf8');
    expect(source).not.toMatch(/from\s+['"][^'"]*answer-view-model/);
  });
});
