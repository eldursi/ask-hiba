// The deployment pages quote texts that the scripts print. An Owner searches the job log for the quoted
// text, so each quoted text must exist in the code that prints it.
//
// Which backtick spans count as printed text (the rule):
//   1. The span sits in a page of docs/deploy/*.md.
//   2. After the rules below, the span still holds 3 or more words. A word is a run of non-space characters.
//   3. The span starts with a letter and holds none of ` $ { } = | + * \ " ` and no / outside a placeholder (code, JSON, formulas and paths).
//      A span that starts with a command word (aws, pnpm, git, curl, brew, python, cd, cdk) is a command.
//   4. A placeholder is removed and splits the span into fragments: `<...>` with the non-space text attached
//      to it, "…", "...", a lone capital letter (as in "N candidates") and a file name with the extension
//      .md or .json (a value that the Owner chose). A leading PASS, WARN or FAIL
//      is removed, because the script adds it from the verdict level.
//   5. Every fragment of 4 or more characters, after trimming spaces and , : ; at its ends, must occur in 1 string
//      literal of a production file, and all fragments of 1 span must occur in the same literal, in the order of
//      the span. Production files are in scripts/, infra/, ingestion/, src/, contracts/ and eval/ (test files
//      excluded). Comments are not string literals, so a comment never matches. A template literal counts through
//      its static parts: `${x}` splits it the same way as a placeholder, so a fragment never spans a `${...}`.
//      Shell scripts count each non-comment line as a literal.
//   A message that another tool prints (AWS CLI, CloudFormation, Lambda) is not in the code. It is listed in
//   EXTERNAL_MESSAGES with the tool that prints it, so a new quoted message needs a decision.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { REPO, repoPath, walkFiles } from './support/repo.js';

const EXTERNAL_MESSAGES = new Set([
  'AUTHORIZED AVAILABLE AVAILABLE', // aws bedrock get-foundation-model-availability, text output
  'Stack with id CDKToolkit does not exist', // aws cloudformation describe-stacks
  "Specified ReservedConcurrentExecutions for function decreases account's UnreservedConcurrentExecution below its minimum value", // CloudFormation, from Lambda
  'Cannot update export AskHibaIngestionStack:ExportsOutputRef... as it is in use by AskHibaRetrievalStack', // CloudFormation
  'Task timed out after 900.00 seconds', // Lambda
]);

const COMMAND_WORDS = /^(aws|pnpm|git|curl|brew|python|cd|cdk)\b/;
const PLACEHOLDER = /(?:<[^>]*>[^\s<]*)+|…|\.\.\.|\b[A-Z]\b|\S+\.(?:md|json)\b/g;

/** The fragments of a quoted text that must occur in the code, or [] when the span is not printed text. */
const printedFragments = (span: string): string[] => {
  const text = span.replace(/^(PASS|WARN|FAIL) /, '');
  const plain = text.replace(PLACEHOLDER, ' ');
  if (text.split(/\s+/).length < 3) return [];
  if (!/^[A-Za-z]/.test(text) || /[`${}=|+*\\"]/.test(text) || plain.includes('/') || COMMAND_WORDS.test(text))
    return [];
  return plain
    .split(/\s{2,}|(?<=\s)\s/)
    .map((f) =>
      f
        .trim()
        .replace(/^[,:;]+|[,:;]+$/g, '')
        .trim(),
    )
    .filter((f) => f.length >= 4);
};

const pages = readdirSync(repoPath('docs/deploy'))
  .filter((name) => name.endsWith('.md'))
  .map((name) => `docs/deploy/${name}`);

// One entry per string literal of the production code. A template literal is 1 entry whose static parts are
// joined by U+0000, so a fragment cannot span a `${...}`. Comments are not literals, so they never match.
const literalsOf = (file: string): string[] => {
  const text = readFileSync(file, 'utf8');
  if (file.endsWith('.sh')) return text.split('\n').filter((line) => !line.trim().startsWith('#'));
  const kind = file.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const out: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) out.push(node.text);
    else if (ts.isTemplateExpression(node))
      out.push([node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join('\0'));
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
};

const literals = ['scripts', 'infra', 'ingestion', 'src', 'contracts', 'eval']
  .flatMap((dir) => walkFiles(repoPath(dir), (name) => /\.(ts|mjs|sh)$/.test(name) && !/\.test\./.test(name)))
  .flatMap(literalsOf);

/** True when 1 literal holds every fragment, in the order of the quoted text. */
const printedBy = (fragments: string[]): boolean =>
  literals.some((literal) => {
    let from = 0;
    for (const fragment of fragments) {
      const at = literal.indexOf(fragment, from);
      if (at === -1) return false;
      from = at + fragment.length;
    }
    return true;
  });

describe('texts that the deployment pages quote as printed', () => {
  it('finds the pages and the code to search', () => {
    expect(pages.length).toBeGreaterThan(3);
    expect(printedBy(['vector index mode could not be read'])).toBe(true);
  });

  it('the rule picks the known refusal text and skips commands', () => {
    expect(printedFragments('vector index mode is unreadable')).toEqual(['vector index mode is unreadable']);
    expect(printedFragments('pnpm run deploy:review --config x y')).toEqual([]);
    expect(printedFragments('no index yet')).toEqual(['no index yet']);
    expect(printedFragments('two words')).toEqual([]);
    expect(printedBy(['vector index mode', 'could not be read'])).toBe(true);
    expect(printedBy(['could not be read', 'vector index mode'])).toBe(false); // the order of the span counts
  });

  it('every quoted printed text occurs in the code that prints it', () => {
    const missing: string[] = [];
    for (const page of pages) {
      const text = readFileSync(join(REPO, page), 'utf8');
      for (const [, span] of text.matchAll(/`([^`\n]+)`/g)) {
        if (EXTERNAL_MESSAGES.has(span!)) continue;
        const fragments = printedFragments(span!);
        if (fragments.length > 0 && !printedBy(fragments))
          missing.push(`${page}: \`${span}\` (no 1 string literal holds ${JSON.stringify(fragments)} in this order)`);
      }
    }
    expect(
      missing,
      'Quote the text exactly as the script prints it, or list another tool in EXTERNAL_MESSAGES',
    ).toEqual([]);
  });
});
