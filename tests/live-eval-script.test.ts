// The live eval runner against a stub /query API. A 403, 429 or 503 must read as an access,
// budget or service result, never as an answer-quality result, and a missing ASK_HIBA_BASE_URL prints usage.
import { afterAll, describe, it, expect } from 'vitest';
import { createServer, type Server } from 'node:http';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  citesSource,
  cloudWatchAuditReader,
  diagnose,
  evalSetFiles,
  parseBaseUrl,
  runLiveEval,
} from '../eval/live-runner.mjs';
import { useSpawnTimeout } from './support/spawn-timeout.js';

useSpawnTimeout();

// The CLI runs the set that sits next to it. The test copies the CLI and its runner into a temp folder with a small
// fixture set, so it does not depend on the sample set or on a company set in `eval/company/`.
const FIXTURE_SET = {
  cases: [
    {
      id: 'f1',
      category: 'factual',
      query: 'how long are logs kept?',
      expectSource: 'security/retention.md',
      expectAnswerContains: '90 days',
    },
    {
      id: 'f2',
      category: 'factual',
      query: 'who owns the pager?',
      expectSource: 'ops/oncall.md',
      expectAnswerContains: 'on-call engineer',
    },
    { id: 'r1', category: 'refusal', query: 'the CEO home address?', shouldRefuse: true },
  ],
};
const EVAL_DIR = mkdtempSync(join(tmpdir(), 'ask-hiba-live-eval-'));
for (const file of ['run_live_eval.mjs', 'live-runner.mjs'])
  copyFileSync(fileURLToPath(new URL(`../eval/${file}`, import.meta.url)), join(EVAL_DIR, file));
writeFileSync(join(EVAL_DIR, 'evaluation_set.json'), JSON.stringify(FIXTURE_SET));
writeFileSync(join(EVAL_DIR, 'pass_marks.json'), JSON.stringify({ factual: 0.8, refusal: 1 }));
afterAll(() => rmSync(EVAL_DIR, { recursive: true, force: true }));
const SCRIPT = join(EVAL_DIR, 'run_live_eval.mjs');
const EVALUATION_SET = FIXTURE_SET as {
  cases: {
    id: string;
    shouldRefuse?: boolean;
    expectSource?: string;
    expectAnswerContains?: string;
  }[];
};

