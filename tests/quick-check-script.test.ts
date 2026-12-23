// The deploy quick check against a stub API. It asserts what an Owner sees: a verdict, usage when
// ASK_HIBA_BASE_URL is missing, and whether a failure is the deployment or the daily budget.
import { describe, it, expect } from 'vitest';
import { createServer, type Server } from 'node:http';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { useSpawnTimeout } from './support/spawn-timeout.js';

useSpawnTimeout();

const SCRIPT = fileURLToPath(new URL('../scripts/quick-check.mjs', import.meta.url));

interface Reply {
  status: number;
  body?: unknown;
}

/** A stub /query API. `plan` maps a path to the reply, so each test states only what it changes. */
const withStub = async (
  plan: { query?: Reply | ((n: number) => Reply); feedback?: Reply },
  run: (baseUrl: string) => Promise<void>,
): Promise<void> => {
  let queryCount = 0;
  const server: Server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0]!;
    let reply: Reply;
    if (path === '/query') {
      queryCount += 1;
      reply = typeof plan.query === 'function' ? plan.query(queryCount) : (plan.query ?? { status: 200, body: {} });
    } else if (path === '/feedback') {
      reply = plan.feedback ?? { status: 200, body: {} };
    } else {
      reply = { status: 404 };
    }
    // Drain the request body so the client is never left waiting on backpressure.
    req.resume();
    req.on('end', () => {
      res.writeHead(reply.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(reply.body ?? {}));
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

const runQuickCheck = (
  baseUrl: string | undefined,
  extraEnv: Record<string, string> = {},
): Promise<{ code: number; out: string }> => {
  return new Promise((resolve) => {
    const env = { ...process.env, ...extraEnv };
    if (baseUrl === undefined) delete env.ASK_HIBA_BASE_URL;
    else env.ASK_HIBA_BASE_URL = baseUrl;
    execFile(process.execPath, [SCRIPT], { env, timeout: 60_000 }, (error, stdout, stderr) => {
      resolve({ code: (error as { code?: number } | null)?.code ?? 0, out: `${stdout}${stderr}` });
    });
  });
};

const GROUNDED = {
  status: 200,
  body: {
    answer: 'The on-call engineer owns it.',
    citations: [{ snippet: 'x' }],
    refused: false,
    contextUsagePercent: 50,
    latencyMs: 120,
    traceId: 't-1',
  },
};

describe('quick check script: it tells you how to run it', () => {
  it('prints usage and exits 2 when ASK_HIBA_BASE_URL is unset', async () => {
    const { code, out } = await runQuickCheck(undefined);
    expect(code).toBe(2);
    expect(out).toContain('ASK_HIBA_BASE_URL is required');
  });

  it('treats a whitespace-only value as unset', async () => {
    const { code, out } = await runQuickCheck('   ');
    expect(code).toBe(2);
    expect(out).toContain('ASK_HIBA_BASE_URL is required');
  });

  it('rejects a value that is not a URL, without a stack trace', async () => {
    const { code, out } = await runQuickCheck('not a url');
    expect(code).toBe(2);
    expect(out).toContain('not a valid URL');
  });
});

describe('quick check script: it reports what a healthy deployment looks like', () => {
  it('passes every check and states the budget it spent', async () => {
    await withStub(
      {
        query: (n) =>
          n === 2
            ? { status: 200, body: { ...GROUNDED.body, refused: true, citations: [] } }
            : n === 3
              ? { status: 400, body: {} }
              : GROUNDED,
      },
      async (base) => {
        const { code, out } = await runQuickCheck(base);
        expect(out).toContain('QUICK CHECK OK');
        expect(code).toBe(0);
        // Two guarded attempts: grounded and out-of-corpus. The keyless one is rejected at the
        // edge before the cost guard, so it is free.
        expect(out).toContain('Guarded attempts consumed by this run: 2');
      },
    );
  });
});

describe('quick check script: a failure says whose fault it is', () => {
  // The three that are the system WORKING and telling you something, not a broken deploy. Getting
  // these wrong costs an hour of looking at the wrong logs.
  const cases: ReadonlyArray<[number, RegExp]> = [
    [429, /DAILY CAP is exhausted/],
    [503, /service unavailable/i],
    [403, /API refused the request/],
  ];
  for (const [status, expected] of cases) {
    it(`explains a ${status} rather than just reporting it`, async () => {
      await withStub({ query: { status, body: {} } }, async (base) => {
        const { code, out } = await runQuickCheck(base);
        expect(code).toBe(1);
        expect(out).toMatch(expected);
        expect(out).toContain('not a deploy failure');
      });
    });
  }

  it('names a 429 from the stage throttle by its body kind', async () => {
    await withStub({ query: { status: 429, body: { kind: 'request/rate-limited' } } }, async (base) => {
      const { code, out } = await runQuickCheck(base);
      expect(code).toBe(1);
      expect(out).toContain('stage throttle');
      expect(out).not.toContain('DAILY CAP');
    });
  });

  it('names a 504 as a backend failure, like a 502', async () => {
    await withStub({ query: { status: 504, body: {} } }, async (base) => {
      const { out } = await runQuickCheck(base);
      expect(out).toContain('backend failure');
    });
  });

  it('announces the feedback check as SKIPPED when there is no traceId to use', async () => {
    await withStub({ query: { status: 500, body: {} } }, async (base) => {
      const { code, out } = await runQuickCheck(base);
      expect(code).toBe(1);
      // Previously this check just vanished, so the run printed one fewer line and read as a pass
      // with less detail rather than an untested contract.
      expect(out).toContain('SKIP');
      expect(out).toContain('Checks skipped: 1');
    });
  });
});

// The grounded question has to be answerable BY THE CORPUS UNDER TEST. The seed corpus is dev-only by
// construction (seedSampleCorpus needs a DESTROY removal policy AND zero projects), so on a real
// deployment the default question is about a document that is not there - and the script's job is to
// say so rather than let it read as a broken deploy.
describe('quick check script: a corpus mismatch is not a deploy failure', () => {
  it('says the deploy works when the endpoint answered and chose to refuse', async () => {
    await withStub(
      // 200 with refused:true - the grounding gate declined, which means everything upstream worked.
      { query: { status: 200, body: { refused: true, citations: [], latencyMs: 90, traceId: 't-9' } } },
      async (baseUrl) => {
        const { code, out } = await runQuickCheck(baseUrl);

        expect(code).not.toBe(0); // still a failure - the check did not pass
        expect(out).toContain('the endpoint ANSWERED and chose to refuse');
        expect(out).toContain('Not a deploy failure');
        expect(out).toContain('ASK_HIBA_QUICK_CHECK_GROUNDED_Q');
      },
    );
  });

  it('asks the question the Owner supplied, and names both in the output', async () => {
    const asked: string[] = [];
    await withStub(
      {
        query: { status: 200, body: { refused: false, citations: [{ snippet: 'x' }], latencyMs: 10, traceId: 't-2' } },
      },
      async (baseUrl) => {
        const { out } = await runQuickCheck(baseUrl, {
          ASK_HIBA_QUICK_CHECK_GROUNDED_Q: 'What is our VPN split-tunnel policy?',
          ASK_HIBA_QUICK_CHECK_OUT_OF_CORPUS_Q: 'How tall is Mount Kenya?',
        });
        asked.push(out);
      },
    );
    // Self-describing run: a later reader of CI output can see what was actually asked.
    expect(asked[0]).toContain('Grounded question:      What is our VPN split-tunnel policy?');
    expect(asked[0]).toContain('Out-of-corpus question: How tall is Mount Kenya?');
    // And the default must be gone, or the override did nothing.
    expect(asked[0]).not.toContain('incident response process');
  });

  it('falls back to the dev-seed default when the override is blank, not to an empty question', async () => {
    await withStub(
      {
        query: { status: 200, body: { refused: false, citations: [{ snippet: 'x' }], latencyMs: 10, traceId: 't-3' } },
      },
      async (baseUrl) => {
        const { out } = await runQuickCheck(baseUrl, { ASK_HIBA_QUICK_CHECK_GROUNDED_Q: '   ' });

        expect(out).toContain('Grounded question:      What is the incident response process and who owns it?');
      },
    );
  });
});
