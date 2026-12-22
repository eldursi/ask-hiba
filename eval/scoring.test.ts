// Unit tests for the offline scorer: no AWS.
import { describe, expect, it, vi } from 'vitest';
import {
  aggregate,
  FAITHFULNESS_FAILS_AT,
  JudgeError,
  scoreCase,
  scoreRun,
  type CaseResult,
  type Judge,
  type JudgeScore,
  type ObservationEntry,
} from './scoring.js';

const EVALUATION_SET = {
  cases: [
    {
      id: 'f1',
      category: 'factual',
      query: 'how long are logs kept?',
      expectSource: 'security/data-classification.md',
    },
    { id: 'r1', category: 'refusal', query: 'the CEO home address?', shouldRefuse: true },
  ],
};

const answered = (cited = ['s3://corpus/gitlab/security/data-classification.md'], answer = '90 days.') => ({
  httpStatus: 200,
  traceId: 't-1',
  refused: false,
  answer,
  citations: cited.map((u) => ({ sourceUri: u, snippet: `snippet of ${u}` })),
});

const REFUSED = { httpStatus: 200, traceId: 't-2', refused: true, answer: '', citations: [] };

const verdict = (
  faithfulness: number,
  correctness: number | null = 1,
  relevance: number | null = 1,
  refusal = 'No',
): JudgeScore => ({
  faithfulness,
  correctness,
  relevance,
  refusal,
});

const fakeJudge = (score: JudgeScore = verdict(1), error?: Error) => {
  const calls: [string, string, string[]][] = [];
  const judge: Judge = async (c, o) => {
    calls.push([c.query ?? '', o.answer ?? '', (o.citations ?? []).map((x) => x.snippet ?? '')]);
    if (error) throw error;
    return score;
  };
  return { judge, calls };
};

describe('scoreCase', () => {
  const exact = { id: 'e1', category: 'exact-identifier', expectSource: 'services/checkout-api.md' };

  it('expected source cited passes', () => {
    expect(scoreCase(exact, { citedUris: ['s3://b/gitlab/x/services/checkout-api.md'], refused: false }).passed).toBe(
      true,
    );
  });
  it('expected source not cited fails', () => {
    expect(scoreCase(exact, { citedUris: ['s3://b/other.md'], refused: false }).passed).toBe(false);
  });
  it('refusing an answerable question fails', () => {
    const c = { id: 'f1', category: 'factual', expectSource: 'a.md' };
    expect(scoreCase(c, { citedUris: ['s3://b/a.md'], refused: true }).passed).toBe(false);
  });
  it('refusal correct', () => {
    expect(
      scoreCase({ id: 'r1', category: 'refusal', shouldRefuse: true }, { citedUris: [], refused: true }).passed,
    ).toBe(true);
  });
  it('refusal answered fails', () => {
    expect(
      scoreCase({ id: 'r1', category: 'refusal', shouldRefuse: true }, { citedUris: [], refused: false }).passed,
    ).toBe(false);
  });
});

describe('faithfulness check', () => {
  const CASE = { id: 'f1', category: 'factual', expectSource: 'a.md' };
  const OBS = { citedUris: ['s3://b/a.md'], refused: false };
  const score = (f: number, refusal = 'No') => scoreCase(CASE, OBS, verdict(f, 1, 1, refusal));

  it('faithfulness 0.75 fails a case that cites its source', () => {
    expect(FAITHFULNESS_FAILS_AT).toBe(0.75);
    const r = score(0.75);
    expect(r.passed).toBe(false);
    expect(r.detail).toContain('faithfulness=0.75');
  });
  it('faithfulness below 0.75 fails', () => {
    expect(score(0.5).passed).toBe(false);
    expect(score(0).passed).toBe(false);
  });
  it('faithfulness 1 passes', () => {
    expect(score(1).passed).toBe(true);
  });
  it('a missing expected source still fails at faithfulness 1', () => {
    expect(scoreCase({ ...CASE, expectSource: 'other.md' }, OBS, verdict(1)).passed).toBe(false);
  });
});

