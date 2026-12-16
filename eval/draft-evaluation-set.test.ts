// The evaluation set drafting assistant. A fake Converse client, zero AWS.
//
// The model drafts candidates, a second call critiques each one, and the owner approves. The script never writes the
// reviewed draft or `evaluation_set.json`, and it calls only an `eu.` inference profile.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { useSpawnTimeout } from '../tests/support/spawn-timeout.js';
import {
  checkModelArn,
  checkOutPath,
  createClient,
  CRITIC_SYSTEM,
  critiquePrompt,
  DEFAULT_OUT,
  DRAFT_SYSTEM,
  htmlText,
  loadPages,
  main,
  MODEL_ENV,
  pagePrompt,
  pairPrompt,
  parseReply,
  sample,
  seededRng,
  type Candidate,
  type Page,
} from './draft-evaluation-set.js';

useSpawnTimeout();

const REPO = fileURLToPath(new URL('../', import.meta.url));
const SAMPLE = join(REPO, 'sample-corpus');
const EU_ARN = 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.anthropic.small-model-v1:0';
const KEEP = '{"verdict": "keep", "reason": "answerable, 1 answer"}';

const tmp = (): string => mkdtempSync(join(tmpdir(), 'draft-'));

const reply = (text: string, inp = 100, out = 20) => ({
  output: { message: { role: 'assistant', content: [{ text }] } },
  usage: { inputTokens: inp, outputTokens: out, totalTokens: inp + out },
  stopReason: 'end_turn',
});

/** Answers like `BedrockRuntimeClient.send(ConverseCommand)`. `drafts` maps a page path to its draft reply text,
 * `pair` is the reply to every pair prompt, and `critiques` maps a query to its critique reply (default: keep). */
function fakeClient(drafts: Record<string, string>, pair = '', critiques: Record<string, string> = {}) {
  const calls: { modelId: string; system: { text: string }[]; messages: { content: { text: string }[] }[]; inferenceConfig: Record<string, unknown> }[] = [];
  const client = {
    async send(command: { input: (typeof calls)[number] }) {
      const input = command.input;
      calls.push(input);
      const prompt = input.messages[0]!.content[0]!.text;
      if (input.system[0]!.text === CRITIC_SYSTEM) {
        const hit = Object.entries(critiques).find(([q]) => prompt.includes(`question: ${q}\n`));
        return reply(hit ? hit[1] : KEEP);
      }
      if (prompt.includes('BOTH')) return reply(pair);
      const hit = Object.entries(drafts).find(([path]) => prompt.includes(`path="${path}"`));
      if (!hit) throw new Error('no draft reply for this prompt');
      return reply(hit[1]);
    },
  };
  return { client, calls };
}

function writeCorpus(root: string): void {
  mkdirSync(join(root, 'services'), { recursive: true });
  writeFileSync(join(root, 'README.md'), '# About this corpus\nA sample corpus for tests.\n');
  writeFileSync(join(root, 'services', 'alpha.md'), '---\ntitle: alpha\nidentifiers: route:/api/alpha\n---\n# alpha\nOwner: Team Red. Tokens last 15 minutes.\n');
  writeFileSync(join(root, 'services', 'beta.md'), '# beta\nOwner: Team Blue. Logs are kept 90 days.\n');
  writeFileSync(join(root, 'services', 'old.md'), '---\ntitle: old\nstatus: deprecated\n---\n# old\nGone.\n');
  writeFileSync(
    join(root, 'services', 'beta.md.metadata.json'),
    JSON.stringify({ metadataAttributes: { identifiers: { value: { stringListValue: ['feature-flag#beta_flag'], type: 'STRING_LIST' } } } }),
  );
}

const CONFLUENCE_URL = 'https://example.atlassian.net/wiki/spaces/ENG/pages/98004/Auth+token+lifetimes';

