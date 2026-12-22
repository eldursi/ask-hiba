// Draft evaluation set candidates for the owner to review. Offline: not on the answer path.
//
//   DRAFT_MODEL_ARN=<eu. inference profile ARN> pnpm run eval:draft [--corpus sample-corpus]
//       [--out evaluation-set-candidates.md] [--pages N] [--pairs 5]
//       [--seed 0] [--region eu-west-1]
//
// 1. Read the `*.md` pages and the `*.html` pages (Confluence, stored as rendered HTML) of a local corpus folder, such
//    as a copy of the Corpus bucket. An HTML page gives its text, not its markup. The source path comes from the
//    metadata `url` when there is one (`spaces/...` for Confluence, the file path for GitLab), like `expectSource`.
//    Skip the metadata files (`*.metadata.json`), the corpus root `README.md` (in `sample-corpus/` it describes the test
//    corpus, not employee knowledge) and deprecated pages (the deprecated filter hides them from retrieval, so a case
//    citing one can only fail).
// 2. Per page, 1 Converse call drafts a factual candidate, plus an exact-identifier candidate when the page declares an
//    identifier. Per random page pair (`--pairs`), 1 call drafts a comparison or multi-part candidate that needs both
//    pages.
// 3. Per candidate, a second call critiques it: answerable from the cited page(s), 1 clear answer, not trivial. A
//    candidate whose `expectAnswerContains` is not on its page is dropped without that call.
// 4. Write every candidate, keeps first and drops last, to a separate file marked `draft, not approved`.
//
// The model is configuration (rule 2): env `DRAFT_MODEL_ARN`, an `eu.` inference profile only (rule 1). A reply that is
// not JSON is skipped and counted, never retried. The run prints the Converse token usage. Drafts are seeds: the owner
// approves each case before it enters `eval/evaluation_set.json` (eval/AGENTS.md).
import { mkdirSync, readFileSync, readdirSync, statSync, existsSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import { Parser } from 'htmlparser2';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_CORPUS = join(ROOT, 'sample-corpus');
export const DEFAULT_OUT = join(ROOT, 'evaluation-set-candidates.md');
// The evaluation set is an owner-approved file: a model never writes it.
const PROTECTED_NAMES = ['evaluation_set.json'];
export const MODEL_ENV = 'DRAFT_MODEL_ARN';
// The same <geo>.<provider>.<model> shape as `assertEuModelArn` (infra/config.ts), but stricter: only `eu.`.
const EU_PROFILE = /^(?:arn:aws:bedrock:[a-z0-9-]+:\d{12}:inference-profile\/)?eu\.[a-z0-9-]+\.[^/\s]+$/;
const FENCE = /^```(?:json)?\s*\n([\s\S]*)\n```$/;
const PAGE_KINDS = ['factual', 'exact-identifier'];
const PAIR_KINDS = ['comparison', 'multi-part'];
const CATEGORY: Record<string, string> = {
  factual: 'factual',
  'exact-identifier': 'exact-identifier',
  comparison: 'multi-hop',
  'multi-part': 'multi-hop',
};
const ID_PREFIX: Record<string, string> = { factual: 'cf', 'exact-identifier': 'ce', 'multi-hop': 'cm' };

const DRAFT_SYSTEM = [
  'You write test cases for an internal documentation assistant. Employees ask it questions in their own words, and it answers from company pages and cites them.',
  '',
  'Rules:',
  '- Write each question the way a busy employee types it into a chat box: short, plain, lower case is fine. Ask about a task or a problem they have ("can I deploy on friday afternoon?"), never about "the document" or "the page".',
  '- Never copy a sentence or a long phrase from the page into the question. Use everyday words. Keep only the names an employee already knows: services, teams, error codes, flags, routes.',
  '- Each question has 1 clear answer that the page states. No yes/no questions, no question whose answer is the page title, no question that needs knowledge outside the page.',
  '- expectAnswerContains is the short answer: 1 to 6 words copied exactly from the page (for example a number with its unit, a team name, a time) that every correct answer must contain.',
  '- rationale is 1 line: what the case tests.',
  '- Reply with JSON only: no prose, no Markdown.',
].join('\n');

export const CRITIC_SYSTEM =
  "You review draft test cases for an internal documentation assistant. Be strict: a weak case wastes the owner's review time. Reply with JSON only: no prose, no Markdown.";

export interface Page {
  /** relative to the corpus root, like `expectSource` in eval/evaluation_set.json */
  readonly path: string;
  readonly text: string;
  /** "value (kind)" */
  readonly identifiers: readonly string[];
}

export interface Candidate {
  readonly kind: string;
  readonly category: string;
  readonly query: string;
  readonly sources: readonly string[];
  /** expectAnswerContains */
  readonly answer: string;
  readonly rationale: string;
  readonly verdict: string;
  readonly reason: string;
}

export const checkModelArn = (value: string | undefined): string => {
  const arn = (value ?? '').trim();
  if (!EU_PROFILE.test(arn))
    throw new Error(`${MODEL_ENV} must be an eu. inference profile ARN or id (got ${JSON.stringify(value ?? null)})`);
  return arn;
};

export const checkOutPath = (path: string): string => {
  if (PROTECTED_NAMES.includes(basename(path))) {
    throw new Error(`refusing to write ${path}: drafts go to a separate file, the owner approves each case`);
  }
  return path;
};

const readText = (path: string): string => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');

const frontMatter = (text: string): Record<string, string> => {
  if (!text.startsWith('---\n')) return {};
  const end = text.indexOf('\n---', 4);
  const lines = end > 0 ? text.slice(4, end).split('\n') : [];
  const out: Record<string, string> = {};
  for (const line of lines) {
    const i = line.indexOf(':');
    const key = (i < 0 ? line : line.slice(0, i)).trim();
    const value = i < 0 ? '' : line.slice(i + 1).trim();
    if (value) out[key] = value;
  }
  return out;
};

/** The text a reader sees on a rendered HTML page: no tags, no script or style bodies. */
export const htmlText = (html: string): string => {
  const parts: string[] = [];
  let skipping = 0;
  const parser = new Parser(
    {
      onopentag(name) {
        if (name === 'script' || name === 'style') skipping += 1;
        parts.push(' ');
      },
      onclosetag(name) {
        if ((name === 'script' || name === 'style') && skipping) skipping -= 1;
        parts.push(' ');
      },
      ontext(data) {
        if (!skipping) parts.push(data);
      },
    },
    { decodeEntities: true },
  );
  parser.write(html);
  parser.end();
  return parts
    .join('')
    .split(/\s+/)
    .filter(Boolean)
    .join(' ')
    .replace(/ ([.,;:!?)])/g, '$1');
};

