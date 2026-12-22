// Lambda entry point of the Confluence importer: the wiring file that wires the Confluence scope adapter. Each
// call runs in `run-import.ts`.
import { bundleDir } from '../aws/allowlist.js';
import { readConfluenceCredentials } from '../aws/secrets.js';
import { ConfluenceScopeAdapter } from '../core/confluence-scope-adapter.js';
import type { ImportEvent, LambdaCall } from '../core/scope-worker.js';
import { confluenceConfig } from './importer-config.js';
import { ConfluenceHttpSource } from '../sources/confluence-client.js';
import { runImport, type BuildWiring } from './run-import.js';

const buildConfluence: BuildWiring = async ({ env, secrets, retry }) => {
  const config = confluenceConfig(env, bundleDir(env));
  const { email, token } = await readConfluenceCredentials(secrets, config.confluenceSecretArn);
  const source = new ConfluenceHttpSource({ baseUrl: config.confluenceBaseUrl, email, apiToken: token, retry });
  return { allowlist: config.spaces, adapterFor: (space) => new ConfluenceScopeAdapter(source, space) };
};

export const handler = (event: ImportEvent, context: LambdaCall) =>
  runImport(event, context, process.env, buildConfluence);
