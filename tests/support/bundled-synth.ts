// Bundled-synth helpers: a synth that runs esbuild for real, so a test can read the bundle of an ingestion Lambda
// (the allowlist files next to `index.js`) and run it the way Lambda does. The other synth tests skip bundling
// (tests/support/test-app.ts). Used by infra/constructs/importer-lambda.test.ts, cleanup-lambda.test.ts
// and ingestion-function.test.ts.
import { afterAll } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, cpSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../../infra/ingestion-stack.js';
import { TEST_EMBEDDING_MODEL_ARN } from './test-app.js';

type Resource = { Type: string; Properties: Record<string, any> };

export const projects = Array.from(
  { length: 960 },
  (_, i) => `company/division-${i % 12}/team-${i % 40}/project-${String(i).padStart(4, '0')}`,
);
export const spaces = Array.from({ length: 127 }, (_, i) => `~personal${String(i).padStart(3, '0')}0123456789abcdef`);

// Each synth writes a cloud assembly into its own outdir. Remove them all when the file ends.
export const outdirs: string[] = [];
afterAll(() => {
  for (const dir of outdirs) rmSync(dir, { recursive: true, force: true });
});

export const synth = (context: Record<string, unknown>) => {
  const outdir = mkdtempSync(join(tmpdir(), 'ask-hiba-synth-'));
  outdirs.push(outdir);
  const app = new App({
    outdir,
    context: { 'aws:cdk:bundling-stacks': ['**'], embeddingModelArn: TEST_EMBEDDING_MODEL_ARN, ...context },
  });
  const template = Template.fromStack(buildIngestionStack(app, false)).toJSON() as {
    Resources: Record<string, Resource>;
  };
  // The importer is the Node.js function with a source name and a request rate; the cleanup function has no rate.
  const functions = Object.values(template.Resources).filter(
    (r) => r.Type === 'AWS::Lambda::Function' && r.Properties.Environment?.Variables?.REQUESTS_PER_MINUTE !== undefined,
  );
  const bySource = (source: string) =>
    functions.find((f) => f.Properties.Environment.Variables.SOURCE_NAME === source)!;
  const bundleDir = (fn: Resource): string =>
    join(outdir, `asset.${String(fn.Properties.Code.S3Key).replace(/\.zip$/, '')}`);
  const bundleFile = (fn: Resource, name: string): string | undefined => {
    const path = join(bundleDir(fn), name);
    return existsSync(path) ? readFileSync(path, 'utf8') : undefined;
  };
  return { bySource, bundleDir, bundleFile, template };
};

// Runs the bundled `index.js` of a function the way Lambda does (`LAMBDA_TASK_ROOT` is the bundle folder), with the
// allowlist file replaced, and returns how the call ended. A bad list must fail before any AWS or HTTP call.
export const coldStart = (
  bundle: string,
  allowlistFile: string,
  listText: string | null,
  env: Record<string, string>,
) => {
  const root = mkdtempSync(join(tmpdir(), 'ask-hiba-coldstart-'));
  outdirs.push(root);
  cpSync(bundle, root, { recursive: true });
  rmSync(join(root, allowlistFile), { force: true });
  if (listText !== null) writeFileSync(join(root, allowlistFile), listText);
  const script =
    `const { handler } = require(${JSON.stringify(join(root, 'index.js'))});` +
    "Promise.resolve().then(() => handler({source: 'x', projectOrSpace: 'x', owner: 'x'}, {getRemainingTimeInMillis: () => 900000, awsRequestId: 'r'}))" +
    // biome-ignore lint/suspicious/noTemplateCurlyInString: JavaScript snippet passed to node -e
    '.then(() => process.exit(0), (e) => { console.log(`${e.name}: ${e.message}`); process.exit(3); })';
  const run = spawnSync(process.execPath, ['-e', script], {
    encoding: 'utf8',
    timeout: 15_000,
    env: { PATH: process.env.PATH ?? '', LAMBDA_TASK_ROOT: root, AWS_REGION: 'eu-west-1', ...env },
  });
  return { status: run.status, out: run.stdout.trim() };
};
export const IMPORT_ENV = {
  SOURCE_NAME: 'x',
  REQUESTS_PER_MINUTE: '60',
  CONCURRENCY: '1',
  S3_BUCKET: 'b',
  FRESHNESS_TABLE_NAME: 't',
  GITLAB_TOKEN_SECRET_ARN: 'arn:x',
  CONFLUENCE_BASE_URL: 'https://example.atlassian.net',
  CONFLUENCE_SECRET_ARN: 'arn:x',
};