/** A stub /query. `reply` may vary by call number so a test can exhaust a budget mid-run. */
const withStub = async (
  reply: (call: number) => { status: number; body?: unknown },
  run: (baseUrl: string) => Promise<void>,
): Promise<void> => {
  let calls = 0;
  const server: Server = createServer((req, res) => {
    calls += 1;
    const r = reply(calls);
    req.resume();
    req.on('end', () => {
      res.writeHead(r.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(r.body ?? {}));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  try {
    await run(`http://127.0.0.1:${port}/`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
};

const runEval = (baseUrl: string | undefined): Promise<{ code: number; out: string }> => {
  return new Promise((resolve) => {
    const env = { ...process.env };
    if (baseUrl === undefined) delete env.ASK_HIBA_BASE_URL;
    else env.ASK_HIBA_BASE_URL = baseUrl;
    execFile(process.execPath, [SCRIPT], { env, timeout: 60_000 }, (error, stdout, stderr) => {
      resolve({ code: (error as { code?: number } | null)?.code ?? 0, out: `${stdout}${stderr}` });
    });
  });
};

/**
 * An answer built FROM each case's own expectations, so a healthy run reaches 100%.
 * Derived rather than hardcoded: a case added to the evaluation set is satisfied automatically, and
 * the test keeps asserting the runner's behaviour rather than a frozen copy of the set.
 */
const answerFor = (call: number): { status: number; body: unknown } => {
  const c = EVALUATION_SET.cases[call - 1];
  if (c?.shouldRefuse) return { status: 200, body: { refused: true, answer: '', citations: [] } };
  return {
    status: 200,
    body: {
      refused: false,
      answer: `an answer mentioning ${c?.expectAnswerContains ?? 'nothing in particular'}`,
      citations: c?.expectSource ? [{ sourceUri: `s3://corpus/${c.expectSource}` }] : [],
    },
  };
};

describe('live eval: it tells you how to run it', () => {
  it('prints usage and exits 2 when ASK_HIBA_BASE_URL is unset', async () => {
    const { code, out } = await runEval(undefined);
    expect(code).toBe(2);
    expect(out).toContain('ASK_HIBA_BASE_URL is required');
  });
});

describe('live eval: an outage is not an answer-quality result', () => {
  it.each([429, 503])('treats HTTP %i with a null body as inconclusive and retains the observation', async (status) => {
    const { exitCode, observations } = await runLiveEval({
      baseUrl: 'https://api.test/',
      cases: [{ id: 'f1', category: 'factual', query: 'how long are logs kept?', expectSource: 'retention.md' }],
      passMarks: { factual: 1 },
      fetchImpl: async () => Response.json(null, { status }),
      log: () => {},
    });
    expect(exitCode).toBe(2);
    expect(observations.cases).toEqual([{ id: 'f1', httpStatus: status }]);
  });

  it.each([
    [
      'rejected body read',
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new Error('body read failed'));
            },
          }),
        ),
    ],
    ['invalid JSON', () => new Response('{')],
    ['missing answer fields', () => Response.json({})],
    ['missing answer text', () => Response.json({ refused: false, citations: [] })],
    ['missing refusal flag', () => Response.json({ answer: '90 days', citations: [] })],
    ['missing citations', () => Response.json({ answer: '90 days', refused: false })],
    ['null body', () => Response.json(null)],
    ['invalid citations', () => Response.json({ answer: '90 days', refused: false, citations: [null] })],
  ])('treats a 200 with %s as inconclusive', async (_name, response) => {
    const lines: string[] = [];
    const { exitCode, observations } = await runLiveEval({
      baseUrl: 'https://api.test/',
      cases: [{ id: 'f1', category: 'factual', query: 'how long are logs kept?', expectSource: 'retention.md' }],
      passMarks: { factual: 1 },
      fetchImpl: async () => response(),
      log: (line: string) => lines.push(line),
    });
    expect(exitCode).toBe(2);
    expect(observations.cases).toEqual([{ id: 'f1', httpStatus: 200 }]);
    const output = lines.join('\n');
    expect(output).toContain('SKIP');
    expect(output).toContain('INCONCLUSIVE: 1/1');
    expect(output).toContain('Scored 0/1');
    expect(output).not.toMatch(/FAIL|OVERALL:|not cited|BELOW PASS MARK/);
  });

  it('reports a 429 as a budget result, never as a retrieval failure', async () => {
    await withStub(
      () => ({ status: 429, body: { kind: 'cost/over-cap' } }),
      async (baseUrl) => {
        const { code, out } = await runEval(baseUrl);
        expect(out).toContain('DAILY CAP is exhausted (cost/over-cap)');
        expect(out).not.toContain('not cited');
        expect(out).toContain('INCONCLUSIVE');
        expect(code).toBe(2); // not 1 - "below its pass mark" would claim it measured quality
      },
    );
  });

  it('names a 403 as an access refusal rather than a bad answer', async () => {
    await withStub(
      () => ({ status: 403 }),
      async (baseUrl) => {
        const { out } = await runEval(baseUrl);
        expect(out).toContain('refused the request');
        expect(out).not.toContain('not cited');
      },
    );
  });

  it('names a 429 from the stage throttle by its body kind, not as the daily cap', async () => {
    await withStub(
      () => ({ status: 429, body: { kind: 'request/rate-limited' } }),
      async (baseUrl) => {
        const { code, out } = await runEval(baseUrl);
        expect(out).toContain('stage throttle');
        expect(out).not.toContain('DAILY CAP');
        expect(code).toBe(2);
      },
    );
  });

  it('names a 503 as service unavailable', async () => {
    await withStub(
      () => ({ status: 503 }),
      async (baseUrl) => {
        const { out } = await runEval(baseUrl);
        expect(out).toContain('service unavailable');
      },
    );
  });

  it('publishes NO overall rate when the budget runs out mid-run', async () => {
    // The compounding case: the first cases answer, then the cap is gone. Averaging the answered
    // ones would report a healthy score for a run that mostly never happened; counting the 429s as
    // failures would report a quality collapse. Neither is true, so neither is printed.
    await withStub(
      (call) => (call <= Math.min(3, EVALUATION_SET.cases.length - 1) ? answerFor(call) : { status: 429 }),
      async (baseUrl) => {
        const { code, out } = await runEval(baseUrl);
        expect(out).toContain('INCONCLUSIVE');
        expect(out).not.toMatch(/^OVERALL:/m);
        expect(out).toContain('no overall rate is published');
        expect(code).toBe(2);
      },
    );
  });
});

describe('live eval: a malformed evaluation set', () => {
  it('stops with a message naming each fault, before any request is sent', async () => {
    let requests = 0;
    const run = runLiveEval({
      baseUrl: 'https://api.test/',
      cases: [
        { id: 'f1', category: 'factual', query: 'q?' },
        { id: 'f1', category: 'trivia', query: '' },
        { id: 'r1', category: 'refusal', query: 'q?', expectSource: 'a.md' },
      ],
      passMarks: {},
      fetchImpl: async () => {
        requests += 1;
        return Response.json({});
      },
      log: () => {},
    });
    await expect(run).rejects.toThrow(
      /f1: an answered case needs an expectSource[\s\S]*f1: the id is used twice[\s\S]*r1: a refusal case needs "shouldRefuse": true/,
    );
    expect(requests).toBe(0);
  });
});

describe('live eval: a complete run still scores', () => {
  it('publishes a rate and exits 0 when every case answers correctly', async () => {
    await withStub(answerFor, async (baseUrl) => {
      const { code, out } = await runEval(baseUrl);
      expect(out).toMatch(/OVERALL: \d+\/\d+/);
      expect(out).not.toContain('INCONCLUSIVE');
      expect(code).toBe(0);
    });
  });

  it('fails when ONE category drops below its pass mark, and names it', async () => {
    // Every case answers correctly except the refusal cases, which answer instead of refusing.
    await withStub(
      (call) =>
        EVALUATION_SET.cases[call - 1]?.shouldRefuse
          ? { status: 200, body: { refused: false, answer: 'a guess', citations: [] } }
          : answerFor(call),
      async (baseUrl) => {
        const { code, out } = await runEval(baseUrl);
        expect(out).toMatch(/refusal: 0\/\d+ +pass_mark=1 +BELOW PASS MARK/);
        expect(out).toContain('expected refusal, got an answer');
        expect(code).toBe(1);
      },
    );
  });

  it('still fails below the pass mark - a wrong answer is a real result, unlike an outage', async () => {
    await withStub(
      () => ({ status: 200, body: { refused: false, answer: 'unrelated', citations: [] } }),
      async (baseUrl) => {
        const { code, out } = await runEval(baseUrl);
        expect(out).toContain('OVERALL');
        expect(code).toBe(1); // 1 = measured and below its pass mark; 2 = could not measure
      },
    );
  });
});

// The runner module itself, with a fake /query and a fake audit log.
describe('live eval: the audit record is read by traceId', () => {
  const cases = [
    {
      id: 'f1',
      category: 'factual',
      query: 'how long are logs kept?',
      expectSource: 'security/data-classification.md',
    },
    { id: 'r1', category: 'refusal', query: 'the CEO home address?', shouldRefuse: true },
  ];
  const replies: Record<string, unknown> = {
    'how long are logs kept?': {
      traceId: 'trace-f1',
      refused: false,
      answer: '90 days.',
      citations: [{ sourceUri: 's3://corpus/gitlab/security/data-classification.md', snippet: 'Logs: 90 days.' }],
    },
    'the CEO home address?': { traceId: 'trace-r1', refused: true, answer: '', citations: [] },
  };
  const fakeFetch = (async (_url: string, init: { body: string }) => {
    const { text } = JSON.parse(init.body) as { text: string };
    return new Response(JSON.stringify(replies[text]), { status: 200 });
  }) as unknown as typeof fetch;

  it("attaches each request's audit record, with its retrieved-sources list, to the observations", async () => {
    const asked: string[] = [];
    const record = (traceId: string) => ({
      traceId,
      retrievedSources: [{ key: 'gitlab/security/data-classification.md', cited: true }],
    });
    const { exitCode, observations } = await runLiveEval({
      baseUrl: 'https://api.test/',
      cases,
      passMarks: { factual: 1, refusal: 1 },
      fetchImpl: fakeFetch,
      log: () => {},
      readAuditRecord: async (traceId) => {
        asked.push(traceId);
        return record(traceId);
      },
    });
    expect(exitCode).toBe(0);
    expect(asked).toEqual(['trace-f1', 'trace-r1']);
    expect(observations.cases[0]).toMatchObject({
      id: 'f1',
      httpStatus: 200,
      refused: false,
      answer: '90 days.',
      citations: [{ sourceUri: 's3://corpus/gitlab/security/data-classification.md', snippet: 'Logs: 90 days.' }],
      auditRecord: record('trace-f1'),
    });
  });

  it('queries CloudWatch Logs for exactly that traceId and retries until the record lands', async () => {
    const calls: { logGroupName: string; filterPattern: string }[] = [];
    const read = cloudWatchAuditReader(
      async (params) => {
        calls.push(params);
        return calls.length < 2 ? { events: [] } : { events: [{ message: JSON.stringify({ traceId: 'trace-9' }) }] };
      },
      '/ask-hiba/audit-retrieval',
      { startTime: 0, delayMs: 0 },
    );
    expect(await read('trace-9')).toEqual({ traceId: 'trace-9' });
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({
      logGroupName: '/ask-hiba/audit-retrieval',
      filterPattern: '{ $.traceId = "trace-9" }',
    });
  });

  it('follows nextToken within 1 attempt: an empty page with a token is not a miss', async () => {
    const tokens: (string | undefined)[] = [];
    const read = cloudWatchAuditReader(
      async (params) => {
        tokens.push(params.nextToken);
        if (params.nextToken === undefined) return { events: [], nextToken: 'page-2' };
        if (params.nextToken === 'page-2') return { events: [], nextToken: 'page-3' };
        return { events: [{ message: JSON.stringify({ traceId: 'trace-p' }) }] };
      },
      '/g',
      { attempts: 1, delayMs: 0 },
    );
    expect(await read('trace-p')).toEqual({ traceId: 'trace-p' });
    expect(tokens).toEqual([undefined, 'page-2', 'page-3']);
  });

  it('reports a record that never lands as missing instead of failing the run', async () => {
    const read = cloudWatchAuditReader(async () => ({ events: [] }), '/g', { attempts: 2, delayMs: 0 });
    expect(await read('trace-x')).toBeNull();
  });
});

// The 1 copy of the helpers that scripts/quick-check.mjs and eval/run_live_eval.mjs
// import (audit #8).
describe('shared helpers', () => {
  it('diagnose names each 429 kind: cost cap, Spend stop, stage throttle, or unknown', () => {
    expect(diagnose(429, 'cost/over-cap')).toContain('DAILY CAP');
    expect(diagnose(429, 'cost/spend-stop')).toContain('Spend stop');
    expect(diagnose(429, 'request/rate-limited')).toContain('stage throttle');
    expect(diagnose(429, 'request/rate-limited')).not.toContain('DAILY CAP');
    const unknown = diagnose(429);
    for (const cause of ['DAILY CAP', 'Spend stop', 'stage throttle']) expect(unknown).toContain(cause);
  });

  it('diagnose treats every 5xx other than 503 as a backend failure, and says nothing for a 2xx or 400', () => {
    for (const status of [500, 502, 504]) expect(diagnose(status)).toContain('backend failure');
    expect(diagnose(503)).toContain('service unavailable');
    expect(diagnose(200)).toBe('');
    expect(diagnose(400)).toBe('');
  });

  it('citesSource matches a path suffix on a path boundary, with or without a trailing slash', () => {
    expect(citesSource('https://gitlab.example.com/g/r/-/blob/main/a/b.md', 'a/b.md')).toBe(true);
    expect(citesSource('https://x/spaces/ENG/pages/1/T/', 'spaces/ENG/pages/1/T')).toBe(true);
    expect(citesSource('a/b.md', 'a/b.md')).toBe(true);
    expect(citesSource('https://x/xa/b.md', 'a/b.md')).toBe(false);
    expect(citesSource(undefined, 'a/b.md')).toBe(false);
    expect(citesSource('https://x/a/b.md', '')).toBe(false);
  });

  it('parseBaseUrl validates the raw value and ends the URL with 1 slash', () => {
    expect(parseBaseUrl(undefined)).toEqual({ error: expect.stringContaining('ASK_HIBA_BASE_URL is required') });
    expect(parseBaseUrl('  ')).toEqual({ error: expect.stringContaining('ASK_HIBA_BASE_URL is required') });
    expect(parseBaseUrl('not-a-url')).toEqual({ error: 'ASK_HIBA_BASE_URL is not a valid URL: not-a-url' });
    expect(parseBaseUrl(' https://api.test/prod ')).toEqual({ baseUrl: 'https://api.test/prod/' });
    expect(parseBaseUrl('https://api.test/prod/')).toEqual({ baseUrl: 'https://api.test/prod/' });
  });
});

describe('live eval: the company set', () => {
  it('runs the company set and pass marks when they exist, else the sample files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'eval-'));
    try {
      expect(evalSetFiles(dir, existsSync)).toEqual({
        evaluationSet: join(dir, 'evaluation_set.json'),
        passMarks: join(dir, 'pass_marks.json'),
      });
      mkdirSync(join(dir, 'company'));
      writeFileSync(join(dir, 'company', 'evaluation_set.json'), '{"cases": []}');
      expect(evalSetFiles(dir, existsSync)).toEqual({
        evaluationSet: join(dir, 'company', 'evaluation_set.json'),
        passMarks: join(dir, 'pass_marks.json'),
      });
      writeFileSync(join(dir, 'company', 'pass_marks.json'), '{}');
      expect(evalSetFiles(dir, existsSync).passMarks).toBe(join(dir, 'company', 'pass_marks.json'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