describe('aggregate', () => {
  const r = (category: string, passed: boolean, judge: JudgeScore | null = null): CaseResult => ({
    caseId: 'x',
    category,
    passed,
    detail: '',
    judge,
  });

  it('fails a category below its pass mark', () => {
    const rep = aggregate([r('factual', true), r('factual', false)], { factual: 0.8 });
    expect(rep.passed).toBe(false);
    expect(rep.categories.factual?.accuracy).toBe(0.5);
  });
  it('passes when meeting the pass mark', () => {
    expect(aggregate([r('refusal', true), r('refusal', true)], { refusal: 1 }).passed).toBe(true);
  });
  it('a category without a pass mark is reported but does not fail the run', () => {
    const rep = aggregate([r('misc', false)], {});
    expect(rep.passed).toBe(true);
    expect(rep.categories.misc?.passMark).toBeNull();
  });
  it('judge means are reported per category and count only with a judge pass mark', () => {
    const results = [r('factual', true, verdict(0.5, 1, 0)), r('factual', true, verdict(1, 0.5, 1))];
    const unbarred = aggregate(results, { factual: 0.8 });
    const cat = unbarred.categories.factual!;
    expect([cat.faithfulness, cat.correctness, cat.relevance]).toEqual([0.75, 0.75, 0.5]);
    expect(unbarred.passed).toBe(true);
    for (const metric of ['faithfulness', 'correctness', 'relevance']) {
      const barred = aggregate(results, { factual: 0.8, judge: { [metric]: 0.8 } });
      expect(barred.passed, metric).toBe(false);
      expect(barred.categories.factual?.ok, metric).toBe(false);
    }
  });
  it('a case without a correctness score is left out of that mean', () => {
    const results = [r('factual', true, verdict(1, null, 1)), r('factual', true, verdict(1, 0.5, 1))];
    expect(aggregate(results, {}).categories.factual?.correctness).toBe(0.5);
  });
  it('a judge pass mark does not fail a category the judge never scored', () => {
    const rep = aggregate([r('refusal', true)], { refusal: 1, judge: { faithfulness: 0.8 } });
    expect(rep.passed).toBe(true);
    expect(rep.categories.refusal?.faithfulness).toBeNull();
  });
  it('compares a judge mean with its pass mark unrounded (0.5625 fails 0.563)', () => {
    const rep = aggregate([r('factual', true, verdict(0.5625))], { judge: { faithfulness: 0.563 } });
    expect(rep.passed).toBe(false);
    expect(rep.categories.factual?.faithfulness).toBe(0.5625);
  });
});

