// The 1 way a test makes a CDK `App`. An `App` without an `outdir` synthesizes into a new
// `os.tmpdir()/cdk.outXXXXXX` folder (about 44 MB) that nothing removes. Each call
// here gets its own folder, so parallel vitest workers never share one, and the folders go when the
// test file ends. `tests/test-app-outdir.test.ts` fails on an App without an outdir anywhere in tests/.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';
import { App, type AppProps } from 'aws-cdk-lib';

const outdirs: string[] = [];

/**
 * CDK context that skips esbuild: a synth that bundles the 7 ingestion Lambdas, the query Lambda and the Budget
 * watcher takes about 7 s, and most tests read only the template. A skipped bundle still gets a hash, from the
 * source. A test that reads the bundle, or needs a hash that follows the bundled files, sets
 * `'aws:cdk:bundling-stacks': ['**']` in its own context.
 */
export const NO_BUNDLING: Record<string, unknown> = { 'aws:cdk:bundling-stacks': [] };

/** The embedding model context every stack needs (it has no default in infra code); a test can override it. */
export const TEST_EMBEDDING_MODEL_ARN = 'arn:aws:bedrock:eu-west-1::foundation-model/amazon.titan-embed-text-v2:0';

afterAll(() => {
  for (const dir of outdirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A fresh outdir that is removed when the test file ends (for code that builds its own `App`, such as `buildApp`). */
export const testOutdir = (): string => {
  const outdir = mkdtempSync(join(tmpdir(), 'ask-hiba-synth-'));
  outdirs.push(outdir);
  return outdir;
};

export const testApp = (props: AppProps = {}): App =>
  new App({
    ...props,
    context: { ...NO_BUNDLING, embeddingModelArn: TEST_EMBEDDING_MODEL_ARN, ...props.context },
    outdir: props.outdir ?? testOutdir(),
  });
