// The production deploy script's refusals as an Owner reads them: each refusal prints its fix
// line with no stack trace. deploy-production.test.ts covers what the gate refuses; this file spawns
// the real script, because the output only exists at the process boundary.
import { describe, it, expect } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { useSpawnTimeout } from './support/spawn-timeout.js';
import { writeConfig } from './support/deployment-fixture.js';

useSpawnTimeout();

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(REPO, 'scripts', 'deploy-production.ts');
const run = promisify(execFile);

/** Spawn the real CLI and capture how it failed, the way a terminal would show it. */
const runCli = async (args: string[], env: NodeJS.ProcessEnv = {}): Promise<{ code: number; stderr: string }> => {
  try {
    await run('pnpm', ['exec', 'tsx', SCRIPT, ...args], { cwd: REPO, env: { ...process.env, ...env } });
    return { code: 0, stderr: '' };
  } catch (error) {
    const e = error as { code?: number; stderr?: string };
    return { code: e.code ?? -1, stderr: e.stderr ?? '' };
  }
};

// A stack frame, as Node prints it. Asserting on its ABSENCE is the whole point: the message was
// always there, buried.
const STACK_FRAME = /^\s+at\s/m;

describe('deploy gate CLI: a refusal reads as an instruction, not a crash', () => {
  it('prints the usage line alone when the config flag is missing', async () => {
    const { code, stderr } = await runCli(['validate']);

    expect(code).not.toBe(0); // still a failure - this is about legibility, not leniency
    expect(stderr).toContain('Usage: deploy-production.ts <validate|review|deploy> --config <path>');
    expect(stderr).not.toMatch(STACK_FRAME);
    // The bare message, not a rethrown Error object.
    expect(stderr).not.toContain('Error: Usage:');
  });

  it('prints the CI-only refusal alone, the safety gate most likely to be hit by hand', async () => {
    // GITLAB_CI explicitly emptied rather than inherited, so this asserts the same thing whether it
    // runs on a laptop or inside GitLab CI - where the inherited value would skip the gate entirely.
    const { code, stderr } = await runCli(['deploy', '--config', writeConfig()], { GITLAB_CI: '' });

    expect(code).not.toBe(0);
    expect(stderr).toContain('production deploy is GitLab CI only');
    expect(stderr).not.toMatch(STACK_FRAME);
  });

  it('still succeeds quietly on the happy path, so the wrapper swallows nothing', async () => {
    // The guard must not turn a working command into a silent one: validate is the command the owner
    // runs first, and it has to keep exiting 0 with its sha256 on stdout.
    const { stdout } = await run('pnpm', ['exec', 'tsx', SCRIPT, 'validate', '--config', writeConfig()], {
      cwd: REPO,
    });

    expect(stdout).toContain('structurally valid');
    expect(stdout).toMatch(/sha256 [0-9a-f]{64}/);
  });
});
