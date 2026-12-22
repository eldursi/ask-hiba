// The repository uses pnpm, pinned, and every toolchain pin agrees with CI. A drift back
// to npm, or a pin that disagrees with CI, fails here with the fix in the message.
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { repoPath } from './support/repo.js';

const read = (path: string) => readFileSync(repoPath(path), 'utf8');
// The pin carries the sha512 of the pnpm tarball (hex), which Corepack checks on download.
const PNPM_PIN = /^pnpm@12\.\d+\.\d+\+sha512\.[0-9a-f]{128}$/;

describe('pnpm replaces npm', () => {
  it.each(['pnpm-lock.yaml', 'frontend/pnpm-lock.yaml'])('%s exists', (file) => {
    expect(existsSync(repoPath(file)), `${file} is missing; run pnpm install`).toBe(true);
  });

  it.each(['package.json', 'frontend/package.json'])('%s pins an exact pnpm version in packageManager', (file) => {
    const pkg = JSON.parse(read(file)) as { packageManager?: string };
    expect(pkg.packageManager, `${file} needs "packageManager": "pnpm@<exact version>+sha512.<hex>"`).toMatch(PNPM_PIN);
  });

  it('the root and frontend pin the same pnpm version', () => {
    const root = JSON.parse(read('package.json')) as { packageManager?: string };
    const frontend = JSON.parse(read('frontend/package.json')) as { packageManager?: string };
    expect(frontend.packageManager).toBe(root.packageManager);
  });

  it('the frontend workspace is declared in pnpm-workspace.yaml, not in package.json', () => {
    const pkg = JSON.parse(read('frontend/package.json')) as { workspaces?: unknown };
    expect(pkg.workspaces, 'move "workspaces" into frontend/pnpm-workspace.yaml').toBeUndefined();
    const yaml = read('frontend/pnpm-workspace.yaml');
    expect(yaml).toContain('packages/*');
  });

  it.each(['pnpm-workspace.yaml', 'frontend/pnpm-workspace.yaml'])(
    '%s rules on the esbuild build script (strictDepBuilds fails the install otherwise)',
    (file) => {
      const yaml = read(file);
      expect(yaml).toMatch(/allowBuilds:/);
      expect(yaml).toMatch(/esbuild:\s*(true|false)/);
    },
  );

  it('cdk.json runs the app with pnpm exec tsx', () => {
    const app = (JSON.parse(read('cdk.json')) as { app: string }).app;
    expect(app).toBe('pnpm exec tsx infra/app.ts');
  });

  // The CDK CLI reads cdk.json for every synth, diff and deploy (dev script and CI). With version reporting off,
  // no stack gets the AWS::CDK::Metadata resource (CDKMetadata), which only reports library versions to AWS.
  it('cdk.json turns version reporting off, so no stack has a CDKMetadata resource', () => {
    expect((JSON.parse(read('cdk.json')) as { versionReporting?: boolean }).versionReporting).toBe(false);
  });

  it('CI installs with a frozen lock file and never calls npm', () => {
    const ci = read('.gitlab-ci.yml');
    expect(ci).toContain('pnpm install --frozen-lockfile');
    expect(ci).toContain('pnpm run check');
  });

  it('CI activates pnpm with Corepack and never pipes a downloaded installer to a shell', () => {
    const ci = read('.gitlab-ci.yml');
    const commands = ci.split('\n').filter((line) => !line.trim().startsWith('#'));
    expect(
      commands.filter((line) => /(curl|wget)\b.*\|\s*(env\s+\S+\s+)*(ba|z)?sh\b/.test(line)),
      'no curl | sh in CI',
    ).toEqual([]);
    expect(commands.join('\n')).toContain('corepack enable');
    expect(commands.join('\n')).not.toContain('get.pnpm.io');
  });

  it('no current file tells anyone to run npm or npx', () => {
    // History (ADRs, review logs, handoffs, plans) keeps the wording of its day.
    const history = ['docs/adr', '.claude', 'tests/toolchain-pnpm.test.ts'];
    const out = spawnSync(
      'git',
      [
        'grep',
        '-nE',
        '(^|[^a-zA-Z])(npm (ci|run|install|test|pack)|npx)([^a-zA-Z]|$)',
        '--',
        '.',
        ...history.map((h) => `:!${h}`),
      ],
      { cwd: repoPath('.'), encoding: 'utf8' },
    );
    expect(out.stdout.trim().split('\n').filter(Boolean), 'use pnpm run <name> / pnpm exec').toEqual([]);
  });
});

describe('Python and Node pins agree with CI', () => {
  it('.python-version equals every python image in .gitlab-ci.yml', () => {
    const pin = read('.python-version').trim();
    const images = [...read('.gitlab-ci.yml').matchAll(/image:\s*python:(\S+)/g)].map((m) => m[1]);
    expect(images.length, 'no python image in .gitlab-ci.yml').toBeGreaterThan(0);
    expect([...new Set(images)]).toEqual([pin]);
  });

  it('requirements.txt pins exact versions', () => {
    const lines = read('requirements.txt')
      .split('\n')
      .filter((l) => l.trim() && !l.startsWith('#'));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line, 'pin with ==').toMatch(/^[A-Za-z0-9._-]+==\d+(\.\d+)*$/);
  });

  it('uses Zensical and cfn-lint in requirements.txt', () => {
    const lines = read('requirements.txt')
      .split('\n')
      .filter((l) => l.trim() && !l.startsWith('#'));
    expect(lines.some((line) => line.startsWith('zensical=='))).toBe(true);
    expect(lines.some((line) => line.startsWith('cfn-lint=='))).toBe(true);
  });

  it('AGENTS.md lists the toolchain check as the first command', () => {
    const commands = read('AGENTS.md').split('## Commands')[1] ?? '';
    const firstCommand = commands
      .split('\n')
      .find((l) => l.startsWith('./scripts/') || l.startsWith('pnpm ') || l.startsWith('cd '));
    expect(firstCommand).toMatch(/^\.\/scripts\/toolchain-check\.sh/);
  });
});
