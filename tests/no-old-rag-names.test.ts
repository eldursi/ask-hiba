// The service is called ask-hiba. No tracked file may still use a name form from before the rename:
// the x-rag-* headers, Rag* stack, construct, class and hook names, RAG_* environment variables,
// rag-* resource prefixes, the plugin-rag package names, the /api/rag route and the standalone words
// "rag" and "Rag" in prose ("the rag plugin", "start with Rag"). The upper-case word "RAG"
// (retrieval-augmented generation) is not banned. tests/no-rag-names.test.ts pins a narrower set of
// log and subject terms; this test scans every tracked file for the structural name forms.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { REPO, repoPath } from './support/repo.js';

/** Name forms the rename removed. Each is matched per line, case-sensitive unless it says otherwise. */
const OLD_NAME_PATTERNS: readonly RegExp[] = [
  /x-rag/i, // x-rag-session-id and the other request headers
  /\bRag[A-Z]\w*/, // RagRetrievalStack, RagClient, RagChatWidget
  /\brag[A-Z]\w*/, // ragPlugin, ragErrorMessage
  /\bRAG_[A-Z]\w*/, // RAG_BASE_URL, RAG_LIVE_BUCKET
  /\brag-[a-z0-9][\w-]*/, // rag-query-api, rag-ops-alerts, rag-grounding-guardrail
  /plugin-rag|app-config\.rag|data-rag/, // backstage-plugin-rag, app-config.rag.yaml, data-rag-marker
  /\/api\/rag|[\s"'`(]\/rag\b/, // the old plugin route
  /\b[Rr]ag\b/, // the old name as a plain word: "the rag plugin", "start with Rag", "Rag stacks"
];

/** Text that looks like an old name but is not 1. Removed from a line before the patterns run. */
const ALLOWED_ANYWHERE: readonly { text: string; reason: string }[] = [
  { text: 'rag-system', reason: 'the name of the repository folder' },
  { text: 'no-old-rag-names', reason: 'the file name of this test' },
  { text: 'no-rag-names', reason: 'the file name of the narrower guard test tests/no-rag-names.test.ts' },
  { text: 'the-rag-pipeline', reason: 'a heading anchor for the retrieval-augmented generation pipeline concept' },
];

/** The production account still runs the legacy stacks until the cutover, so these pages must name them. */
const LEGACY_STACKS = ['RagDocsStack', 'RagRetrievalStack', 'RagIngestionStack'];
const ALLOWED_IN_FILE: Record<string, readonly string[]> = {
  'docs/deploy/rename-cutover.md': [...LEGACY_STACKS, 'RagSystem/Query', 'RagCostControl'], // the procedure that deletes the legacy stacks
  'docs/deployer-guide.md': LEGACY_STACKS, // tells the Deployer production still runs them
  'docs/operations.md': [...LEGACY_STACKS, 'legacy `Rag` stacks'], // same; the sentence names the legacy stack prefix
  'docs/adr/0028-aws-names-and-endpoint-discovery-use-ask-hiba.md': ['old `rag` route'], // says what the rename removed
  'tests/no-rag-names.test.ts': ['rag (request|upstream)', 'no old rag names', 'or rag log message'], // the narrower guard names the old log wording it bans
  'docs/when-you-change-something.md': ['old `rag` name forms'], // says what this test looks for
  'docs/system/status-and-risks.md': [...LEGACY_STACKS, 'rag-s3v-kb'], // open risk; the old dev Knowledge Base
};

const THIS_FILE = 'tests/no-old-rag-names.test.ts';
const SKIP_PATH =
  /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|[^/]*\.lock)$|^presentation\/|\.(png|jpe?g|gif|webp|ico|svg|pdf|woff2?|ttf|zip|gz|mp4)$/i;

/** Every old-name hit in `text` as `line:match`, after the allowed text for `file` is removed. */
const findOldNames = (file: string, text: string): string[] => {
  const allowed = [...ALLOWED_ANYWHERE.map((a) => a.text), ...(ALLOWED_IN_FILE[file] ?? [])];
  const hits: string[] = [];
  text.split('\n').forEach((line, i) => {
    const cleaned = allowed.reduce((l, a) => l.split(a).join(''), line);
    for (const pattern of OLD_NAME_PATTERNS) {
      const m = pattern.exec(cleaned);
      if (m) hits.push(`${file}:${i + 1}: ${m[0]}`);
    }
  });
  return hits;
};

const trackedTextFiles = (): string[] =>
  execFileSync('git', ['ls-files', '-z'], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter((f) => f && f !== THIS_FILE && !SKIP_PATH.test(f) && existsSync(repoPath(f)));

describe('no old rag names in tracked files', () => {
  it('flags each old name form in a fixture line', () => {
    const lines = [
      'headers: x-rag-test',
      'new RagRetrievalStack(app)',
      'const url = process.env.RAG_BASE_URL;',
      'name: rag-query-api',
      'import { ragPlugin } from "./plugin";',
      'fetch("/api/rag/query")',
      '"@internal/plugin-rag-backend"',
      'The base URL comes from discoveryApi for the rag plugin.',
      'Requires every synthesized stack name to start with Rag.',
      'so new Rag stacks pass',
    ];
    for (const line of lines) expect(findOldNames('fixture.ts', line), line).not.toEqual([]);
  });

  it('accepts the allowed text and the concept RAG', () => {
    const text =
      'Retrieval-augmented generation (RAG) in the rag-system folder, see no-rag-names and #the-rag-pipeline.';
    expect(findOldNames('fixture.md', text)).toEqual([]);
  });

  it('keeps every file allowance in use', () => {
    for (const [file, names] of Object.entries(ALLOWED_IN_FILE)) {
      const text = readFileSync(repoPath(file), 'utf8');
      for (const name of names)
        expect(text, `${file} no longer contains ${name}; remove the allowance`).toContain(name);
    }
  });

  it('finds no old name in any tracked file', () => {
    const files = trackedTextFiles();
    expect(files.length).toBeGreaterThan(100);
    const hits = files.flatMap((f) => {
      const buf = readFileSync(repoPath(f));
      return buf.includes(0) ? [] : findOldNames(f, buf.toString('utf8'));
    });
    expect(hits).toEqual([]);
  });
});
