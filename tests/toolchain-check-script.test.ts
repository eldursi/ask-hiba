// scripts/toolchain-check.sh: one PASS or FAIL line per tool, the exact fix on each FAIL, exit 1 on any FAIL.
//
// The script is spawned for real, because exit codes and printed lines are its whole interface.
// "Hide a tool" builds a PATH where every executable stays visible except the named one.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, symlinkSync, existsSync, mkdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { repoPath } from './support/repo.js';
import { useSpawnTimeout } from './support/spawn-timeout.js';

useSpawnTimeout(60_000);

const TOOLCHAIN_CHECK = repoPath('scripts/toolchain-check.sh');

const pathWithout = (tool: string): string => {
  const shim = mkdtempSync(join(tmpdir(), 'toolchain-check-path-'));
  const kept: string[] = [];
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!dir || !existsSync(dir)) continue;
    if (!existsSync(join(dir, tool))) {
      kept.push(dir);
      continue;
    }
    for (const name of readdirSync(dir)) {
      if (name === tool) continue;
      try {
        symlinkSync(join(dir, name), join(shim, name));
      } catch {
        // an earlier directory already provides this name
      }
    }
  }
  return [shim, ...kept].join(delimiter);
};

const toolchainCheck = (path = process.env.PATH ?? '') => {
  const r = spawnSync('bash', [TOOLCHAIN_CHECK], {
    cwd: repoPath('.'),
    env: { ...process.env, PATH: path },
    encoding: 'utf8',
  });
  return { code: r.status, out: r.stdout + r.stderr };
};

describe('scripts/toolchain-check.sh', () => {
  // The `backend` CI job runs on `node:24-bookworm` without Python packages or the AWS CLI; this checks a full developer machine.
  it.skipIf(Boolean(process.env.CI))('exits 0 on this machine and prints one PASS line per tool', () => {
    const { code, out } = toolchainCheck();
    expect(out).not.toMatch(/^FAIL/m);
    for (const tool of ['node', 'pnpm', 'python', 'python packages', 'aws', 'cdk', 'git']) {
      expect(out, `no PASS line for ${tool}`).toMatch(new RegExp(`^PASS ${tool}\\b`, 'm'));
    }
    expect(code).toBe(0);
  });

  it('prints the installer command as the fix when pnpm is missing, and exits 1', () => {
    const { code, out } = toolchainCheck(pathWithout('pnpm'));
    expect(out).toMatch(/^FAIL pnpm\b/m);
    expect(out).toContain('curl -fsSL https://get.pnpm.io/install.sh');
    expect(code).toBe(1);
  });

  it('fails the cdk line on a fresh clone without node_modules, and installs nothing', () => {
    const clone = mkdtempSync(join(tmpdir(), 'toolchain-check-clone-'));
    mkdirSync(join(clone, 'scripts'));
    for (const file of [
      'scripts/toolchain-check.sh',
      'package.json',
      '.nvmrc',
      '.python-version',
      'requirements.txt',
    ]) {
      copyFileSync(repoPath(file), join(clone, file));
    }
    const r = spawnSync('bash', [join(clone, 'scripts/toolchain-check.sh')], {
      cwd: clone,
      env: process.env,
      encoding: 'utf8',
    });
    expect(r.stdout).toMatch(/^FAIL cdk\b/m);
    expect(r.stdout).toMatch(/^\s+fix: pnpm install --frozen-lockfile/m);
    expect(existsSync(join(clone, 'node_modules')), 'the check installed packages').toBe(false);
    expect(r.status).toBe(1);
  });

  it('asks for the docs builder minimum, Python 3.11, not the exact .python-version pin', () => {
    const { code, out } = toolchainCheck(pathWithout('python3'));
    expect(out).toMatch(/^FAIL python 3\.11 or newer not found/m);
    expect(code).toBe(1);
  });

  it('prints a fix line when the AWS CLI is missing, and exits 1', () => {
    const { code, out } = toolchainCheck(pathWithout('aws'));
    expect(out).toMatch(/^FAIL aws\b/m);
    expect(out).toMatch(/^\s+fix: .*awscli/m);
    expect(code).toBe(1);
  });
});