/**
 * The `expectSource` of a page: a citation is its metadata `url`, so the path is taken from it. A Confluence page: the
 * URL from `spaces/` on. A GitLab page: the file path after `/-/blob/<branch>/`. Else `rel`.
 */
const sourcePath = (url: string, rel: string): string => {
  if (url.includes('/spaces/')) return url.slice(url.indexOf('spaces/'));
  if (url.includes('/-/blob/')) return partition(url.split('/-/blob/')[1] ?? '', '/')[1] || rel;
  return rel;
};

type MetadataValue = { value?: { stringValue?: string; booleanValue?: boolean; stringListValue?: string[] } };

const partition = (text: string, sep: string): [string, string] => {
  const i = text.indexOf(sep);
  return i < 0 ? [text, ''] : [text.slice(0, i), text.slice(i + sep.length)];
};

const listFiles = (dir: string): string[] => {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => (f.endsWith('.md') || f.endsWith('.html')) && statSync(join(dir, f)).isFile())
    .map((f) => f.split(sep).join('/'))
    .sort((a, b) => {
      const pa = a.split('/');
      const pb = b.split('/');
      for (let i = 0; i < Math.min(pa.length, pb.length); i += 1) if (pa[i] !== pb[i]) return pa[i]! < pb[i]! ? -1 : 1;
      return pa.length - pb.length;
    });
};

