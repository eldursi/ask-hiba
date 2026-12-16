/**
 * The answer view-model: every display decision for a `/query` result, made once. `<RagChat>`
 * only draws what this returns, so a new display field is added here, in `toAnswerView`, not in
 * the components. Pure and framework-free.
 */
import { isHttpUrl } from './citation-view.js';
import { ragErrorMessage } from './errors.js';
import { GUARDRAIL_BLOCK_TEXT, errorTitle, errorTone } from './types.js';
import type { RagAnswer, RagCitation, RagError, RagErrorTone, RagIndexStatus, RagResult } from './types.js';

/** One numbered source card: a number and a title that links out. `href` is set only for an http(s) URL. */
export interface CitationView {
  index: number;
  label: string;
  href: string | null;
  /** "updated 20 Nov 2026" in the user's locale, or absent when the source has no date. */
  updated?: string;
}

/**
 * How old the index behind a response is, and what the reader must be warned about.
 * `age` is always shown. `warnings` is empty for a fresh, complete index.
 */
export interface IndexView {
  age: string;
  warnings: string[];
  /** True when there is a warning: the age line is drawn amber, not green. */
  warn: boolean;
}

/** A refused question: a "not found" or a guardrail block, drawn apart from an answer. */
export interface RefusalView {
  kind: 'refusal';
  title: string;
  body: string;
  /** What to try next. Absent for a guardrail block: other words would not change it. */
  hint?: string;
  index?: IndexView;
  traceId: string;
}

/** An answer with its sources. */
export interface GroundedAnswerView {
  kind: 'answer';
  /** The answer Markdown as the backend sent it: drawn with `citationLinker`, and what "Copy answer" copies. */
  body: string;
  citations: CitationView[];
  index?: IndexView;
  traceId: string;
}

/** What `<AnswerView>` draws for one `/query` answer. */
export type AnswerViewModel = RefusalView | GroundedAnswerView;

/** What the chat draws for a failed request: a cap, a pause, a fault, a timeout or a Stop. */
export interface ErrorView {
  tone: RagErrorTone;
  title: string;
  message: string;
  /** Set only when the backend sent `index` with the error (the freshness check read it). */
  index?: IndexView;
}

function formatDate(epochSeconds: number): string {
  return new Date(epochSeconds * 1000).toLocaleDateString(undefined, { dateStyle: 'medium' });
}

/** The source card for citation number `index` (1-based). */
export function toCitationView(citation: RagCitation, index: number): CitationView {
  return {
    index,
    label: citation.title?.trim() || citation.sourceUri || `Source ${index}`,
    href: isHttpUrl(citation.sourceUri) ? citation.sourceUri : null,
    ...(citation.modifiedAt === undefined ? {} : { updated: `updated ${formatDate(citation.modifiedAt)}` }),
  };
}

/** The empty chat, before the first question. No example questions: they could name docs a company does not have. */
export const EMPTY_STATE = {
  title: 'Ask a question about the internal docs',
  body: 'Answers come from the GitLab projects and Confluence spaces set up for import. Every answer shows its sources.',
} as const;

/** The floating widget: its open button, panel title, and header buttons. */
export const WIDGET = {
  open: 'HIBA',
  title: 'HIBA',
  newConversation: 'New conversation',
  close: 'Close HIBA',
} as const;

/** Under the question box. */
export const COMPOSER_HINT = 'Answers can be wrong: check the source.';

/** The question box: its label, placeholders, send and Stop buttons, and keyboard hint. */
export const COMPOSER = {
  label: 'Ask a question',
  firstPlaceholder: 'Ask about the internal docs',
  followUpPlaceholder: 'Ask a follow-up',
  send: 'Ask',
  stop: 'Stop',
  keyboardHint: 'Enter to send, Shift+Enter for a new line',
} as const;

/** Read out by a screen reader while a question is in flight. */
export const THINKING = 'Thinking…';

/**
 * The line the chat's status region reads when a turn arrives. An error has none: its own
 * `role="alert"` box reads itself.
 */
export function turnAnnouncement(result: RagResult): string {
  if (!result.ok) return '';
  return result.answer.refused ? 'No answer found' : 'Answer ready';
}

/** The name of the list of source chips under an answer. */
export const CITATIONS_LABEL = 'Citations';

/** The copy button: its name before, after a copy and after a refused copy. */
export const COPY_BUTTON = {
  idle: 'Copy answer',
  copied: 'Copied',
  failed: 'Copy failed',
} as const;

/** The feedback control under an answer: thumbs-up, thumbs-down and the report form. */
export const FEEDBACK = {
  helpfulName: 'This answer was helpful',
  helpfulTitle: 'Helpful',
  reportName: 'Report a problem with this answer',
  reportTitle: 'Report a problem',
  categoryHeading: 'Category (optional)',
  commentLabel: 'What went wrong?',
  commentPlaceholder: 'What went wrong? (optional)',
  send: 'Send report',
  cancel: 'Cancel',
  sent: 'Thanks — reported',
  failed: "Couldn't submit feedback. Please try again.",
} as const;

/** The link title of a `[n]` marker, which is also its screen-reader name: "Source n". */
export function markerTitle(sourceNumber: number | string): string {
  return `Source ${sourceNumber}`;
}

/** True when a link title is a marker title, so `<AnswerView>` draws that link as a marker. */
export function isMarkerTitle(title: string | undefined): boolean {
  const sourceNumber = title?.match(/\d+$/)?.[0];
  return sourceNumber !== undefined && title === markerTitle(sourceNumber);
}

const NOT_FOUND_HINT = 'Try other words, or name the project or space.';

