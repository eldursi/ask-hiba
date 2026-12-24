#!/usr/bin/env node
// Synthesizes the CDK context matrix (default, configured, eval) and runs cfn-lint
// against every resulting CloudFormation template in eu-west-1 (.cfnlintrc.yaml).
//
// Usage:
//   node scripts/lint-cfn.mjs               # synth all 3 contexts + run cfn-lint
//   node scripts/lint-cfn.mjs --synth-only  # synth all 3 contexts into cdk.out-cfn/ (for CI artifacts)

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const OUT_ROOT = resolve('cdk.out-cfn');

export const CFN_CONTEXTS = [
  { name: 'default', context: [] },
  {
    name: 'configured',
    context: ['gitlabProjects=team/repo-a', 'confluenceSpaces=ENG', 'docsSite=true'],
  },
  {
    name: 'eval',
    context: [
      'evalSchedule=rate(1 day)',
      'invocationLogging=on',
      'rerankerModelArn=arn:aws:bedrock:eu-central-1::foundation-model/amazon.rerank-v1:0',
    ],
  },
];

export const synthMatrix = (outRoot = OUT_ROOT) => {
  // Local lint needs a site build; CI receives the documentation job's artifact.
  if (!existsSync('site')) execFileSync('zensical', ['build', '--strict'], { stdio: 'inherit' });
  rmSync(outRoot, { recursive: true, force: true });
  mkdirSync(outRoot, { recursive: true });
  const templates = [];

  for (const { name, context } of CFN_CONTEXTS) {
    const outDir = join(outRoot, name);
    const args = ['exec', 'cdk', 'synth', '--quiet', '--output', outDir, ...context.flatMap((kv) => ['--context', kv])];
    execFileSync('pnpm', args, { stdio: 'inherit' });
    for (const file of readdirSync(outDir).sort()) {
      if (file.endsWith('.template.json')) templates.push(join(outDir, file));
    }
  }

  return templates;
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const synthOnly = process.argv.includes('--synth-only');
  const templates = synthMatrix();
  console.log(`Synthesized ${templates.length} CloudFormation templates across ${CFN_CONTEXTS.length} contexts.`);

  if (synthOnly) process.exit(0);

  const check = spawnSync('cfn-lint', templates, { stdio: 'inherit' });
  if (check.error?.code === 'ENOENT') {
    console.error('cfn-lint not found. Install it with: python3 -m pip install -r requirements.txt');
    process.exit(1);
  }
  if (check.status !== 0) process.exit(check.status ?? 1);
  console.log(`cfn-lint: OK (${templates.length} templates passed).`);
}
