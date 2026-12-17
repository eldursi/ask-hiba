// A deployer follows docs/new-dev-account.md (first-time setup) and docs/deploy-dev-from-a-laptop.md (update and test) with no other context. These checks tie the
// guide to the code: each step has a check, the flags and inputs match deploy-dev.sh, no real account
// id or API endpoint appears, and the expected quick check output is what scripts/quick-check.mjs prints.
import { describe, it, expect } from 'vitest';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { useSpawnTimeout } from './support/spawn-timeout.js';
import { PRODUCTION_CONTEXT, asDeployedEnv, queryLambdaEnv, synthRetrieval } from './support/synth.js';
import { createProductionApp } from '../src/compose.js';

useSpawnTimeout();

const root = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const read = (path: string) => readFileSync(root(path), 'utf8');
const UPDATE_GUIDE = read('docs/deploy-dev-from-a-laptop.md');
const SETUP_GUIDE = read('docs/new-dev-account.md');
// The 2 pages are 1 guide for the content checks; the numbered steps live on the setup page.
const GUIDE = `${SETUP_GUIDE}\n${UPDATE_GUIDE}`;
const DEPLOY_SCRIPT = read('scripts/deploy-dev.sh');

describe('deploy guide: steps are checkable', () => {
  const steps = SETUP_GUIDE.split(/^### Step /m).slice(1);

  it('gives every step a "Worked when" line', () => {
    const missing = steps.filter((s) => !s.includes('**Worked when:**')).map((s) => s.split('\n')[0]);
    expect(missing).toEqual([]);
  });

  it('marks the human-only steps', () => {
    expect(steps.some((s) => s.split('\n')[0]!.includes('HUMAN ONLY'))).toBe(true);
  });

  it('marks every deployer-side answer still missing', () => {
    expect(GUIDE).toContain('DEPLOYER-FILL');
  });
});

describe('deploy guide: commands match the scripts', () => {
  it('names the pre-deploy checks and deploy flags the script implements', () => {
    for (const flag of ['--checks', '--deploy']) {
      expect(GUIDE).toContain(`deploy-dev.sh ${flag}`);
      expect(DEPLOY_SCRIPT).toContain(flag);
    }
  });

  it('names every input the pre-deploy checks read, as the script spells it', () => {
    for (const name of ['expectedAccountId', 'opsAlertEmail', 'EXPECTED_ACCOUNT_ID', 'OPS_ALERT_EMAIL', 'MODEL_PROFILE_ID', 'MODEL_ARN', 'CHECKS_SKIP_MODEL_PROBE']) {
      expect(GUIDE, name).toContain(name);
      expect(DEPLOY_SCRIPT, name).toContain(name);
    }
  });

  it('names the toolchain check and the stacks', () => {
    expect(GUIDE).toContain('./scripts/toolchain-check.sh');
    expect(GUIDE).toContain('RagIngestionStack');
    expect(GUIDE).toContain('RagRetrievalStack');
  });

  it('names the dailyCap setting', () => {
    expect(GUIDE).toContain('dailyCap');
  });
});

// AWS documentation account ids are allowed; any other 12-digit number reads as a real account.
const REAL_ACCOUNT_ID = /\b(?!111122223333\b|123456789012\b|111111111111\b)\d{12}\b/;
const LIVE_ENDPOINT = /\b[a-z0-9]{10}\.execute-api\.|\b[a-z0-9]{14}\.cloudfront\.net/;

describe('current docs carry no real account id or endpoint', () => {
  const files = ['README.md', 'docs/deploy-dev-from-a-laptop.md', 'docs/new-dev-account.md', 'docs/sources-and-tokens.md'];
  for (const file of files) {
    it(`${file} has no real account id or live endpoint`, () => {
      const text = read(file);
      expect(text).not.toMatch(REAL_ACCOUNT_ID);
      expect(text).not.toMatch(LIVE_ENDPOINT);
    });
  }
});

describe('deploy guide: the expected quick check result is the real one', () => {
  // A deploy with no source, after the guide's ingestion job: the API answers from the sample corpus.
  // The stub answers each quick check request the way that API does.
  it('matches what scripts/quick-check.mjs prints against that API', async () => {
    const server = createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk: Buffer) => { raw += chunk.toString(); });
      req.on('end', () => {
        const send = (status: number, body: object) => {
          res.writeHead(status, { 'content-type': 'application/json' });
          res.end(JSON.stringify(body));
        };
        if (req.url?.endsWith('/feedback')) return send(200, { ok: true });
        const body = JSON.parse(raw || '{}') as { text?: string };
        if (!body.text?.trim()) return send(400, { kind: 'request/malformed' });
        const refused = String(body.text).includes('France');
        return send(200, { refused, citations: refused ? [] : [{}], latencyMs: 4547, traceId: 't-1' });
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as { port: number };
    const out = await new Promise<string>((resolve) => {
      execFile(process.execPath, [root('scripts/quick-check.mjs')], {
        env: { ...process.env, RAG_BASE_URL: `http://127.0.0.1:${port}/` }, timeout: 60_000,
      }, (_error, stdout, stderr) => resolve(`${stdout}${stderr}`));
    });
    await new Promise<void>((resolve) => server.close(() => resolve()));

    // Each check's result and name; the run-dependent numbers after ' - ' are not compared.
    const significant = (text: string) => text.split('\n')
      .filter((l) => /^(PASS|FAIL|SKIP|Guarded|Checks skipped|QUICK CHECK)/.test(l))
      .map((l) => (/^(PASS|FAIL|SKIP)/.test(l) ? l.split(' - ')[0] : l)).join('\n');
    const marker = UPDATE_GUIDE.indexOf('EXPECTED-QUICK-CHECK-RESULT');
    expect(marker, 'the guide needs an EXPECTED-QUICK-CHECK-RESULT marker before the output block').toBeGreaterThan(-1);
    const block = UPDATE_GUIDE.slice(marker).match(/```text\n([\s\S]*?)```/);
    expect(block, 'a ```text block must follow the marker').not.toBeNull();
    expect(significant(block![1]!)).toBe(significant(out));
  });
});

describe('deploy guide: a no-source dev deploy starts the query Lambda', () => {
  // The guide deploys with only modelArn (deploy-dev.sh adds it). Without a source that deploy answers 502 on
  // every POST if compose refuses an empty FRESHNESS_REQUIRED_SOURCES.
  it('composes the production app from the dev synth with no source', () => {
    const env = asDeployedEnv(queryLambdaEnv(synthRetrieval({ modelArn: PRODUCTION_CONTEXT.modelArn })));
    expect(env.FRESHNESS_REQUIRED_SOURCES ?? '').toBe('');
    expect(() => createProductionApp(env)).not.toThrow();
  });
});
