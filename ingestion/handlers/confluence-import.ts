// Lambda entry point of the Confluence importer: the wiring file that wires the Confluence scope adapter. Each
// call runs in `run-import.ts`.
import { bundleDir } from '../aws/allowlist.js';
import { readConfluenceCredentials } from '../aws/secrets.js';
import type { Env } from '../core/config.js';
import { ConfluenceScopeAdapter } from '../core/confluence-scope-adapter.js';
import type { ImportEvent, LambdaCall } from '../core/scope-worker.js';
import { confluenceConfig } from './config.js';
import { ConfluenceHttpSource } from '../sources/confluence-client.js';
import { runImport, type BuildWiring, type RunImportDeps } from './run-import.js';

export const buildConfluence: BuildWiring = async ({ env, secrets, retry, fetch }) => {
  const config = confluenceConfig(env, bundleDir(env));
  const { email, token } = await readConfluenceCredentials(secrets, config.confluenceSecretArn);
  const source = new ConfluenceHttpSource({ baseUrl: config.confluenceBaseUrl, email, apiToken: token, spaces: config.spaces, retry, fetch });
  return { allowlist: config.spaces, adapterFor: (space) => new ConfluenceScopeAdapter(source, space) };
};

export const run = (event: ImportEvent, context: LambdaCall, env: Env, deps?: RunImportDeps) => runImport(event, context, env, buildConfluence, deps);

export const handler = (event: ImportEvent, context: LambdaCall) => run(event, context, process.env);