/** A Confluence page as the exporter stores it in the Corpus bucket: rendered HTML plus a metadata file. */
function writeHtmlPage(root: string, deprecated = false, name = '98004'): void {
  mkdirSync(join(root, 'confluence', 'ENG'), { recursive: true });
  writeFileSync(
    join(root, 'confluence', 'ENG', `${name}.html`),
    '<div class="conf-macro"><table><tr><th><p>Owner</p></th><td><p>Team Identity</p></td></tr></table><style>p { color: red; }</style>' +
      '<p>Refresh tokens last <strong>30 days</strong>.</p><script>var x = 1;</script></div>',
  );
  writeFileSync(
    join(root, 'confluence', 'ENG', `${name}.html.metadata.json`),
    JSON.stringify({
      metadataAttributes: {
        deprecated: { value: { booleanValue: deprecated, type: 'BOOLEAN' } },
        url: { value: { stringValue: CONFLUENCE_URL.replace('98004', name), type: 'STRING' } },
      },
    }),
  );
}

const cand = (kind: string, query: string, answer: string, rationale = 'tests 1 fact') => ({ kind, query, expectAnswerContains: answer, rationale });

describe('model ARN guard', () => {
  it('accepts an eu. inference profile ARN or id', () => {
    expect(checkModelArn(EU_ARN)).toBe(EU_ARN);
    expect(checkModelArn('eu.anthropic.small-model-v1:0')).toBe('eu.anthropic.small-model-v1:0');
  });
  it('refuses anything that is not an eu. inference profile', () => {
    for (const bad of [
      undefined,
      '',
      '  ',
      'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/us.anthropic.small-model-v1:0',
      'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/global.anthropic.small-model-v1:0',
      'apac.anthropic.small-model-v1:0',
      'arn:aws:bedrock:eu-west-1::foundation-model/anthropic.small-model-v1:0',
      'arn:aws:bedrock:eu-west-1:111122223333:application-inference-profile/abc123',
      'anthropic.small-model-v1:0',
    ]) {
      expect(() => checkModelArn(bad), String(bad)).toThrow();
    }
  });
});

describe('output path guard', () => {
  it('refuses the evaluation set', () => {
    for (const bad of [
      join(REPO, 'eval', 'evaluation_set.json'),
      join(REPO, 'eval', 'company', 'evaluation_set.json'),
      'elsewhere/evaluation_set.json',
    ]) {
      expect(() => checkOutPath(bad), bad).toThrow();
    }
  });
  it('accepts the candidates file', () => {
    expect(checkOutPath(DEFAULT_OUT)).toBe(DEFAULT_OUT);
    expect(DEFAULT_OUT.endsWith('evaluation-set-candidates.md')).toBe(true);
  });
});

