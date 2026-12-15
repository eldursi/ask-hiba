// The importer handlers: the config is read, the secret is read, and the handler builds the real adapter over
// the HTTP client (ingestion/handlers/http-sources.ts) with the allowlist, the base URL and the credentials.
// The builders return the allowlist and 1 scope adapter per scope.
import { GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConfluenceScopeAdapter } from '../core/confluence-scope-adapter.js';
import { GitLabScopeAdapter } from '../core/gitlab-scope-adapter.js';
import { RetryPolicy } from '../core/retry.js';
import { buildConfluence } from '../handlers/confluence-import.js';
import { buildGitLab } from '../handlers/gitlab-import.js';
import { workerRetry } from '../handlers/run-import.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wiring-'));
  writeFileSync(join(dir, 'allowed-projects.json'), '["team/a"]');
  writeFileSync(join(dir, 'allowed-spaces.json'), '["ENG"]');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const secretsOf = (secret: string) => ({
  send: async (command: unknown) => {
    expect(command).toBeInstanceOf(GetSecretValueCommand);
    return { SecretString: secret };
  },
}) as never;

const retry = new RetryPolicy({ callsPerMinute: 60, sleepBudget: () => 100 });

describe('HandlerWiringTest', () => {
  it('the gitlab handler reads its config and token and then builds the adapter', async () => {
    const env = { S3_BUCKET: 'b', GITLAB_TOKEN_SECRET_ARN: 'arn:x', LAMBDA_TASK_ROOT: dir };
    const wiring = await buildGitLab({ env, secrets: secretsOf('glpat'), retry });
    expect(wiring.allowlist).toEqual(['team/a']);
    expect(wiring.adapterFor('team/a')).toBeInstanceOf(GitLabScopeAdapter);
    expect(wiring.adapterFor('team/a')).not.toBe(wiring.adapterFor('team/a')); // 1 adapter per call
  });

  it('the confluence handler reads its config and credentials and then builds the adapter', async () => {
    const env = { S3_BUCKET: 'b', CONFLUENCE_BASE_URL: 'https://x.atlassian.net', CONFLUENCE_SECRET_ARN: 'arn:x', LAMBDA_TASK_ROOT: dir };
    const wiring = await buildConfluence({ env, secrets: secretsOf('{"email":"e","token":"t"}'), retry });
    expect(wiring.allowlist).toEqual(['ENG']);
    expect(wiring.adapterFor('ENG')).toBeInstanceOf(ConfluenceScopeAdapter);
  });

  it('a handler fails fast on a missing variable before it reads the secret', async () => {
    await expect(buildGitLab({ env: { LAMBDA_TASK_ROOT: dir }, secrets: secretsOf(''), retry })).rejects.toThrow('missing required env var: GITLAB_TOKEN_SECRET_ARN');
  });

  it('the worker retry policy needs REQUESTS_PER_MINUTE', () => {
    const context = { getRemainingTimeInMillis: () => 600_000 };
    expect(() => workerRetry({}, context)).toThrow('missing required env var: REQUESTS_PER_MINUTE');
    expect(workerRetry({ REQUESTS_PER_MINUTE: '200' }, context)).toBeInstanceOf(RetryPolicy);
  });
});