describe('scoreRun', () => {
  const run = (...cases: ObservationEntry[]) => ({ cases });

  it('scores citation recall and refusal per category', async () => {
    const rep = await scoreRun(run({ id: 'f1', ...answered() }, { id: 'r1', ...REFUSED }), EVALUATION_SET, {
      factual: 1,
      refusal: 1,
    });
    expect(rep.inconclusive).toEqual([]);
    expect(rep.passed).toBe(true);
    expect(rep.categories.factual?.passed).toBe(1);
  });
  it('a case without an answer makes the run inconclusive', async () => {
    const rep = await scoreRun(run({ id: 'f1', httpStatus: 429 }, { id: 'r1', ...REFUSED }), EVALUATION_SET, {
      factual: 1,
    });
    expect(rep.inconclusive).toEqual(['f1']);
  });
  it('an HTTP 200 reply with an unreadable body is inconclusive, as in the live runner', async () => {
    const rep = await scoreRun(run({ id: 'f1', httpStatus: 200 }, { id: 'r1', ...REFUSED }), EVALUATION_SET, {
      factual: 1,
    });
    expect(rep.inconclusive).toEqual(['f1']);
    expect(rep.results.map((r) => r.caseId)).toEqual(['r1']);
  });
  it('an evaluation case missing from the observations is inconclusive', async () => {
    const rep = await scoreRun(run({ id: 'r1', ...REFUSED }), EVALUATION_SET, {});
    expect(rep.inconclusive).toEqual(['f1']);
  });
  it('the judge scores answered cases only, with the cited snippets', async () => {
    const { judge, calls } = fakeJudge();
    const rep = await scoreRun(run({ id: 'f1', ...answered() }, { id: 'r1', ...REFUSED }), EVALUATION_SET, {}, judge);
    expect(calls).toEqual([
      ['how long are logs kept?', '90 days.', ['snippet of s3://corpus/gitlab/security/data-classification.md']],
    ]);
    expect(rep.categories.factual?.faithfulness).toBe(1);
  });
  it('a faithfulness of 0.75 fails the case and the run', async () => {
    const { judge } = fakeJudge(verdict(0.75));
    const rep = await scoreRun(
      run({ id: 'f1', ...answered() }, { id: 'r1', ...REFUSED }),
      EVALUATION_SET,
      { factual: 1, refusal: 1 },
      judge,
    );
    expect(rep.results.map((x) => x.passed)).toEqual([false, true]);
    expect(rep.passed).toBe(false);
  });
  it('a refusal label does not change Refusal correctness', async () => {
    const { judge, calls } = fakeJudge();
    const rep = await scoreRun(
      run({ id: 'f1', ...answered() }, { id: 'r1', ...REFUSED, refused: false }),
      EVALUATION_SET,
      { factual: 1, refusal: 1 },
      judge,
    );
    expect(calls).toHaveLength(1);
    expect(rep.results[1]?.passed).toBe(false);
  });
  it('a judge failure makes the case inconclusive', async () => {
    const { judge } = fakeJudge(undefined, new JudgeError('no verdict'));
    const rep = await scoreRun(run({ id: 'f1', ...answered() }, { id: 'r1', ...REFUSED }), EVALUATION_SET, {}, judge);
    expect(rep.inconclusive).toEqual(['f1']);
  });
  it.each([
    [
      'missing answer on answered case',
      { id: 'f1', httpStatus: 200, refused: false, citations: answered().citations },
      'f1',
    ],
    ['missing citations on answered case', { id: 'f1', httpStatus: 200, refused: false, answer: '90 days.' }, 'f1'],
    [
      'citation with null sourceUri alongside valid citation',
      {
        id: 'f1',
        httpStatus: 200,
        refused: false,
        answer: '90 days.',
        citations: [...answered().citations, { sourceUri: null, snippet: 'bad' }],
      },
      'f1',
    ],
    [
      'citation missing sourceUri',
      {
        id: 'f1',
        httpStatus: 200,
        refused: false,
        answer: '90 days.',
        citations: [{ snippet: 'no uri' }],
      },
      'f1',
    ],
    [
      'null citation entry',
      {
        id: 'f1',
        httpStatus: 200,
        refused: false,
        answer: '90 days.',
        citations: [null as unknown as { sourceUri?: string | null }],
      },
      'f1',
    ],
    ['missing answer and citations on refusal case', { id: 'r1', httpStatus: 200, refused: true }, 'r1'],
  ])('an HTTP 200 observation with %s is inconclusive, never scored', async (_label, badObs, badId) => {
    const other = badId === 'f1' ? { id: 'r1', ...REFUSED } : { id: 'f1', ...answered() };
    const rep = await scoreRun(run(badObs, other), EVALUATION_SET, { factual: 1, refusal: 1 });
    expect(rep.inconclusive).toEqual([badId]);
    expect(rep.results.map((r) => r.caseId)).not.toContain(badId);
  });
  it('importing scoring.ts does not load @aws-sdk/client-bedrock-agentcore', async () => {
    vi.resetModules();
    vi.doMock('@aws-sdk/client-bedrock-agentcore', () => {
      throw new Error('@aws-sdk/client-bedrock-agentcore must not be loaded by offline scoring');
    });
    try {
      const mod = await import('./scoring.js');
      const rep = await mod.scoreRun(run({ id: 'f1', ...answered() }, { id: 'r1', ...REFUSED }), EVALUATION_SET, {
        factual: 1,
        refusal: 1,
      });
      expect(rep.passed).toBe(true);
      expect(rep.inconclusive).toEqual([]);
    } finally {
      vi.doUnmock('@aws-sdk/client-bedrock-agentcore');
      vi.resetModules();
    }
  });
});
