// The importers' configuration, read from the environment the handler passes in. A missing required
// variable or allowlist file fails at invocation start, not mid-run. The SDK clients (`../aws/clients.ts`) pin the Region to eu-west-1.
import { loadAllowlist } from '../aws/allowlist.js';
import { required, type Env } from '../core/env.js';
import { INGESTION_ENV } from '../../contracts/ingestion-env.js';
import { ALLOWED_PROJECTS_FILE, ALLOWED_SPACES_FILE } from '../../contracts/runtime-constants.js';

// The allowlist files are written at synth time into the deployment package (infra/constructs/importer-lambda.ts).

interface GitLabConfig {
  readonly gitlabBaseUrl: string;
  readonly gitlabTokenSecretArn: string;
  /**
   * ADR-0010: ONLY these employee-readable, configured projects are ingested. An empty list is a hard
   * error: there is no default of "all projects" (that would risk indexing restricted repos).
   */
  readonly allowedProjects: readonly string[];
}

export const gitlabConfig = (env: Env, bundleDir: string): GitLabConfig => {
  // A missing, empty or malformed list file throws here (`loadAllowlist`), never a wide crawl.
  const allowedProjects = loadAllowlist(ALLOWED_PROJECTS_FILE, bundleDir);
  return {
    gitlabBaseUrl: required(INGESTION_ENV.GITLAB_BASE_URL, env),
    gitlabTokenSecretArn: required(INGESTION_ENV.GITLAB_TOKEN_SECRET_ARN, env),
    allowedProjects,
  };
};

interface ConfluenceConfig {
  /**
   * The site (`https://<site>.atlassian.net`, email + API token) or the API gateway
   * (`https://api.atlassian.com/ex/confluence/<cloudId>`, scoped token).
   */
  readonly confluenceBaseUrl: string;
  readonly confluenceSecretArn: string;
  /** ADR-0010: ONLY these employee-readable spaces, configured for import, are imported. */
  readonly spaces: readonly string[];
}

export const confluenceConfig = (env: Env, bundleDir: string): ConfluenceConfig => {
  return {
    confluenceBaseUrl: required(INGESTION_ENV.CONFLUENCE_BASE_URL, env),
    confluenceSecretArn: required(INGESTION_ENV.CONFLUENCE_SECRET_ARN, env),
    spaces: loadAllowlist(ALLOWED_SPACES_FILE, bundleDir),
  };
};
