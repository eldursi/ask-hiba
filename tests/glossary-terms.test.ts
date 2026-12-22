// No live document uses a retired word. Each word here has no other meaning
// in this repo, so a hit is always the old term; GLOSSARY.md (the agent file of terms and _Avoid_ lists)
// names the word to use instead, and docs/glossary.md defines each term for readers.
// Words that are fine in another meaning (user, owner, query, trace, edge, drift, execution) are not
// checked here: a sentence must be read to judge them.
import { describe, it, expect } from 'vitest';
import { LIVE_DOCS, readDoc } from './support/live-docs.js';

/** Retired word → the regular expression that finds it (case-insensitive). */
const RETIRED: Record<string, RegExp> = {
  watermark: /watermark/i,
  tombstone: /tombstone/i,
  'kill switch': /kill[- ]?switch/i,
  'circuit breaker': /circuit[- ]breaker|\bbreaker\b/i,
  lease: /\blease[sd]?\b/i,
  spine: /\bspine\b/i,
  'golden set': /golden[ _-]set/i,
  answerability: /answerability/i,
  'fitness test': /fitness/i,
  quarantine: /quarantin/i,
  pacer: /\bpacer\b/i,
  'launch gate': /launch gate/i,
  'gate 2': /\bgate 2\b/i,
  'answer lane': /answer lane/i,
  QueryClassification: /QueryClassification/,
  'proxy secret': /proxy[ -]secret/i,
  approver: /\bapprovers?\b/i,
  'operator pause': /operator pause|withdrawal pause|freshness pause|freshness gate/i,
  'emergency stop': /emergency stop/i,
  'eval harness': /eval harness/i,
  'smoke test': /smoke[ -]test/i,
  'composition root': /composition root/i,
  'one-way door': /one-way door/i,
  'blast radius': /blast radius/i,
  'sealed token': /sealed (session|token)/i,
  'model residency': /model residency/i,
  'retrieval trace': /retrieval trace|TraceEvent/i,
  'source owner': /source owner/i,
  'four planes': /four planes|target stack/i,
  'incremental sync': /incremental sync/i,
};

/** This file holds the _Avoid_ lists, so it names every retired word on purpose. */
const SKIP = ['GLOSSARY.md'];

/** `file:word` → why the old word stays there. Keep this short: each entry quotes history. */
const ALLOWED: Record<string, string> = {};

describe('live docs use the glossary words', () => {
  it('has no retired word outside the glossary', () => {
    const hits: string[] = [];
    for (const doc of LIVE_DOCS) {
      if (SKIP.includes(doc)) continue;
      readDoc(doc)
        .split('\n')
        .forEach((line, i) => {
          for (const [word, re] of Object.entries(RETIRED)) {
            if (re.test(line) && !ALLOWED[`${doc}:${word}`])
              hits.push(`${doc}:${i + 1} "${word}": ${line.trim().slice(0, 90)}`);
          }
        });
    }
    expect(hits, 'Use the GLOSSARY.md word, or add a `file:word` entry with its reason to ALLOWED.').toEqual([]);
  });

  it('checks the docs that hold the most terms', () => {
    for (const doc of [
      'AGENTS.md',
      'docs/RUNBOOK.md',
      'docs/system/architecture.md',
      'docs/glossary.md',
      'presentation/slidev/slides.md',
    ])
      expect(LIVE_DOCS).toContain(doc);
  });

  it('names the same terms, in the same order, in the agent file and the reader glossary', () => {
    const agentTerms = [...readDoc('GLOSSARY.md').matchAll(/^- \*\*(.+?)\*\*/gm)].map((m) => m[1]);
    const readerTerms = [...readDoc('docs/glossary.md').matchAll(/^\?\?\? note "(.+)"$/gm)].map(
      (m) => m[1].split(': ')[0],
    ); // title is "Term: short definition"
    expect(agentTerms.length).toBeGreaterThan(0);
    expect(agentTerms).toEqual(readerTerms);
  });

  it('gives every glossary term its own <a id="..."> anchor in docs/glossary.md', () => {
    const slug = (term: string) =>
      term
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
    const glossary = readDoc('docs/glossary.md');
    const terms = [...readDoc('GLOSSARY.md').matchAll(/^- \*\*(.+?)\*\*/gm)].map((m) => m[1]!);
    const missing = terms.filter((term) => !glossary.includes(`<a id="${slug(term)}"></a>`));
    expect(missing, 'Add <a id="<slug>"></a> above each term in docs/glossary.md').toEqual([]);
  });
});
