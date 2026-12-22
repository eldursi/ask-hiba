// The project allowlist comes from the bundled allowed-projects.json. The
// loader's failure cases (missing, empty, malformed file) are in allowlist.test.ts.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { gitlabConfig } from './importer-config.js';

const ENV = {
  GITLAB_TOKEN_SECRET_ARN: 'arn:aws:secretsmanager:eu-west-1:1:secret:x',
  GITLAB_BASE_URL: 'https://gitlab.example.com',
};

describe('GitLab config allowlist', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'gitlab-config-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('projects come from the bundled file', () => {
    writeFileSync(join(dir, 'allowed-projects.json'), JSON.stringify(['team/a', 'team/b']));
    expect(gitlabConfig(ENV, dir).allowedProjects).toEqual(['team/a', 'team/b']);
    expect(gitlabConfig(ENV, dir).gitlabBaseUrl).toBe('https://gitlab.example.com');
  });

  it('a missing required env var fails fast', () => {
    writeFileSync(join(dir, 'allowed-projects.json'), JSON.stringify(['team/a']));
    for (const name of Object.keys(ENV)) {
      const env = Object.fromEntries(Object.entries(ENV).filter(([k]) => k !== name));
      expect(() => gitlabConfig(env, dir), name).toThrow(`missing required env var: ${name}`);
    }
  });
});
