// Each evaluation set case (eval/evaluation_set.json) names an expectSource in sample-corpus/ and a phrase the
// answer must contain. A renamed document or a reworded sentence would fail the live eval as if the
// system answered wrongly, so the inputs are checked offline here.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoPath } from './support/repo.js';
import { citesSource } from '../eval/live-runner.mjs';

const CORPUS = repoPath(join('sample-corpus'));
const CONFLUENCE = repoPath(join('sample-confluence', 'corpus'));

// A GitLab case names a path in sample-corpus/. A Confluence case names the end of the page URL
// (`spaces/<SPACE>/pages/<id>/<Title>`), because the citation link is the metadata `url`.
// Returns the text a reader sees: Confluence HTML loses its tags.
const sourceText = (expectSource: string): string => {
  const page = /^spaces\/([^/]+)\/pages\/(\d+)\//.exec(expectSource);
  if (!page) return readFileSync(join(CORPUS, expectSource), 'utf8');
  const file = join(CONFLUENCE, page[1]!, `${page[2]}.html`);
  const metadata = JSON.parse(readFileSync(`${file}.metadata.json`, 'utf8'));
  const url: string = metadata.metadataAttributes.url.value.stringValue;
  if (!citesSource(url, expectSource)) throw new Error(`${file} has url ${url}, not ...${expectSource}`);
  return readFileSync(file, 'utf8').replace(/<[^>]+>/g, ' ');
};

type Case = { id: string; category: string; query: string; expectSource?: string; expectAnswerContains?: string };

const cases: Case[] = (() => {
  const raw = JSON.parse(readFileSync(repoPath(join('eval', 'evaluation_set.json')), 'utf8')) as
    | Case[]
    | { cases: Case[] };
  const list = Array.isArray(raw) ? raw : raw.cases;
  // An empty set would make every assertion below vacuously true.
  expect(list.length, 'evaluation_set.json parsed to no cases - it changed shape').toBeGreaterThan(0);
  return list;
})();

const sourced = cases.filter((c) => c.expectSource);

describe('every evaluation case matches the corpus it is written against', () => {
  it('has sourced cases to check', () => {
    expect(sourced.length).toBeGreaterThan(0);
  });

  it.each(sourced.map((c) => [c.id, c] as const))('%s cites a document that exists', (_id, c) => {
    expect(
      () => sourceText(c.expectSource!),
      `${c.id} expects ${c.expectSource}, which is not in sample-corpus/ or sample-confluence/corpus/`,
    ).not.toThrow();
  });

  it.each(sourced.filter((c) => c.expectAnswerContains).map((c) => [c.id, c] as const))(
    '%s expects text the cited document actually contains',
    (_id, c) => {
      const body = sourceText(c.expectSource!).replace(/\s+/g, ' ');
      expect(
        body.toLowerCase(),
        `${c.id} expects the answer to contain ${JSON.stringify(c.expectAnswerContains)}, but ` +
          `${c.expectSource} no longer says it. Either the corpus changed or the case is stale - ` +
          `fix it here, not after a live eval blames the retriever.`,
      ).toContain(c.expectAnswerContains!.toLowerCase());
    },
  );

  // The live eval scores a case by the cited link, the metadata `url`, with `citesSource`
  // (a path-boundary suffix match). A case whose seeded url does not match can never pass live.
  it.each(sourced.map((c) => [c.id, c] as const))('%s matches its seeded metadata url', (_id, c) => {
    const page = /^spaces\/([^/]+)\/pages\/(\d+)\//.exec(c.expectSource!);
    const metadataPath = page
      ? join(CONFLUENCE, page[1]!, `${page[2]}.html.metadata.json`)
      : join(CORPUS, `${c.expectSource}.metadata.json`);
    const url: string = JSON.parse(readFileSync(metadataPath, 'utf8')).metadataAttributes.url.value.stringValue;
    expect(citesSource(url, c.expectSource!), `${c.id}: ${url} does not cite ${c.expectSource}`).toBe(true);
  });

  // Refusal cases are the control group: they exist to prove the system declines, so a citation
  // would defeat their purpose. Asserted so nobody "helpfully" gives them a source.
  it('keeps refusal cases sourceless', () => {
    for (const c of cases.filter((c) => c.category === 'refusal')) {
      expect(c.expectSource, `${c.id} is a refusal case and must not cite a source`).toBeUndefined();
    }
  });
});
