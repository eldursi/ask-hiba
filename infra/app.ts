// CDK app entry point. Synthesizes AskHibaIngestionStack and AskHibaRetrievalStack.
// `--context docsSite=true` adds docs to retrieval. The `AskHiba*` prefix avoids collisions: the shared dev account also holds
// another project's stacks, one named `IngestionStack` (tests/stack-namespace.test.ts).
// Every stack is pinned to eu-west-1 (rule 1). Synth must not call AWS; deploy-time checks live in scripts/.
import { App, Tags } from 'aws-cdk-lib';
import { buildIngestionStack } from './ingestion-stack.js';
import { buildRetrievalStack } from './retrieval-stack.js';
import { isProductionContext } from './production-deploy-guard.js';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { COST_TAG_KEY, COST_TAG_VALUE } from './config.js';

// Exported so tests can build the app with the context `cdk --context` would pass.
// `outdir` is for tests: they pass a folder they remove. The CLI passes none.
export const buildApp = (context?: Record<string, unknown>, outdir?: string): App => {
  const app = new App({ context, ...(outdir ? { outdir } : {}) });
  // Production keeps data on stack replacement (RETAIN) and turns on termination protection; dev
  // stays DESTROY for cheap teardown.
  const isProd = isProductionContext(app.node.tryGetContext('env'));
  // The cost-allocation tag on every resource: the budgets filter on it (see COST_TAG_FILTER).
  Tags.of(app).add(COST_TAG_KEY, COST_TAG_VALUE);
  const ingestion = buildIngestionStack(app, isProd);
  buildRetrievalStack(app, ingestion, isProd);

  return app;
};

// cdk.json runs this file; the CDK CLI synthesises on exit. A test that imports `buildApp` builds no app here
// (an import must not leave a `cdk.out` folder in `os.tmpdir()`).
if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) buildApp();