/**
 * The few fields of a Markdown syntax tree node (mdast, the tree react-markdown parses into) that
 * the citation linker reads and writes.
 */
export interface MarkdownNode {
  type: string;
  value?: string;
  url?: string;
  title?: string | null;
  children?: MarkdownNode[];
}

/**
 * Nodes whose text is never a marker: a link or link reference already (its text is link text),
 * a link definition, code and raw HTML.
 */
const NO_MARKERS_INSIDE = new Set(['link', 'linkReference', 'definition', 'code', 'inlineCode', 'html']);

/**
 * Splits one text into text and link nodes: each `[n]` whose source n has a web link becomes a
 * link to it, titled `markerTitle(n)`. Other text, and a marker with no link, stays text.
 */
export function splitMarkers(text: string, hrefFor: (sourceNumber: number) => string | null): MarkdownNode[] {
  const nodes: MarkdownNode[] = [];
  let textStart = 0;
  for (const match of text.matchAll(/\[(\d+)\]/g)) {
    const [marker, sourceNumber = ''] = match;
    const href = hrefFor(Number(sourceNumber));
    if (!href) continue;
    if (match.index > textStart) nodes.push({ type: 'text', value: text.slice(textStart, match.index) });
    nodes.push({ type: 'link', url: href, title: markerTitle(sourceNumber), children: [{ type: 'text', value: sourceNumber }] });
    textStart = match.index + marker.length;
  }
  if (textStart < text.length) nodes.push({ type: 'text', value: text.slice(textStart) });
  return nodes;
}

/** Replaces each text node under `node` with its `splitMarkers` pieces, skipping `NO_MARKERS_INSIDE`. */
function linkMarkersUnder(node: MarkdownNode, hrefFor: (sourceNumber: number) => string | null): void {
  if (!node.children || NO_MARKERS_INSIDE.has(node.type)) return;
  node.children = node.children.flatMap((child) => {
    if (child.type === 'text') return splitMarkers(child.value ?? '', hrefFor);
    linkMarkersUnder(child, hrefFor);
    return [child];
  });
}

/**
 * A remark plugin (for react-markdown's `remarkPlugins`) that links each `[n]` marker in the
 * answer to source n, when that source has a web link. It works on the parsed tree, so code,
 * existing links, reference links and their definitions keep their `[n]` as written. The URL is
 * normalised by `new URL`, which percent-encodes a space or a quote.
 */
export function citationLinker(citations: CitationView[]): () => (tree: MarkdownNode) => void {
  const hrefFor = (sourceNumber: number): string | null => {
    const href = citations[sourceNumber - 1]?.href;
    return href ? new URL(href).href : null;
  };
  return () => (tree) => linkMarkersUnder(tree, hrefFor);
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** A duration in words: "just now", "1 minute ago", "3 hours ago", "2 days ago". */
function ago(ms: number): string {
  const unitsAgo = (count: number, unit: string) => `${count} ${unit}${count === 1 ? '' : 's'} ago`;
  if (ms < MINUTE_MS) return 'just now';
  if (ms < HOUR_MS) return unitsAgo(Math.floor(ms / MINUTE_MS), 'minute');
  if (ms < DAY_MS) return unitsAgo(Math.floor(ms / HOUR_MS), 'hour');
  return unitsAgo(Math.floor(ms / DAY_MS), 'day');
}

/**
 * The index line and warnings, in words an employee reads. Undefined when the backend sent no
 * `index`: showing nothing is more honest than showing a guess.
 */
export function toIndexView(index: RagIndexStatus | undefined, now: number = Date.now()): IndexView | undefined {
  if (!index) return undefined;
  const updatedAt = index.updatedAt === null ? Number.NaN : Date.parse(index.updatedAt);
  const age = Number.isNaN(updatedAt)
    ? 'Docs not refreshed yet'
    : `Docs last refreshed ${ago(Math.max(0, now - updatedAt))}`;
  const warnings: string[] = [];
  if (index.stale) {
    warnings.push('These docs may be out of date. Recent edits could be missing.');
  }
  if (index.partial) warnings.push('Some docs could not be refreshed.');
  return { age, warnings, warn: warnings.length > 0 };
}

/** Spread target: the key is absent, not undefined, when there is no index to show. */
function indexField(index: RagIndexStatus | undefined, now: number): { index?: IndexView } {
  const view = toIndexView(index, now);
  return view ? { index: view } : {};
}

/** Every display decision for one `/query` answer: a refusal view or an answer view. */
export function toAnswerView(answer: RagAnswer, now: number = Date.now()): AnswerViewModel {
  // A Refusal is its own view, never the answer body with citations.
  if (answer.refused) {
    // A guardrail block has no wire flag; its fixed text is the signal (contract `guardrailBlockText`).
    const blocked = answer.answer === GUARDRAIL_BLOCK_TEXT;
    return {
      kind: 'refusal',
      title: blocked ? 'Outside what I can answer' : "Couldn't find an answer",
      body: answer.answer || 'This question could not be answered from the docs.',
      ...(blocked ? {} : { hint: NOT_FOUND_HINT }),
      ...indexField(answer.index, now),
      traceId: answer.traceId,
    };
  }

  const citations = answer.citations.map((citation, position) => toCitationView(citation, position + 1));
  return {
    kind: 'answer',
    body: answer.answer,
    citations,
    ...indexField(answer.index, now),
    traceId: answer.traceId,
  };
}

/** Cap, pause, broken backend, client abort and an access refusal all come through here. */
export function toErrorView(error: RagError, now: number = Date.now()): ErrorView {
  return {
    tone: errorTone(error.kind),
    title: errorTitle(error.kind),
    message: ragErrorMessage(error),
    ...indexField(error.index, now),
  };
}
