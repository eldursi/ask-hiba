// Production deployment configs written for a test. Tests never read `deployment/production.json`: the
// deployer owns that file and fills it in, so a test on it would change with the deployer's settings.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** A config that passes every gate (account, model, sources, ops email). */
export const FILLED_CONFIG = {
  schemaVersion: 2,
  environment: 'prod',
  expectedAccountId: '123456789012',
  region: 'eu-west-1',
  targetStacks: ['AskHibaIngestionStack', 'AskHibaRetrievalStack'],
  context: {
    embeddingModelArn: 'arn:aws:bedrock:eu-west-1::foundation-model/amazon.titan-embed-text-v2:0',
    modelArn: 'arn:aws:bedrock:eu-west-1:123456789012:inference-profile/eu.example',
    dailyCap: 125,
    monthlyBudgetUsd: 263,
    allowedOrigins: [],
    gitlabProjects: ['group/repo'],
    gitlabBaseUrl: 'https://gitlab.example.com',
    confluenceSpaces: ['ENG'],
    confluenceBaseUrl: 'https://company.atlassian.net',
    groundingThreshold: 0.6,
    numberOfResults: 12,
    suppressDeprecated: true,
    opsAlertEmail: 'ops@example.com',
  },
};

/** The unfilled template: structurally valid, refused by `assertDeployableProductionConfig`. */
export const PLACEHOLDER_CONFIG = {
  ...FILLED_CONFIG,
  expectedAccountId: '000000000000',
  context: {
    ...FILLED_CONFIG.context,
    modelArn: 'arn:aws:bedrock:eu-west-1:000000000000:inference-profile/replace-me',
    gitlabProjects: [],
    gitlabBaseUrl: 'https://gitlab.example.invalid/replace-me',
    confluenceSpaces: [],
    confluenceBaseUrl: 'https://example.atlassian.net',
    opsAlertEmail: 'replace-me@example.invalid',
  },
};

/** Writes a config to a new temporary folder and returns its path. */
export const writeConfig = (config: unknown = FILLED_CONFIG): string => {
  const path = join(mkdtempSync(join(tmpdir(), 'ask-hiba-config-')), 'production.json');
  writeFileSync(path, JSON.stringify(config));
  return path;
};