export const loadPages = (corpus: string): Page[] => {
  const pages: Page[] = [];
  for (const file of listFiles(corpus)) {
    const full = join(corpus, file);
    let rel = relative(corpus, full).split(sep).join('/');
    if (rel === 'README.md') continue;
    let text = readText(full);
    const front = frontMatter(text);
    const metadataFile = `${full}.metadata.json`;
    const attrs: Record<string, MetadataValue> = existsSync(metadataFile)
      ? JSON.parse(readText(metadataFile)).metadataAttributes
      : {};
    if (file.endsWith('.html')) text = htmlText(text);
    rel = sourcePath(attrs.url?.value?.stringValue ?? '', rel);
    if (front.status === 'deprecated' || attrs.deprecated?.value?.booleanValue) continue;
    // The metadata file (`kind#value`) is what a synced corpus has; the front matter (`kind:value`) is the fallback.
    const raw = attrs.identifiers?.value?.stringListValue;
    const pairs = raw?.length
      ? raw.map((i) => partition(i, '#'))
      : (front.identifiers ?? '')
          .split(',')
          .map((i) => i.trim())
          .filter(Boolean)
          .map((i) => partition(i, ':').map((x) => x.trim()) as [string, string]);
    pages.push({ path: rel, text, identifiers: pairs.map(([kind, value]) => `${value} (${kind})`) });
  }
  return pages;
};

