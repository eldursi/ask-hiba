// CDK app entry point. Synthesizes RagIngestionStack and RagRetrievalStack, plus RagDocsStack with
// `--context docsStack=true`. The `Rag*` prefix is load-bearing: the shared dev account also holds
// another project's stacks, one named `IngestionStack` (tests/stack-namespace.test.ts).
// Every stack is pinned to eu-west-1 (rule 1). Synth must not call AWS; deploy-time checks live in scripts/.
import { App, Tags } from 'aws-cdk-lib';
import { buildIngestionStack } from './ingestion-stack.js';
import { buildRetrievalStack } from './retrieval-stack.js';
import { productionContextIsAllowed } from './production-deploy-guard.js';
import { buildDocsStack, DOCS_SITE_PATH } from './web-stack.js';
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { COST_TAG_KEY, COST_TAG_VALUE, parseBoolean } from './config.js';

function requireBuild(flag: string, path: string, how: string): void {
  if (!existsSync(path)) throw new Error(`--context ${flag}=true needs the built assets at ${path} (run ${how} first)`);
}

// Exported so tests can build the app with the context `cdk --context` would pass.
// `outdir` is for tests: they pass a folder they remove. The CLI passes none.
export function buildApp(context?: Record<string, unknown>, outdir?: string): App {
  const app = new App({ context, ...(outdir ? { outdir } : {}) });
  // Production keeps data on stack replacement (RETAIN) and turns on termination protection; dev
  // stays DESTROY for cheap teardown.
  const isProd = productionContextIsAllowed(app.node.tryGetContext('env'));
  // The cost-allocation tag on every resource: the budgets filter on it (see COST_TAG_FILTER).
  Tags.of(app).add(COST_TAG_KEY, COST_TAG_VALUE);
  const ingestion = buildIngestionStack(app, isProd);
  buildRetrievalStack(app, ingestion, isProd);

  // The docs stack is opt-in by a context flag, never by the presence of a build folder, so
  // `cdk synth` is the same with or without `site/`.
  if (parseBoolean(app.node.tryGetContext('docsStack'), false, 'docsStack')) {
    requireBuild('docsStack', DOCS_SITE_PATH, 'zensical build');
    buildDocsStack(app, isProd);
  }
  return app;
}

// cdk.json runs this file; the CDK CLI synthesises on exit. A test that imports `buildApp` builds no app here
// (an import must not leave a `cdk.out` folder in `os.tmpdir()`).
if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) buildApp();
