// Twin of test_confluence_config.py: a missing required env var raises a clear error instead of a bare
// undefined, and the space list comes from the bundled allowed-spaces.json. The loader's failure cases are in
// allowlist.test.ts.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { confluenceConfig } from '../handlers/config.js';

const FULL_ENV = {
  CONFLUENCE_BASE_URL: 'https://x.atlassian.net', CONFLUENCE_SECRET_ARN: 'arn:aws:secretsmanager:eu-west-1:1:secret:x',
};

let dir: string;
beforeEach(() => {
  // The space list is a bundled file, so every test gets a bundle dir.
  dir = mkdtempSync(join(tmpdir(), 'confluence-config-'));
  writeSpaces(['ENG']);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const writeSpaces = (spaces: string[]) => writeFileSync(join(dir, 'allowed-spaces.json'), JSON.stringify(spaces));
const load = (env: Record<string, string>) => confluenceConfig(env, dir);

describe('Confluence config required', () => {
  it('full env loads', () => {
    const cfg = load(FULL_ENV);
    expect(cfg.confluenceBaseUrl).toBe('https://x.atlassian.net');
    expect(cfg.confluenceSecretArn).toBe(FULL_ENV.CONFLUENCE_SECRET_ARN);
  });

  it.each(['CONFLUENCE_BASE_URL', 'CONFLUENCE_SECRET_ARN'] as const)('missing %s fails fast', (name) => {
    const env: Record<string, string> = { ...FULL_ENV };
    delete env[name];
    expect(() => load(env)).toThrow(`missing required env var: ${name}`);
  });
});

describe('Confluence spaces', () => {
  it('spaces come from the bundled file', () => {
    writeSpaces(['ENG', 'DOCS', 'OPS']);
    expect(load(FULL_ENV).spaces).toEqual(['ENG', 'DOCS', 'OPS']);
  });
});