/** Mulberry32: a small seeded generator. The same seed gives the same sequence. */
export const seededRng = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** `k` distinct items in random order (partial Fisher-Yates). */
const pick = <T>(items: readonly T[], k: number, rng: () => number): T[] => {
  const copy = [...items];
  for (let i = 0; i < k; i += 1) {
    const j = i + Math.floor(rng() * (copy.length - i));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy.slice(0, k);
};

export const sample = (
  pages: readonly Page[],
  options: { pagesCap: number | null; pairs: number; rng: () => number },
): { pages: Page[]; pairs: [Page, Page][] } => {
  const { pagesCap, pairs, rng } = options;
  const chosen =
    pagesCap && pagesCap < pages.length
      ? pick(pages, pagesCap, rng).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
      : [...pages];
  if (pairs === 0) return { pages: chosen, pairs: [] };
  const total = (chosen.length * (chosen.length - 1)) / 2;
  // Floyd's sampling: distinct indexes with storage proportional to the requested count.
  const indexes = new Set<number>();
  for (let i = total - Math.min(pairs, total); i < total; i += 1) {
    const index = Math.floor(rng() * (i + 1));
    indexes.add(indexes.has(index) ? i : index);
  }
  const sampled: [Page, Page][] = [];
  for (let index of indexes) {
    let first = 0;
    while (index >= chosen.length - first - 1) {
      index -= chosen.length - first - 1;
      first += 1;
    }
    sampled.push([chosen[first]!, chosen[first + index + 1]!]);
  }
  return { pages: chosen, pairs: sampled };
};

const pageBlock = (page: Page): string => `<page path="${page.path}">\n${page.text.trim()}\n</page>`;

const pagePrompt = (page: Page): string => {
  const asks = [
    '- "factual": 1 concrete fact on this page (a number, a time limit, an owner, a rule) that an employee would need while working.',
  ];
  if (page.identifiers.length > 0) {
    asks.push(
      '- "exact-identifier": a question that contains 1 of the identifiers above exactly as written, the way someone asks after seeing it in an alert, a log, a ticket or a config file.',
    );
  }
  const identifiers = page.identifiers.join(', ') || 'none';
  return (
    `${pageBlock(page)}\n\nIdentifiers this page declares: ${identifiers}\n\n` +
    `Write ${asks.length} candidate(s), 1 of each kind:\n${asks.join('\n')}\n\n` +
    'Reply with exactly this JSON shape:\n{"candidates": [{"kind": "factual", "query": "...", "expectAnswerContains": "...", "rationale": "..."}]}'
  );
};

const pairPrompt = (a: Page, b: Page): string => {
  return (
    `${pageBlock(a)}\n\n${pageBlock(b)}\n\n` +
    'Write 1 question that an employee can answer only by reading BOTH pages. Pick the kind that fits:\n' +
    '- "comparison": the same aspect of 2 things, for example who owns each or how each handles a failure.\n' +
    '- "multi-part": 2 or 3 related asks, at least 1 answered only by the first page and at least 1 only by the second; or a 2-step question where 1 page gives the link (a dependency, a team, an error code) and the other gives the answer.\n' +
    'If the pages share nothing an employee would connect, write the most natural question you can and say so in the rationale. Take expectAnswerContains from the page that holds the final answer.\n\n' +
    'Reply with exactly this JSON shape:\n{"kind": "comparison", "query": "...", "expectAnswerContains": "...", "rationale": "..."}'
  );
};

const critiquePrompt = (c: Candidate, pages: readonly Page[]): string => {
  const both = pages.length > 1 ? ' The question needs every page above, not only 1.' : '';
  return (
    `${pages.map(pageBlock).join('\n\n')}\n\n` +
    `Draft case:\ncategory: ${c.category}\nquestion: ${c.query}\nexpected answer contains: ${c.answer}\n\n` +
    'Check all 3:\n' +
    '1. answerable: the page(s) above state the answer; no outside knowledge is needed.\n' +
    '2. 1 clear answer: 2 careful readers of the page(s) give the same answer; the question is not vague.\n' +
    `3. not trivial: the question does not copy the page's wording or a heading, its answer is not the page title, and a real employee could plausibly ask it.${both}\n\n` +
    'Reply with exactly this JSON shape:\n{"verdict": "keep" or "drop", "reason": "1 line; for a drop, name the failed check"}'
  );
};

/** The JSON object in a reply, bare or in 1 ``` fence; null for anything else. */
export const parseReply = (text: string): Record<string, unknown> | null => {
  const body = text.trim();
  const fenced = FENCE.exec(body);
  try {
    const value: unknown = JSON.parse(fenced ? fenced[1]! : body);
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
};

/** The client's settings: SDK retries cover throttling only (5 attempts in all); a reply that is not JSON is never retried. */
const createClient = (region: string): BedrockRuntimeClient => {
  return new BedrockRuntimeClient({ region, maxAttempts: 5, retryMode: 'adaptive' });
};

interface ConverseClient {
  send(command: ConverseCommand): Promise<{
    output?: { message?: { content?: readonly { text?: string }[] } };
    usage?: { inputTokens?: number; outputTokens?: number };
  }>;
}

/** 1 Bedrock Converse call per `ask`, with the token usage summed over the run. */
class Converse {
  inputTokens = 0;
  outputTokens = 0;
  constructor(
    private readonly client: ConverseClient,
    private readonly model: string,
  ) {}

  async ask(system: string, prompt: string, options: { maxTokens: number; temperature: number }): Promise<string> {
    const response = await this.client.send(
      new ConverseCommand({
        modelId: this.model,
        system: [{ text: system }],
        messages: [{ role: 'user', content: [{ text: prompt }] }],
        inferenceConfig: { maxTokens: options.maxTokens, temperature: options.temperature },
      }),
    );
    this.inputTokens += response.usage?.inputTokens ?? 0;
    this.outputTokens += response.usage?.outputTokens ?? 0;
    return (response.output?.message?.content ?? []).map((block) => block.text ?? '').join('');
  }
}

const toCandidate = (item: unknown, kinds: readonly string[], sources: readonly string[]): Candidate | null => {
  if (item === null || typeof item !== 'object') return null;
  const o = item as Record<string, unknown>;
  if (typeof o.kind !== 'string' || !kinds.includes(o.kind)) return null;
  const fields = [o.query, o.expectAnswerContains, o.rationale];
  if (!fields.every((f): f is string => typeof f === 'string' && f.trim() !== '')) return null;
  const [query, answer, rationale] = fields.map((f) => f.trim()) as [string, string, string];
  return { kind: o.kind, category: CATEGORY[o.kind]!, query, sources, answer, rationale, verdict: '', reason: '' };
};

/** Candidates in draft order, and the count of skipped (unparseable) replies or items. */
const draft = async (
  pages: readonly Page[],
  pairs: readonly (readonly [Page, Page])[],
  llm: Converse,
): Promise<{ candidates: Candidate[]; skipped: number }> => {
  const candidates: Candidate[] = [];
  let skipped = 0;
  for (const page of pages) {
    const reply = parseReply(await llm.ask(DRAFT_SYSTEM, pagePrompt(page), { maxTokens: 800, temperature: 0.7 }));
    const items = reply?.candidates;
    if (!Array.isArray(items)) {
      skipped += 1;
      continue;
    }
    const kinds = page.identifiers.length > 0 ? PAGE_KINDS : PAGE_KINDS.slice(0, 1);
    const seen = new Set<string>();
    for (const item of items) {
      const c = toCandidate(item, kinds, [page.path]);
      if (c === null) skipped += 1;
      else if (!seen.has(c.kind)) {
        // 1 per kind: a surplus candidate is ignored
        seen.add(c.kind);
        candidates.push(c);
      }
    }
  }
  for (const [a, b] of pairs) {
    const reply = parseReply(await llm.ask(DRAFT_SYSTEM, pairPrompt(a, b), { maxTokens: 600, temperature: 0.7 }));
    const c = reply ? toCandidate(reply, PAIR_KINDS, [a.path, b.path]) : null;
    if (c === null) skipped += 1;
    else candidates.push(c);
  }
  return { candidates, skipped };
};

// a line break on the page is not a difference
const squash = (s: string): string => s.toLowerCase().split(/\s+/).filter(Boolean).join(' ');
const onPage = (answer: string, pages: readonly Page[]): boolean =>
  pages.some((p) => squash(p.text).includes(squash(answer)));

const critique = async (
  candidates: readonly Candidate[],
  byPath: ReadonlyMap<string, Page>,
  llm: Converse,
): Promise<{ candidates: Candidate[]; skipped: number }> => {
  const out: Candidate[] = [];
  let skipped = 0;
  for (const c of candidates) {
    const pages = c.sources.map((s) => byPath.get(s)!);
    if (!onPage(c.answer, pages)) {
      out.push({ ...c, verdict: 'drop', reason: 'answer text not found in the cited page' });
      continue;
    }
    const reply = parseReply(
      await llm.ask(CRITIC_SYSTEM, critiquePrompt(c, pages), { maxTokens: 200, temperature: 0 }),
    );
    let verdict = reply?.verdict;
    let reason = reply?.reason;
    if ((verdict !== 'keep' && verdict !== 'drop') || typeof reason !== 'string') {
      skipped += 1;
      verdict = 'drop';
      reason = 'no critique: the reply was not JSON';
    }
    out.push({ ...c, verdict: verdict as string, reason: (reason as string).trim() });
  }
  return { candidates: out, skipped };
};

const cell = (text: string): string => text.split(/\s+/).filter(Boolean).join(' ').replaceAll('|', '\\|');

const render = (
  candidates: readonly Candidate[],
  o: { corpus: string; model: string; seed: number; pages: number; pairs: number; today: string },
): string => {
  const lines = [
    '# Evaluation set candidates (model drafts for owner review)',
    '',
    'Status: draft, not approved',
    '',
    // The profile id only: the ARN would put the account id in the file.
    `Made by \`eval/draft-evaluation-set.ts\` on ${o.today} from \`${o.corpus}\`: ${o.pages} pages, ${o.pairs} page pairs, seed ${o.seed}, model profile \`${o.model.split('/').pop()}\`.`,
    'Drafts are seeds, not cases. The owner approves, edits or removes each one before it enters `eval/evaluation_set.json`. Synthetic cases never replace harvested real questions (`eval/AGENTS.md`).',
    'Pair cases list both pages in `expectSource`; `evaluation_set.json` has 1 `expectSource` per case today. `verdict` and `critique` come from a second model call.',
    '',
    '| id | category | query | expectSource | expectAnswerContains | rationale | verdict | critique |',
    '|---|---|---|---|---|---|---|---|',
  ];
  const counters: Record<string, number> = {};
  const sorted = [...candidates].sort((a, b) => Number(a.verdict !== 'keep') - Number(b.verdict !== 'keep')); // stable: keeps first, drops last
  for (const c of sorted) {
    counters[c.category] = (counters[c.category] ?? 0) + 1;
    const id = `${ID_PREFIX[c.category]}${counters[c.category]}${c.category === 'multi-hop' ? ` (${c.kind})` : ''}`;
    const cells = [id, c.category, c.query, c.sources.join('; '), c.answer, c.rationale, c.verdict, c.reason];
    lines.push(`| ${cells.map(cell).join(' | ')} |`);
  }
  return `${lines.join('\n')}\n`;
};

interface DraftDeps {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly client?: ConverseClient;
  readonly out?: (line: string) => void;
  readonly err?: (line: string) => void;
  readonly today?: string;
}

export const main = async (argv: string[], deps: DraftDeps = {}): Promise<number> => {
  const env = deps.env ?? process.env;
  const out = deps.out ?? console.log;
  const err = deps.err ?? console.error;
  const parseCli = () =>
    parseArgs({
      args: argv,
      options: {
        corpus: { type: 'string', default: DEFAULT_CORPUS },
        out: { type: 'string', default: DEFAULT_OUT },
        pages: { type: 'string' },
        pairs: { type: 'string', default: '5' },
        seed: { type: 'string', default: '0' },
        region: { type: 'string', default: 'eu-west-1' },
      },
    });
  let values: ReturnType<typeof parseCli>['values'];
  try {
    ({ values } = parseCli());
  } catch (e) {
    err(`error: ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }
  const num = (name: string, raw: string | undefined): number | null => {
    if (raw === undefined) return null;
    if (!/^\d+$/.test(raw)) throw new Error(`--${name} must be a whole number (got '${raw}')`);
    return Number(raw);
  };
  let model: string;
  let outPath: string;
  let pagesCap: number | null;
  let pairCount: number;
  let seed: number;
  try {
    pagesCap = num('pages', values.pages);
    pairCount = num('pairs', values.pairs) ?? 5;
    seed = num('seed', values.seed) ?? 0;
    model = checkModelArn(env[MODEL_ENV]);
    outPath = checkOutPath(values.out as string);
  } catch (e) {
    err(`error: ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }

  const corpus = values.corpus as string;
  const { pages, pairs } = sample(loadPages(corpus), { pagesCap, pairs: pairCount, rng: seededRng(seed) });
  const llm = new Converse(deps.client ?? createClient(values.region as string), model);
  const drafted = await draft(pages, pairs, llm);
  const reviewed = await critique(drafted.candidates, new Map(pages.map((p) => [p.path, p])), llm);

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(
    outPath,
    render(reviewed.candidates, {
      corpus: basename(corpus),
      model,
      seed,
      pages: pages.length,
      pairs: pairs.length,
      today: deps.today ?? new Date().toISOString().slice(0, 10),
    }),
  );
  const keeps = reviewed.candidates.filter((c) => c.verdict === 'keep').length;
  out(
    `wrote ${outPath}: ${reviewed.candidates.length} candidates (${keeps} keep, ${reviewed.candidates.length - keeps} drop) from ${pages.length} pages and ${pairs.length} pairs`,
  );
  out(`unparseable replies: ${drafted.skipped + reviewed.skipped} (skipped, no retry)`);
  out(`input tokens: ${llm.inputTokens}, output tokens: ${llm.outputTokens}`);
  return 0;
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
