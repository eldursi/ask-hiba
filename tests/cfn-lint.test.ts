// CloudFormation linter configuration, CI wiring, and real cfn-lint behaviour checks.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: plain .mjs script with no type declarations
import { CFN_CONTEXTS } from '../scripts/lint-cfn.mjs';
import { repoPath } from './support/repo.js';
import { useSpawnTimeout } from './support/spawn-timeout.js';

useSpawnTimeout(60_000);

const read = (path: string) => readFileSync(repoPath(path), 'utf8');
// The `backend` CI job runs Vitest on `node:24-bookworm` without Python `cfn-lint`; the separate `cfn-lint` CI job runs it on `python:3.14`.
const hasCfnLint = spawnSync('cfn-lint', ['--version'], { stdio: 'ignore' }).status === 0;

describe('CloudFormation linter configuration and CI job', () => {
  it('.cfnlintrc.yaml targets eu-west-1 only', () => {
    const cfg = read('.cfnlintrc.yaml');
    expect(cfg).toMatch(/regions:\s*\n\s*-\s*eu-west-1\b/);
  });

  it('requirements.txt pins an exact cfn-lint version', () => {
    const lines = read('requirements.txt')
      .split('\n')
      .filter((l) => l.trim() && !l.startsWith('#'));
    expect(lines.some((l) => /^cfn-lint==\d+\.\d+\.\d+$/.test(l))).toBe(true);
  });

  it('scripts/lint-cfn.mjs covers default, configured, and eval contexts', () => {
    const names = (CFN_CONTEXTS as { name: string }[]).map((c) => c.name);
    expect(names).toEqual(['default', 'configured', 'eval']);
    expect(CFN_CONTEXTS.find((c: { name: string }) => c.name === 'configured').context).toContain('docsSite=true');
  });

  it('.gitlab-ci.yml defines a cfn-lint validate job on python consuming backend templates', () => {
    const ci = read('.gitlab-ci.yml');
    const cfnJob = /^cfn-lint:\s*\n((?:[ \t].*\n|\n)*)/m.exec(ci)?.[1] ?? '';
    expect(cfnJob, 'job cfn-lint is missing').not.toBe('');
    expect(cfnJob).toMatch(/stage:\s*validate\b/);
    expect(cfnJob).toMatch(/image:\s*python:/);
    expect(cfnJob).toContain('requirements.txt');
    expect(cfnJob).toContain('cfn-lint cdk.out-cfn/*/*.template.json');

    const backendJob = /^backend:\s*\n((?:[ \t].*\n|\n)*)/m.exec(ci)?.[1] ?? '';
    expect(backendJob).toContain('pnpm run synth:cfn');
    expect(backendJob).toContain('cdk.out-cfn/*/*.template.json');
  });

  it.skipIf(!hasCfnLint)('cfn-lint accepts a valid template and rejects an invalid property in eu-west-1', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cfn-lint-test-'));
    try {
      const valid = join(dir, 'valid.json');
      writeFileSync(
        valid,
        JSON.stringify({
          AWSTemplateFormatVersion: '2010-09-09',
          Resources: {
            Logs: {
              Type: 'AWS::Logs::LogGroup',
              Properties: { RetentionInDays: 30 },
            },
          },
        }),
      );
      const ok = spawnSync('cfn-lint', [valid], { cwd: repoPath('.'), encoding: 'utf8' });
      expect(ok.status, ok.stdout + ok.stderr).toBe(0);

      const bad = join(dir, 'bad.json');
      writeFileSync(
        bad,
        JSON.stringify({
          AWSTemplateFormatVersion: '2010-09-09',
          Resources: {
            Logs: {
              Type: 'AWS::Logs::LogGroup',
              Properties: { NonExistentProperty: true },
            },
          },
        }),
      );
      const fail = spawnSync('cfn-lint', [bad], { cwd: repoPath('.'), encoding: 'utf8' });
      expect(fail.status).not.toBe(0);
      expect(fail.stdout + fail.stderr).toContain('E3002');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
