// The ingestion Lambdas (ADR-0025): `ingestionFunction` builds every ingestion Lambda (7 in a 2-source setup)
// as a Node.js 24 `NodejsFunction` from the entry files in `ingestion/handlers/`. The importer's own settings,
// alarms and permissions live in importer-lambda.ts.
// These are helper functions, not an L3 construct: a child construct would add a construct-path
// segment, change every nested logical ID and replace the stateful log group. Callers pass their own
// `this` as `scope`.
import { Runtime } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction, type NodejsFunctionProps } from 'aws-cdk-lib/aws-lambda-nodejs';
import type { Construct } from 'constructs';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HANDLERS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'ingestion', 'handlers');

export interface IngestionFunctionProps
  extends Pick<
    NodejsFunctionProps,
    'timeout' | 'memorySize' | 'reservedConcurrentExecutions' | 'logGroup' | 'environment'
  > {
  // The entry file in `ingestion/handlers/` (it exports `handler`), e.g. `gitlab-import.ts`.
  readonly entryFile: string;
  // Files written into the bundle root at synth time, as { file name: text }. Lambda env vars hold 4 KB in
  // total, so a long allowlist ships here, not in `environment` (D-121). The asset hash is the hash of the
  // bundle (`AssetHashType.OUTPUT`): a changed list changes the code and redeploys.
  readonly bundledFiles?: Readonly<Record<string, string>>;
}

// 1 Node.js 24 function: esbuild bundles the entry with the AWS SDK (`externalModules: []`, so the code runs
// with the SDK version this repository tests), and `keepNames` keeps class names such as `LockLost` and
// `TransientAwsError` in the bundle (Step Functions retries and the ops email read the error name).
// The files go to a temp folder first and `afterBundling` copies them, so a long list never sits in a
// shell command. CDK bundles inside the constructor below, so the folder is dead right after it.
export const ingestionFunction = (scope: Construct, id: string, props: IngestionFunctionProps): NodejsFunction => {
  const { entryFile, bundledFiles = {}, ...functionProps } = props;
  const dir = mkdtempSync(join(tmpdir(), 'ask-hiba-ingestion-bundle-'));
  try {
    for (const [name, text] of Object.entries(bundledFiles)) writeFileSync(join(dir, name), text, 'utf8');
    return new NodejsFunction(scope, id, {
      ...functionProps,
      runtime: Runtime.NODEJS_24_X,
      entry: join(HANDLERS_DIR, entryFile),
      handler: 'handler',
      bundling: {
        externalModules: [],
        keepNames: true,
        commandHooks: {
          beforeBundling: () => [],
          beforeInstall: () => [],
          afterBundling: (_inputDir: string, outputDir: string) =>
            Object.keys(bundledFiles).map((name) => `cp "${join(dir, name)}" "${outputDir}/"`),
        },
      },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

export const IMPORT_MEMORY_MB = 512;
// The JSON text of an allowlist file. Blank and repeated entries are dropped (first position wins).
// Always an array: the loader (`loadAllowlist` in ingestion/aws/allowlist.ts) is the trust boundary that
// refuses an empty or malformed file at cold start.
export const allowlistJson = (entries: readonly string[]): string => {
  return JSON.stringify([...new Set(entries.map((e) => e.trim()).filter((e) => e.length > 0))]);
};
