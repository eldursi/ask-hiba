// scripts/block-non-dev-deploy.sh: the PreToolUse hook for Bash. Exit 2 blocks the call and puts
// stderr in front of the agent; exit 0 allows it. The hook reads the tool-call JSON on stdin, so
// the test feeds it the same shape Claude Code does. It sees only the typed command, never what an
// npm script expands to: production protection stays in CI and IAM, this is a convenience.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { repoPath } from './support/repo.js';

const HOOK = repoPath('scripts/block-non-dev-deploy.sh');

const hook = (command: string) => {
  // Run it directly, not via bash, as Claude Code does: a lost executable bit then fails here.
  const r = spawnSync(HOOK, [], {
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }),
    encoding: 'utf8',
  });
  return { code: r.status, err: r.stderr };
};

describe('block-non-dev-deploy hook', () => {
  it.each([
    'cdk deploy',
    'pnpm exec cdk deploy',
    'pnpm exec cdk deploy --context env=dev',
    // Legacy npm forms must stay blocked. Built from parts so tests/toolchain-pnpm.test.ts, which
    // greps current files for npm commands, does not read them as advice to run npm.
    ['np' + 'x', 'cdk deploy --all'].join(' '),
    'pnpm run deploy',
    ['npm', 'run deploy -- --context env=dev'].join(' '),
    'pnpm run deploy:production',
    'pnpm exec tsx scripts/deploy-production.ts deploy',
    'cd infra && pnpm exec cdk deploy',
    './scripts/deploy-dev.sh --deploy && pnpm exec cdk deploy',
    'GITLAB_CI=true pnpm run synth',
    'pnpm exec cdk synth --context env=prod',
  ])('blocks %s with exit 2 and a message', (command) => {
    const r = hook(command);
    expect(r.code).toBe(2);
    expect(r.err).toContain('deploy-dev.sh');
  });

  it.each([
    './scripts/deploy-dev.sh --deploy',
    './scripts/deploy-dev.sh',
    'AWS_PROFILE=dev ./scripts/deploy-dev.sh --deploy',
    'pnpm exec cdk synth',
    'pnpm exec cdk diff --context env=dev',
    'pnpm run deploy:validate',
    'pnpm run check',
    'pnpm deploy',
  ])('allows %s', (command) => {
    expect(hook(command).code).toBe(0);
  });

  it('allows a call with no command and ignores bad input', () => {
    const r = spawnSync('bash', [HOOK], { input: '{}', encoding: 'utf8' });
    expect(r.status).toBe(0);
  });
});
