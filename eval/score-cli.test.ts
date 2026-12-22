// The offline scorer the CI `eval-gate` job runs: exit 0 at the pass marks, 1 below a pass mark, 2 inconclusive.
// `main` takes its judge factory, environment and output as parameters.
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Judge, JudgeScore } from './scoring.js';
import { main } from './score-cli.js';

const tempDirs: string[] = [];
const tempDir = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url));
const fixture = (name: string): string => join(FIXTURES, name);
const BASE = ['--set', fixture('evaluation_set.json'), '--pass-marks', fixture('pass_marks.json')];

const run = async (args: string[], deps: Parameters<typeof main>[1] = {}) => {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(args, { env: {}, out: (l) => out.push(l), err: (l) => err.push(l), ...deps });
  return { code, out: out.join('\n'), err: err.join('\n') };
};

const score = (faithfulness: number, refusal = 'No'): JudgeScore => ({
  faithfulness,
  correctness: 1,
  relevance: 0.5,
  refusal,
});

describe('offline scorer', () => {
  it('a run at its bars passes', async () => {
    const r = await run([...BASE, '--observations', fixture('observations-at-pass-mark.json')]);
    expect(r.code, r.out + r.err).toBe(0);
    expect(r.out).toContain('GATE: PASSED');
  });

  it('a run below a pass mark fails and names the category', async () => {
    const r = await run([...BASE, '--observations', fixture('observations-below-pass-mark.json')]);
    expect(r.code, r.out + r.err).toBe(1);
    expect(r.out).toMatch(/refusal .*BELOW PASS MARK/);
    expect(r.out).toContain('GATE: FAILED');
  });

  it('a run with an unanswered case is inconclusive, not below a pass mark', async () => {
    const observations = JSON.parse(readFileSync(fixture('observations-at-pass-mark.json'), 'utf8'));
    observations.cases[0] = { id: observations.cases[0].id, httpStatus: 429 };
    const path = join(tempDir('score-'), 'obs.json');
    writeFileSync(path, JSON.stringify(observations));
    const r = await run([...BASE, '--observations', path]);
    expect(r.code, r.out + r.err).toBe(2);
    expect(r.out).toContain('INCONCLUSIVE');
  });

  it('without the opt-in the scorer makes no AWS call: the judge factory is never called', async () => {
    let built = 0;
    const r = await run([...BASE, '--observations', fixture('observations-at-pass-mark.json')], {
      judgeFactory: () => {
        built += 1;
        return async () => score(1);
      },
    });
    expect(r.code, r.out + r.err).toBe(0);
    expect(built).toBe(0);
  });

  it('an unknown judge is a usage error', async () => {
    const r = await run([...BASE, '--observations', fixture('observations-at-pass-mark.json'), '--judge', 'my-own']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('agentcore');
  });

  it('an empty --judge value does not fall back to EVAL_JUDGE and is a usage error', async () => {
    let built = 0;
    const r = await run([...BASE, '--observations', fixture('observations-at-pass-mark.json'), '--judge', ''], {
      env: { EVAL_JUDGE: 'agentcore' },
      judgeFactory: () => {
        built += 1;
        return async () => score(1);
      },
    });
    expect(r.code).toBe(2);
    expect(built).toBe(0);
  });

  it('an unknown --judge-model-arn flag is a usage error', async () => {
    const r = await run([
      ...BASE,
      '--observations',
      fixture('observations-at-pass-mark.json'),
      '--judge-model-arn',
      'arn:x',
    ]);
    expect(r.code).toBe(2);
  });

  it('a missing --observations is a usage error', async () => {
    const r = await run(BASE);
    expect(r.code).toBe(2);
    expect(r.err).toContain('--observations');
  });

  it('an unreadable or invalid JSON file exits 2 and names the file', async () => {
    const bad = join(tempDir('score-'), 'bad.json');
    writeFileSync(bad, '{not json');
    for (const path of [bad, join(tmpdir(), 'does-not-exist-score.json')]) {
      const r = await run([...BASE, '--observations', path]);
      expect(r.code, path).toBe(2);
      expect(r.err, path).toContain(path);
    }
  });

  it.each([
    ['empty object', {}],
    ['non-object array', []],
    ['null', null],
    ['non-array cases', { cases: 'bad' }],
  ])('a malformed --set file (%s) exits 2 with a clear error instead of throwing', async (_label, content) => {
    const badSet = join(tempDir('score-'), 'set.json');
    writeFileSync(badSet, JSON.stringify(content));
    const r = await run([
      '--set',
      badSet,
      '--pass-marks',
      fixture('pass_marks.json'),
      '--observations',
      fixture('observations-at-pass-mark.json'),
    ]);
    expect(r.code).toBe(2);
    expect(r.err).toContain(badSet);
  });

  it.each([
    ['array', []],
    ['null', null],
    ['primitive', 'bad'],
    ['non-array cases', { cases: 'bad' }],
  ])('a malformed --observations file (%s) exits 2 with a clear error', async (_label, content) => {
    const badObs = join(tempDir('score-'), 'obs.json');
    writeFileSync(badObs, JSON.stringify(content));
    const r = await run([...BASE, '--observations', badObs]);
    expect(r.code).toBe(2);
    expect(r.err).toContain(badObs);
  });

  it.each([
    ['array', []],
    ['null', null],
  ])('a malformed --pass-marks file (%s) exits 2 with a clear error', async (_label, content) => {
    const badMarks = join(tempDir('score-'), 'marks.json');
    writeFileSync(badMarks, JSON.stringify(content));
    const r = await run([
      '--set',
      fixture('evaluation_set.json'),
      '--pass-marks',
      badMarks,
      '--observations',
      fixture('observations-at-pass-mark.json'),
    ]);
    expect(r.code).toBe(2);
    expect(r.err).toContain(badMarks);
  });

  it.each([
    ['missing answer', (c: Record<string, unknown>) => ({ ...c, answer: undefined })],
    ['missing citations', (c: Record<string, unknown>) => ({ ...c, citations: undefined })],
    [
      'citation without string sourceUri',
      (c: Record<string, unknown>) => ({ ...c, citations: [{ sourceUri: null, snippet: 'x' }] }),
    ],
  ])('an HTTP 200 observation with %s exits 2 as inconclusive', async (_label, mutate) => {
    const observations = JSON.parse(readFileSync(fixture('observations-at-pass-mark.json'), 'utf8'));
    observations.cases[0] = mutate(observations.cases[0]);
    const path = join(tempDir('score-'), 'obs.json');
    writeFileSync(path, JSON.stringify(observations));
    const r = await run([...BASE, '--observations', path]);
    expect(r.code, r.out + r.err).toBe(2);
    expect(r.out).toContain('INCONCLUSIVE');
  });

  it('running score-cli without --judge does not load @aws-sdk/client-bedrock-agentcore', async () => {
    vi.resetModules();
    vi.doMock('@aws-sdk/client-bedrock-agentcore', () => {
      throw new Error('@aws-sdk/client-bedrock-agentcore must not be loaded without --judge');
    });
    try {
      const mod = await import('./score-cli.js');
      const out: string[] = [];
      const err: string[] = [];
      const code = await mod.main([...BASE, '--observations', fixture('observations-at-pass-mark.json')], {
        env: {},
        out: (l) => out.push(l),
        err: (l) => err.push(l),
      });
      expect(code, out.join('\n') + err.join('\n')).toBe(0);
    } finally {
      vi.doUnmock('@aws-sdk/client-bedrock-agentcore');
      vi.resetModules();
    }
  });
});

describe('agentcore judge run', () => {
  const judged = (faithfulness: number, refusal = 'No', extra: string[] = [], env: Record<string, string> = {}) => {
    const regions: string[] = [];
    const judge: Judge = async () => score(faithfulness, refusal);
    return run([...BASE, '--observations', fixture('observations-at-pass-mark.json'), ...extra], {
      env,
      judgeFactory: (region) => {
        regions.push(region);
        return judge;
      },
    }).then((r) => ({ ...r, regions }));
  };

  it('faithfulness and the refusal label are printed per case', async () => {
    const r = await judged(1, 'Yes', ['--judge', 'agentcore']);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('faithfulness=1');
    expect(r.out).toContain('refusal=Yes');
    expect(r.regions).toEqual(['eu-west-1']);
  });

  it('EVAL_JUDGE turns the judge on, and --region is passed on', async () => {
    const r = await judged(1, 'No', ['--region', 'eu-central-1'], { EVAL_JUDGE: 'agentcore' });
    expect(r.regions).toEqual(['eu-central-1']);
  });

  it('the flag wins over EVAL_JUDGE', async () => {
    const r = await judged(1, 'No', ['--judge', 'agentcore'], { EVAL_JUDGE: 'my-own' });
    expect(r.code).toBe(0);
  });
});

describe('company set', () => {
  // The deployer's company set at `eval/company/` wins over the sample set when it exists.
  const runIn = async (evalDir: string) =>
    (await run(['--observations', fixture('observations-at-pass-mark.json')], { evalDir })).code;

  it('the scorer uses the company set and pass marks when they exist', async () => {
    const evalDir = tempDir('score-eval-');
    // The sample pass marks ask for every factual case: the fixture run is below them.
    writeFileSync(join(evalDir, 'evaluation_set.json'), readFileSync(fixture('evaluation_set.json')));
    writeFileSync(join(evalDir, 'pass_marks.json'), JSON.stringify({ factual: 1, refusal: 1 }));
    expect(await runIn(evalDir)).toBe(1);
    mkdirSync(join(evalDir, 'company'));
    writeFileSync(join(evalDir, 'company', 'evaluation_set.json'), readFileSync(fixture('evaluation_set.json')));
    writeFileSync(join(evalDir, 'company', 'pass_marks.json'), readFileSync(fixture('pass_marks.json')));
    expect(await runIn(evalDir)).toBe(0);
  });
});
