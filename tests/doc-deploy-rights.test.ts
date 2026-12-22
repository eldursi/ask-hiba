// The rights table in "The AWS identity" (docs/deploy/deploy.md) must list exactly the AWS actions that the
// review and production jobs use, so a new AWS call in the scripts cannot reach the production account without a row.
//
// The code side is read from the 4 files that run in the 2 jobs:
//   scripts/deploy-production.ts, scripts/deploy-checks.ts, scripts/grounding-guardrail-check.ts and infra/model-region-check.ts.
//   - AWS CLI call: `'aws', ['<service>', '<command-in-kebab-case>'` or `aws(['<service>', '<command>'`
//     (for example 'cloudformation', 'describe-stacks') give `<iam prefix>:<CommandInPascalCase>`.
//   - SDK call: `import { XCommand, YClient } from '@aws-sdk/client-<package>'` gives `<iam prefix>:X`.
// The command name does not always equal the IAM action. These explicit maps hold what the automatic
// derivation cannot know. An unknown service or package fails the test, so a new one forces a decision here.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { repoPath } from './support/repo.js';

const CODE_FILES = [
  'scripts/deploy-production.ts',
  'scripts/deploy-checks.ts',
  'scripts/grounding-guardrail-check.ts',
  'infra/model-region-check.ts',
];

/** AWS CLI service name -> IAM prefix. Equal for every service in use today. */
const CLI_SERVICE_PREFIX: Record<string, string> = {
  sts: 'sts',
  ce: 'ce',
  cloudformation: 'cloudformation',
  lambda: 'lambda',
  bedrock: 'bedrock',
};

/** SDK package (`@aws-sdk/client-<package>`) -> IAM prefix. `client-bedrock-runtime` is not `bedrock`, so list each package. */
const SDK_PACKAGE_PREFIX: Record<string, string> = {
  s3vectors: 's3vectors',
  bedrock: 'bedrock',
};

/** `<service or package>:<command in kebab or Pascal case>` -> IAM action, where the command name is not the action name. */
const ACTION_OVERRIDES: Record<string, string> = {};

/**
 * Actions that the code never names. `cdk diff` and the CDK stack update call sts:AssumeRole on the 3 bootstrap
 * roles themselves, so the scripts only run the `cdk` command (checked below).
 */
const ACTIONS_PERFORMED_BY_CDK = ['sts:AssumeRole'];

const pascal = (kebab: string): string =>
  kebab
    .split('-')
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join('');

const read = (rel: string): string => readFileSync(repoPath(rel), 'utf8');

const codeActions = (): Set<string> => {
  const actions = new Set<string>();
  const unknown: string[] = [];
  for (const file of CODE_FILES) {
    const text = read(file);
    // Every AWS CLI call, found without the service map: `'aws', ['<service>', '<command>'` or `aws(['<service>', '<command>'`.
    for (const [, service, command] of text.matchAll(
      /(?:'aws',\s*\[|\baws\(\s*\[)\s*'([a-z0-9-]+)',\s*'([a-z0-9-]+)'/g,
    )) {
      if (!(service! in CLI_SERVICE_PREFIX)) {
        unknown.push(`${file}: aws ${service} ${command}`);
        continue;
      }
      actions.add(ACTION_OVERRIDES[`${service}:${command}`] ?? `${CLI_SERVICE_PREFIX[service!]}:${pascal(command!)}`);
    }
    for (const [, names, pkg] of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*'@aws-sdk\/client-([a-z0-9-]+)'/g)) {
      if (!(pkg! in SDK_PACKAGE_PREFIX)) {
        unknown.push(`${file}: @aws-sdk/client-${pkg}`);
        continue;
      }
      for (const name of names!.split(',').map((n) => n.trim())) {
        const command = /^(\w+)Command$/.exec(name)?.[1];
        if (command) actions.add(ACTION_OVERRIDES[`${pkg}:${command}`] ?? `${SDK_PACKAGE_PREFIX[pkg!]}:${command}`);
      }
    }
  }
  expect(unknown, 'Add the AWS CLI service to CLI_SERVICE_PREFIX or the SDK package to SDK_PACKAGE_PREFIX').toEqual([]);
  return actions;
};

/** The first column of the table under "### The AWS identity" in docs/deploy/deploy.md. */
const tableActions = (): Set<string> => {
  const page = read('docs/deploy/deploy.md');
  const section = page.split(/^### The AWS identity$/m)[1]!.split(/^#{2,3} /m)[0]!;
  const actions = new Set<string>();
  for (const line of section.split('\n')) {
    const match = /^\|\s*`([a-z0-9]+:[A-Za-z]+)`\s*\|/.exec(line);
    if (match) actions.add(match[1]!);
  }
  return actions;
};

describe('the rights table of the CI identity', () => {
  it('finds the table and the AWS calls', () => {
    expect(tableActions().size).toBeGreaterThanOrEqual(9);
    expect(codeActions().size).toBeGreaterThanOrEqual(8);
  });

  it('the scripts run cdk, which assumes the 3 bootstrap roles', () => {
    expect(read('scripts/deploy-production.ts')).toMatch(/\['cdk', command|'cdk', 'synth'/);
  });

  it('every action in the table is used by the review or production job', () => {
    const used = new Set([...codeActions(), ...ACTIONS_PERFORMED_BY_CDK]);
    expect([...tableActions()].filter((a) => !used.has(a))).toEqual([]);
  });

  it('every AWS call of the review and production jobs has a row in the table', () => {
    const listed = tableActions();
    expect([...codeActions()].filter((a) => !listed.has(a))).toEqual([]);
  });
});
