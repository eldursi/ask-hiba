// GitLab content: Markdown normalization, front matter, identifiers, object keys and the metadata file.
// Everything here is deterministic: identical input gives identical text, so the SHA write gate
// sees only real content changes.
import { splitTextLines, trimText, trimTextEnd } from './formats.js';
import { fit } from './metadata.js';

// A metadata `stringListValue` holds 1 to 10 items (Bedrock MetadataAttributeValue).
export const MAX_METADATA_IDENTIFIERS = 10;
// Identifier kinds: `identifierKinds` in contracts/document-metadata.contract.json. Ingestion emits only
// identifiers a document author declares in front matter; it never infers them from prose.
export const IDENTIFIER_KINDS: ReadonlySet<string> = new Set(['jira-key', 'feature-flag', 'route', 'service-repo']);

/** A declared identifier, kept in the metadata file for evaluation drafting. */
interface Identifier {
  readonly kind: string;
  readonly value: string;
}

/** The form in the metadata file: `kind#value`. */
export const identifierKey = (i: Identifier): string => `${i.kind}#${i.value}`;

/** 1 employee-readable Markdown file read from GitLab, before any write. */
export interface SourceDoc {
  readonly path: string; // repo-relative POSIX path, for example "runbooks/deploy.md"
  readonly repo: string; // project path with namespace, for example "platform/runbooks"
  readonly commitSha: string; // the commit the content was read at (provenance, not the SHA write gate)
  readonly content: string; // raw Markdown, front matter included
  readonly url: string; // GitLab blob URL: the citation source URI
  readonly title: string;
  readonly identifiers?: readonly Identifier[];
  readonly blobId?: string; // the file's blob id as read: the change token kept in the sync state
}

const unifyLineEnds = (text: string): string => text.replace(/\r\n?/g, '\n');

/**
 * Canonical text, so that CRLF, trailing spaces and trailing blank lines never look like a content
 * change and cause a re-embed.
 */
export const normalize = (text: string): string => {
  // After the per-line strip, only newlines can trail; the outer trimTextEnd drops them in linear time.
  const body = trimTextEnd(unifyLineEnds(text).split('\n').map(trimTextEnd).join('\n'));
  return body ? `${body}\n` : '';
};

/**
 * A deliberately tiny front-matter subset, NOT general YAML: a first line `---`, then `key: value`
 * lines, then a closing `---` line. Authors use it to declare `title:` and `identifiers:`. A leading
 * BOM and CRLF line ends do not hide the fence. An unclosed fence is plain body.
 */
export const parseFrontMatter = (markdown: string): { meta: ReadonlyMap<string, string>; body: string } => {
  const text = unifyLineEnds(markdown.startsWith('﻿') ? markdown.slice(1) : markdown);
  const lines = text.split('\n');
  if (trimText(lines[0]!) !== '---') return { meta: new Map(), body: text };
  const close = lines.findIndex((line, i) => i > 0 && trimText(line) === '---');
  if (close === -1) return { meta: new Map(), body: text };
  const meta = new Map<string, string>();
  for (const line of lines.slice(1, close)) {
    const colon = line.indexOf(':');
    if (!trimText(line) || colon === -1) continue;
    meta.set(trimText(line.slice(0, colon)), trimText(line.slice(colon + 1)));
  }
  return { meta, body: lines.slice(close + 1).join('\n') };
};

/**
 * A front-matter `identifiers` value: a comma-separated list of `kind:value` (for example
 * `service-repo:payments-api, route:/checkout`). Unknown kinds are dropped; duplicates are dropped,
 * first one kept, order kept.
 */
export const parseIdentifiers = (value: string): readonly Identifier[] => {
  const out: Identifier[] = [];
  const seen = new Set<string>();
  for (const raw of value.split(',')) {
    const token = trimText(raw);
    const colon = token.indexOf(':');
    if (!token || colon === -1) continue;
    const identifier = { kind: trimText(token.slice(0, colon)), value: trimText(token.slice(colon + 1)) };
    if (!IDENTIFIER_KINDS.has(identifier.kind) || !identifier.value || seen.has(identifierKey(identifier))) continue;
    seen.add(identifierKey(identifier));
    out.push(identifier);
  }
  return out;
};

/**
 * The text written to S3 and embedded by the KB: front matter removed (it is metadata, not content)
 * and normalized, so the body SHA is stable across cosmetic edits.
 */
export const cleanMarkdown = (markdown: string): string => normalize(parseFrontMatter(markdown).body);

/** A `.md` file: the only files the importer reads (D-11). */
export const inScope = (path: string): boolean => path.toLowerCase().endsWith('.md');

/** The title: front matter `title`, else the first level-1 heading outside a fenced code block, else the file name. */
export const titleFor = (meta: ReadonlyMap<string, string>, body: string, path: string): string => {
  const title = meta.get('title');
  if (title) return title;
  let fence: string | null = null; // the opening marker of a fenced code block we are inside, else null
  for (const line of splitTextLines(body)) {
    const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    const marker = match?.[1];
    if (marker !== undefined) {
      if (fence === null) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length && /^[ \t]*$/.test(match![2]!)) fence = null;
      continue;
    }
    if (fence === null && line.startsWith('# ')) return trimText(line.slice(2));
  }
  return path.split('/').pop()!;
};

// Front-matter values that mean "this document is deprecated" (case-insensitive).
const DEPRECATED_TRUE = new Set(['true', 'yes', '1', 'deprecated']);
const lowerKeys = (meta: ReadonlyMap<string, string>): ReadonlyMap<string, string> =>
  new Map([...meta].map(([k, v]) => [k.toLowerCase(), trimText(v)]));

/**
 * True when the document declares deprecation (`deprecated: true` or `status: deprecated`). Written on
 * EVERY document (default false), so the retrieval filter keeps live documents.
 */
const frontMatterDeprecated = (meta: ReadonlyMap<string, string>): boolean => {
  const lowered = lowerKeys(meta);
  if (DEPRECATED_TRUE.has((lowered.get('deprecated') ?? '').toLowerCase())) return true;
  return (lowered.get('status') ?? '').toLowerCase() === 'deprecated';
};

/**
 * The KB metadata file (`<file>.metadata.json`): `source`, `commit`, `url`, `title`, `deprecated`
 * (always present, the retrieval filter key), `modified_at` and `identifiers`.
 *
 * `identifiers` is a `STRING_LIST` of the declared front-matter identifiers (`kind#value`), read by
 * evaluation drafting. It is absent when the document declares none and holds the first
 * `MAX_METADATA_IDENTIFIERS`. The budget wins: identifiers are dropped from the end until the file fits
 * (`fit`), so identifiers never hold back a document.
 *
 * `repo` and `path` are absent on purpose: `url` already holds both, and the metadata cap is small (D-44).
 *
 * `modifiedAt` (epoch seconds) is the last commit date of the file (D-282), supplied by the scope adapter.
 */
export const buildMetadata = (doc: SourceDoc, modifiedAt: number): string => {
  const { meta } = parseFrontMatter(doc.content);
  return fit(
    {
      source: 'gitlab',
      commit: doc.commitSha,
      url: doc.url,
      title: doc.title,
      deprecated: frontMatterDeprecated(meta),
      modified_at: modifiedAt,
      identifiers: (doc.identifiers ?? []).slice(0, MAX_METADATA_IDENTIFIERS).map(identifierKey),
    },
    'identifiers',
  );
};
