// The deployer's company set lives in eval/company/ in the company copy of this repo, never
// here. Its cases cite the company corpus, so `evaluation-set-corpus.test.ts` cannot check them; this test
// checks only their shape, and only when the file exists.
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoPath } from './support/repo.js';

const COMPANY_SET = repoPath(join('eval', 'company', 'evaluation_set.json'));
const COMPANY_PASS_MARKS = repoPath(join('eval', 'company', 'pass_marks.json'));
const CATEGORIES = ['factual', 'exact-identifier', 'multi-hop', 'refusal'];

/** The shape problems of an evaluation set, as messages; [] means the runner and the scorer can read it. */
function shapeProblems(raw: unknown): string[] {
  const cases = (raw as { cases?: unknown })?.cases;
  if (!Array.isArray(cases) || cases.length === 0) return ['the file has no "cases" list, or it is empty'];
  const problems: string[] = [];
  const ids = new Set<string>();
  cases.forEach((c: Record<string, unknown>, i) => {
    const id = typeof c?.id === 'string' && c.id ? c.id : `case ${i}`;
    if (typeof c?.id !== 'string' || !c.id) problems.push(`${id}: no id`);
    else if (ids.has(c.id)) problems.push(`${id}: the id is used twice`);
    else ids.add(c.id);
    if (!CATEGORIES.includes(c?.category as string)) problems.push(`${id}: category must be 1 of ${CATEGORIES.join(', ')}`);
    if (typeof c?.query !== 'string' || !c.query.trim()) problems.push(`${id}: no query`);
    if (c?.category === 'refusal') {
      if (c.shouldRefuse !== true) problems.push(`${id}: a refusal case needs "shouldRefuse": true`);
      if (c.expectSource !== undefined) problems.push(`${id}: a refusal case cites no source`);
    } else if (typeof c?.expectSource !== 'string' || !c.expectSource) {
      problems.push(`${id}: an answered case needs an expectSource`);
    }
  });
  return problems;
}

describe('the company evaluation set has the shape the runner reads', () => {
  it('the shape check accepts a good set and names each fault in a bad one', () => {
    expect(
      shapeProblems({
        cases: [
          { id: 'f1', category: 'factual', query: 'q?', expectSource: 'a.md', expectAnswerContains: 'x' },
          { id: 'r1', category: 'refusal', query: 'q?', shouldRefuse: true },
        ],
      }),
    ).toEqual([]);
    expect(shapeProblems({ cases: [] })).toHaveLength(1);
    expect(
      shapeProblems({
        cases: [
          { id: 'f1', category: 'factual', query: 'q?' },
          { id: 'f1', category: 'trivia', query: '' },
          { id: 'r1', category: 'refusal', query: 'q?', expectSource: 'a.md' },
        ],
      }),
    ).toEqual([
      'f1: an answered case needs an expectSource',
      'f1: the id is used twice',
      'f1: category must be 1 of factual, exact-identifier, multi-hop, refusal',
      'f1: no query',
      'f1: an answered case needs an expectSource',
      'r1: a refusal case needs "shouldRefuse": true',
      'r1: a refusal case cites no source',
    ]);
  });

  it.skipIf(!existsSync(COMPANY_SET))('eval/company/evaluation_set.json has no shape problems', () => {
    expect(shapeProblems(JSON.parse(readFileSync(COMPANY_SET, 'utf8')))).toEqual([]);
  });

  it.skipIf(!existsSync(COMPANY_PASS_MARKS))('eval/company/pass_marks.json is a JSON object', () => {
    const passMarks = JSON.parse(readFileSync(COMPANY_PASS_MARKS, 'utf8'));
    expect(typeof passMarks === 'object' && passMarks !== null && !Array.isArray(passMarks)).toBe(true);
  });
});
