// Links each `[n]` marker in an answer to source n: a remark plugin for react-markdown.
import type { CitationView } from './answer-view-model.js';

/** The link title of a `[n]` marker, which is also its screen-reader name: "Source n". */
const markerTitle = (sourceNumber: number | string): string => {
  return `Source ${sourceNumber}`;
};

/** The attribute `citationLinker` puts on each link it makes: text written in an answer cannot set it. */
export const MARKER_ATTRIBUTE = 'data-ask-hiba-marker';

/**
 * The few fields of a Markdown syntax tree node (mdast, the tree react-markdown parses into) that
 * the citation linker reads and writes.
 */
interface MarkdownNode {
  type: string;
  value?: string;
  url?: string;
  title?: string | null;
  data?: { hProperties: Record<string, string> };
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
const splitMarkers = (text: string, hrefFor: (sourceNumber: number) => string | null): MarkdownNode[] => {
  const nodes: MarkdownNode[] = [];
  let textStart = 0;
  for (const match of text.matchAll(/\[(\d+)\]/g)) {
    const [marker, sourceNumber = ''] = match;
    const href = hrefFor(Number(sourceNumber));
    if (!href) continue;
    if (match.index > textStart) nodes.push({ type: 'text', value: text.slice(textStart, match.index) });
    nodes.push({
      type: 'link',
      url: href,
      title: markerTitle(sourceNumber),
      data: { hProperties: { [MARKER_ATTRIBUTE]: 'true' } },
      children: [{ type: 'text', value: sourceNumber }],
    });
    textStart = match.index + marker.length;
  }
  if (textStart < text.length) nodes.push({ type: 'text', value: text.slice(textStart) });
  return nodes;
};

/** Replaces each text node under `node` with its `splitMarkers` pieces, skipping `NO_MARKERS_INSIDE`. */
const linkMarkersUnder = (node: MarkdownNode, hrefFor: (sourceNumber: number) => string | null): void => {
  if (!node.children || NO_MARKERS_INSIDE.has(node.type)) return;
  node.children = node.children.flatMap((child) => {
    if (child.type === 'text') return splitMarkers(child.value ?? '', hrefFor);
    linkMarkersUnder(child, hrefFor);
    return [child];
  });
};

/**
 * A remark plugin (for react-markdown's `remarkPlugins`) that links each `[n]` marker in the
 * answer to source n, when that source has a web link. It works on the parsed tree, so code,
 * existing links, reference links and their definitions keep their `[n]` as written. The URL is
 * normalised by `new URL`, which percent-encodes a space or a quote.
 */
export const citationLinker = (citations: CitationView[]): (() => (tree: MarkdownNode) => void) => {
  const hrefFor = (sourceNumber: number): string | null => {
    const href = citations[sourceNumber - 1]?.href;
    return href ? new URL(href).href : null;
  };
  return () => (tree) => linkMarkersUnder(tree, hrefFor);
};