describe('loadPages', () => {
  it('reads content pages with paths relative to the corpus root', () => {
    const pages = new Map(loadPages(SAMPLE).map((p) => [p.path, p]));
    expect(pages.has('services/checkout-api.md')).toBe(true);
    expect(pages.has('README.md')).toBe(false); // describes the sample corpus, not employee knowledge
    expect(pages.has('runbooks/incident-response-legacy.md')).toBe(false); // deprecated: retrieval hides it
    expect([...pages.keys()].some((p) => p.endsWith('.json'))).toBe(false);
    expect(pages.size).toBe(9);
  });

  it('identifiers come from the metadata file or the front matter', () => {
    const root = tmp();
    writeCorpus(root);
    const pages = new Map(loadPages(root).map((p) => [p.path, p]));
    expect([...pages.keys()].sort()).toEqual(['services/alpha.md', 'services/beta.md']);
    expect(pages.get('services/alpha.md')!.identifiers).toEqual(['/api/alpha (route)']);
    expect(pages.get('services/beta.md')!.identifiers).toEqual(['beta_flag (feature-flag)']);
    const checkout = loadPages(SAMPLE).find((p) => p.path === 'services/checkout-api.md')!;
    expect(checkout.identifiers).toContain('new_checkout_v2 (feature-flag)');
  });

  it('reads an HTML page as text under its Confluence path', () => {
    const root = tmp();
    writeHtmlPage(root);
    writeHtmlPage(root, true, '98009');
    const pages = loadPages(root);
    expect(pages.map((p) => p.path)).toEqual(['spaces/ENG/pages/98004/Auth+token+lifetimes']);
    const text = pages[0]!.text;
    for (const part of ['Owner', 'Team Identity', 'Refresh tokens last 30 days.']) expect(text).toContain(part);
    for (const markup of ['<', '>', 'conf-macro', 'color: red', 'var x']) expect(text).not.toContain(markup);
  });

  it('a GitLab page in a corpus bucket copy takes its path from its URL', () => {
    // The bucket key has the prefix, group and project; the cited link is the blob URL.
    const root = tmp();
    const dir = join(root, 'gitlab', 'acme', 'handbook', 'runbooks');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'deploy.md'), '# deploy\nRollback takes 10 minutes.\n');
    writeFileSync(
      join(dir, 'deploy.md.metadata.json'),
      JSON.stringify({ metadataAttributes: { url: { value: { stringValue: 'https://gitlab.example.com/acme/handbook/-/blob/main/runbooks/deploy.md', type: 'STRING' } } } }),
    );
    expect(loadPages(root).map((p) => p.path)).toEqual(['runbooks/deploy.md']);
  });

  it('reads the sample Confluence pages', () => {
    const pages = new Map(loadPages(join(REPO, 'sample-confluence', 'corpus')).map((p) => [p.path, p]));
    const page = pages.get('spaces/ENG/pages/98004/Auth+token+lifetimes');
    expect(page).toBeDefined();
    expect(page!.text).toContain('30 days');
  });

  it('reads Markdown saved with CRLF line endings: front matter still works', () => {
    const root = tmp();
    mkdirSync(join(root, 's'), { recursive: true });
    writeFileSync(join(root, 's', 'win.md'), '---\r\ntitle: win\r\nidentifiers: route:/api/win\r\n---\r\n# win\r\nOwner: Team Green.\r\n');
    writeFileSync(join(root, 's', 'old.md'), '---\r\nstatus: deprecated\r\n---\r\n# old\r\nGone.\r\n');
    const pages = loadPages(root);
    expect(pages.map((p) => p.path)).toEqual(['s/win.md']);
    expect(pages[0]!.identifiers).toEqual(['/api/win (route)']);
    expect(pages[0]!.text).not.toContain('\r');
  });
});

describe('htmlText', () => {
  it('keeps decoded text, skips script and style bodies, and joins entity fragments', () => {
    const text = htmlText("<p>We don&#39;t <b>retry</b>.</p><script>var a = '<p>';</script><style>p{x:y}</style><p>a &lt; b &amp; c</p>");
    expect(text).toBe("We don't retry. a < b & c");
  });
  it('puts a space at every tag and removes a space before closing punctuation', () => {
    expect(htmlText('<td>one</td><td>two</td><p>see <i>x</i> .</p>')).toBe('one two see x.');
  });
  it('the 10 sample Confluence pages come out as text', () => {
    const dir = join(REPO, 'sample-confluence', 'bodies');
    const files = readdirSync(dir).filter((f) => f.endsWith('.html'));
    expect(files).toHaveLength(10);
    for (const file of files) {
      const text = htmlText(readFileSync(join(dir, file), 'utf8'));
      expect(text.length, file).toBeGreaterThan(0);
      for (const markup of ['<p', '<div', '<span', '<script', '<style']) expect(text, `${file} ${markup}`).not.toContain(markup);
    }
    const failover = htmlText(readFileSync(join(dir, '99002.html'), 'utf8'));
    expect(failover).toContain('replay_lsn) < 16'); // the SQL comparison survives, decoded
    expect(failover).toContain('--candidate <replica>');
    expect(failover).toContain('Zoë Müller');
  });
});

