// Lambda entry point of the GitLab importer: the wiring file that wires the GitLab scope adapter. Each call runs
// in `run-import.ts`. Building the client has no network effect except reading the token secret.
import { bundleDir } from '../aws/allowlist.js';
import { readGitLabToken } from '../aws/secrets.js';
import type { Env } from '../core/config.js';
import { GitLabScopeAdapter } from '../core/gitlab-scope-adapter.js';
import type { ImportEvent, LambdaCall } from '../core/scope-worker.js';
import { gitlabConfig } from './config.js';
import { GitLabHttpSource } from '../sources/gitlab-client.js';
import { runImport, type BuildWiring, type RunImportDeps } from './run-import.js';

export const buildGitLab: BuildWiring = async ({ env, secrets, retry, fetch }) => {
  const config = gitlabConfig(env, bundleDir(env));
  const token = await readGitLabToken(secrets, config.gitlabTokenSecretArn);
  const source = new GitLabHttpSource({ baseUrl: config.gitlabBaseUrl, token, retry, fetch });
  return { allowlist: config.allowedProjects, adapterFor: (project) => new GitLabScopeAdapter(source, project) };
};

export const run = (event: ImportEvent, context: LambdaCall, env: Env, deps?: RunImportDeps) => runImport(event, context, env, buildGitLab, deps);

export const handler = (event: ImportEvent, context: LambdaCall) => run(event, context, process.env);