describe('sampling', () => {
  const PAGES: Page[] = Array.from({ length: 6 }, (_, i) => ({ path: `p${i}.md`, text: `text ${i}`, identifiers: [] }));

  it.each([0, 5])('samples 10,000 pages with %i pairs within a 128 MiB heap', (count) => {
    // A separate process bounds memory without risking the test runner's heap.
    const output = execFileSync(process.execPath, ['--max-old-space-size=128', '--import', 'tsx', '--input-type=module', '--eval', `
      import { sample, seededRng } from ${JSON.stringify(new URL('./draft-evaluation-set.ts', import.meta.url).href)};
      const pages = Array.from({ length: 10_000 }, (_, i) => ({ path: i + '.md', text: '', identifiers: [] }));
      const result = sample(pages, { pagesCap: null, pairs: ${count}, rng: seededRng(7) });
      console.log(JSON.stringify({ pages: result.pages.length, pairs: result.pairs.map(([a, b]) => [a.path, b.path]) }));
    `], { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'] });
    const result = JSON.parse(output) as { pages: number; pairs: [string, string][] };
    expect(result.pages).toBe(10_000);
    expect(result.pairs).toHaveLength(count);
    expect(new Set(result.pairs.map(([a, b]) => `${a}|${b}`)).size).toBe(count);
    for (const [a, b] of result.pairs) {
      expect(a).not.toBe(b);
      for (const path of [a, b]) expect(Number.parseInt(path)).toBeGreaterThanOrEqual(0);
      for (const path of [a, b]) expect(Number.parseInt(path)).toBeLessThan(10_000);
    }
  });

  it.each([0, 1, 4])('returns every distinct pair once for a %i-page corpus', (size) => {
    const { pairs } = sample(PAGES.slice(0, size), { pagesCap: null, pairs: 100, rng: seededRng(7) });
    const keys = pairs.map(([a, b]) => `${a.path}|${b.path}`).sort();
    expect(keys).toEqual(size < 2 ? [] : ['p0.md|p1.md', 'p0.md|p2.md', 'p0.md|p3.md', 'p1.md|p2.md', 'p1.md|p3.md', 'p2.md|p3.md']);
  });

  it('the same seed gives the same pages and pairs', () => {
    const first = sample(PAGES, { pagesCap: 4, pairs: 3, rng: seededRng(7) });
    expect(sample(PAGES, { pagesCap: 4, pairs: 3, rng: seededRng(7) })).toEqual(first);
    expect(first.pages).toHaveLength(4);
    expect(first.pairs).toHaveLength(3);
    const keys = first.pairs.map(([a, b]) => `${a.path}|${b.path}`);
    expect(new Set(keys).size).toBe(3);
    for (const [a, b] of first.pairs) {
      expect(a.path).not.toBe(b.path);
      expect(first.pages).toContain(a);
      expect(first.pages).toContain(b);
    }
  });
  it('pairs are capped by the distinct pairs that exist', () => {
    const { pages, pairs } = sample(PAGES.slice(0, 2), { pagesCap: null, pairs: 5, rng: seededRng(1) });
    expect([pages.length, pairs.length]).toEqual([2, 1]);
  });
  it('a page cap of 0 or none means no cap', () => {
    expect(sample(PAGES, { pagesCap: 0, pairs: 0, rng: seededRng(1) }).pages).toHaveLength(6);
    expect(sample(PAGES, { pagesCap: null, pairs: 0, rng: seededRng(1) }).pages).toHaveLength(6);
  });
});

describe('prompts', () => {
  const PAGE: Page = { path: 'services/alpha.md', text: 'Owner: Team Red.', identifiers: ['/api/alpha (route)'] };

  it('the system prompt asks for employee phrasing, no copying and JSON only', () => {
    for (const phrase of ['employee', 'Never copy', 'JSON only', 'expectAnswerContains']) expect(DRAFT_SYSTEM).toContain(phrase);
  });
  it('a page prompt carries the path and text, and asks for an identifier case only when one exists', () => {
    const prompt = pagePrompt(PAGE);
    for (const part of ['path="services/alpha.md"', 'Owner: Team Red.', '/api/alpha (route)', '"factual"', '"exact-identifier"']) expect(prompt).toContain(part);
    const plain = pagePrompt({ path: 'services/beta.md', text: 'Owner: Team Blue.', identifiers: [] });
    expect(plain).toContain('"factual"');
    expect(plain).not.toContain('"exact-identifier"');
  });
  it('a pair prompt needs both pages', () => {
    const prompt = pairPrompt(PAGE, { path: 'services/beta.md', text: 'Owner: Team Blue.', identifiers: [] });
    for (const part of ['path="services/alpha.md"', 'path="services/beta.md"', 'BOTH', '"comparison"', '"multi-part"']) expect(prompt).toContain(part);
  });
  it('a critique prompt names the 3 checks and the candidate', () => {
    const c: Candidate = { kind: 'factual', category: 'factual', query: 'who owns alpha?', sources: ['services/alpha.md'], answer: 'Team Red', rationale: 'owner', verdict: '', reason: '' };
    const prompt = critiquePrompt(c, [PAGE]);
    for (const part of ['question: who owns alpha?\n', 'Team Red', 'path="services/alpha.md"', 'answerable', '1 clear answer', 'not trivial', '"keep"', '"drop"']) expect(prompt).toContain(part);
  });
});

describe('parseReply', () => {
  it('accepts bare JSON and JSON in a fence', () => {
    expect(parseReply('{"a": 1}')).toEqual({ a: 1 });
    expect(parseReply('  ```json\n{"a": 1}\n```  ')).toEqual({ a: 1 });
    expect(parseReply('```\n{"a": 1}\n```')).toEqual({ a: 1 });
  });
  it('rejects malformed or wrapped replies', () => {
    for (const bad of ['', 'Sure! Here it is:', 'Here: {"a": 1}', '{"a": 1} hope this helps', '{"a": 1', '```json\n{"a": 1}', '[1, 2]', 'null', '"text"', '```json\nnot json\n```']) {
      expect(parseReply(bad), bad).toBeNull();
    }
  });
});

describe('client', () => {
  it('retries throttling up to 5 attempts in all, adaptive', async () => {
    const client = createClient('eu-west-1');
    expect(await client.config.maxAttempts()).toBe(5);
    const mode = client.config.retryMode;
    expect(typeof mode === 'function' ? await mode() : mode).toBe('adaptive');
    expect(await client.config.region()).toBe('eu-west-1');
  });
});

describe('end to end', () => {
  async function runMain(client: { send(c: never): Promise<unknown> }, extra: string[] = [], envArn: string | null = EU_ARN) {
    const root = tmp();
    writeCorpus(join(root, 'corpus'));
    const out = join(root, 'candidates.md');
    const lines: string[] = [];
    const errs: string[] = [];
    const env = envArn === null ? {} : { [MODEL_ENV]: envArn };
    const code = await main(['--corpus', join(root, 'corpus'), '--out', out, '--pairs', '1', '--seed', '3', ...extra], {
      env,
      client: client as never,
      out: (l) => lines.push(l),
      err: (l) => errs.push(l),
      today: '2026-12-11',
    });
    return { code, text: existsSync(out) ? readFileSync(out, 'utf8') : null, stdout: lines.join('\n'), stderr: errs.join('\n') };
  }

  it('writes the candidates file with keeps first and drops last', async () => {
    const { client, calls } = fakeClient(
      {
        'services/alpha.md': JSON.stringify({ candidates: [cand('factual', 'how long do alpha tokens last?', '15 minutes'), cand('exact-identifier', 'what serves /api/alpha?', 'Team Red')] }),
        'services/beta.md':
          '```json\n' +
          JSON.stringify({ candidates: [cand('factual', 'how long do we keep beta logs?', '90 days'), cand('exact-identifier', 'what is beta_flag for?', 'a phrase that is not on the page')] }) +
          '\n```',
      },
      JSON.stringify(cand('comparison', 'who owns alpha and who owns beta?', 'Team Blue', 'needs both')),
      { 'how long do we keep beta logs?': '{"verdict": "drop", "reason": "trivial: copies the heading"}' },
    );
    const { code, text, stdout } = await runMain(client);
    expect(code).toBe(0);
    const lines = text!.split('\n');
    expect(lines[2]).toBe('Status: draft, not approved');
    expect(text).toContain('Made by `eval/draft-evaluation-set.ts` on 2026-12-11');
    expect(text).toContain('model profile `eu.anthropic.small-model-v1:0`');
    expect(text).not.toContain('111122223333'); // the account id stays out of the file
    expect(text).toContain('| id | category | query | expectSource | expectAnswerContains | rationale | verdict | critique |');
    const rows = lines.filter((l) => l.startsWith('| c'));
    expect(rows.map((r) => r.split('|')[1]!.trim())).toEqual(['cf1', 'ce1', 'cm1 (comparison)', 'cf2', 'ce2']);
    expect(rows.map((r) => r.split('|')[7]!.trim())).toEqual(['keep', 'keep', 'keep', 'drop', 'drop']);
    expect(text).toContain('| cm1 (comparison) | multi-hop | who owns alpha and who owns beta? | services/alpha.md; services/beta.md | Team Blue | needs both | keep |');
    expect(rows[3]).toContain('trivial: copies the heading');
    expect(rows[4]).toContain('answer text not found in the cited page');
    // 2 page drafts + 1 pair draft + 4 critiques: ce2 fails the literal check, so it gets no critique call.
    expect(calls).toHaveLength(7);
    expect(stdout).toContain('input tokens: 700, output tokens: 140');
    for (const call of calls) {
      expect(call.modelId).toBe(EU_ARN);
      expect(call.inferenceConfig).toHaveProperty('maxTokens');
    }
  });

  it('drafts from an HTML page with its text, not its markup', async () => {
    const path = 'spaces/ENG/pages/98004/Auth+token+lifetimes';
    const { client, calls } = fakeClient({ [path]: JSON.stringify({ candidates: [cand('factual', 'how long is a refresh token good for?', '30 days')] }) });
    const root = tmp();
    writeHtmlPage(join(root, 'corpus'));
    const out = join(root, 'candidates.md');
    const code = await main(['--corpus', join(root, 'corpus'), '--out', out, '--pairs', '0'], { env: { [MODEL_ENV]: EU_ARN }, client: client as never, out: () => {}, err: () => {} });
    expect(code).toBe(0);
    expect(calls).toHaveLength(2); // 1 draft, 1 critique: "30 days" is in the page text
    expect(calls[0]!.messages[0]!.content[0]!.text).not.toContain('<td>');
    expect(readFileSync(out, 'utf8')).toContain(`| cf1 | factual | how long is a refresh token good for? | ${path} | 30 days | tests 1 fact | keep |`);
  });

  it('an unparseable reply is skipped and counted, with no retry', async () => {
    const { client, calls } = fakeClient(
      { 'services/alpha.md': 'I cannot help with that.', 'services/beta.md': JSON.stringify({ candidates: [cand('factual', 'beta logs?', '90 days')] }) },
      '',
      { 'beta logs?': 'keep it' },
    );
    const { code, text, stdout } = await runMain(client, ['--pairs', '0']);
    expect(code).toBe(0);
    expect(calls).toHaveLength(3); // 2 drafts, 1 critique, no retry
    expect(stdout).toContain('unparseable replies: 2');
    expect(text).toContain('| cf1 | factual | beta logs? | services/beta.md | 90 days | tests 1 fact | drop | no critique: the reply was not JSON |');
  });

  it('a candidate with missing fields counts as unparseable', async () => {
    const { client, calls } = fakeClient({
      'services/alpha.md': JSON.stringify({ candidates: [{ kind: 'factual', query: 'x?' }] }),
      'services/beta.md': JSON.stringify({ something: 'else' }),
    });
    const { code, text, stdout } = await runMain(client, ['--pairs', '0']);
    expect(code).toBe(0);
    expect(calls).toHaveLength(2);
    expect(stdout).toContain('unparseable replies: 2');
    expect(text!.split('\n').filter((l) => l.startsWith('| c'))).toEqual([]);
  });

  it('refuses a missing or non-eu model before any call', async () => {
    for (const arn of [null, 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/us.anthropic.x-v1:0']) {
      const { client, calls } = fakeClient({});
      const r = await runMain(client, [], arn);
      expect(r.code, String(arn)).toBe(2);
      expect(r.text).toBeNull();
      expect(calls).toEqual([]);
    }
  });

  it('refuses to write the evaluation set before any call', async () => {
    const { client, calls } = fakeClient({});
    const root = tmp();
    writeCorpus(join(root, 'corpus'));
    const target = resolve(root, 'evaluation_set.json');
    const code = await main(['--corpus', join(root, 'corpus'), '--out', target], { env: { [MODEL_ENV]: EU_ARN }, client: client as never, out: () => {}, err: () => {} });
    expect(code).toBe(2);
    expect(existsSync(target)).toBe(false);
    expect(calls).toEqual([]);
  });
});
