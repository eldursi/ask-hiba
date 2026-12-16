// Pins the production deployment contract: models are configuration, no IP allowlist
//, generation settings, API protection and the index-age warning.
import { describe, expect, it } from 'vitest';
import { assertDeployableProductionConfig, assertExpectedAccount, contextArguments, parseDeploymentConfig, PRODUCTION_STACKS } from '../infra/deployment-config.js';

const valid = {
  schemaVersion: 2,
  environment: 'prod',
  expectedAccountId: '123456789012',
  region: 'eu-west-1',
  targetStacks: [...PRODUCTION_STACKS],
  context: {
    modelArn: 'arn:aws:bedrock:eu-west-1:123456789012:inference-profile/eu.example',
    dailyCap: 2000,
    allowedOrigins: ['https://backstage.example.com'],
    gitlabProjects: ['group/configured-repository'],
    gitlabBaseUrl: 'https://gitlab.example.com',
    confluenceSpaces: ['ENG'],
    confluenceBaseUrl: 'https://company.atlassian.net',
    groundingThreshold: 0.7,
    numberOfResults: 12,
    suppressDeprecated: true,
    embeddingModelArn: 'arn:aws:bedrock:eu-west-1::foundation-model/amazon.titan-embed-text-v2:0',
    opsAlertEmail: 'ops@example.test',
  },
};

describe('production deployment configuration', () => {
  it('permits only the explicit production stack pair and emits all reviewed context', () => {
    const config = parseDeploymentConfig(valid);
    expect(contextArguments(config)).toEqual([
      '--context', 'env=prod', '--context', `modelArn=${valid.context.modelArn}`, '--context', 'dailyCap=2000',
      '--context', 'allowedOrigins=https://backstage.example.com',
      '--context', 'gitlabProjects=group/configured-repository', '--context', 'gitlabBaseUrl=https://gitlab.example.com',
      '--context', 'confluenceSpaces=ENG', '--context', 'confluenceBaseUrl=https://company.atlassian.net',
      '--context', 'groundingThreshold=0.7', '--context', 'numberOfResults=12',
      '--context', 'suppressDeprecated=true',
      '--context', `embeddingModelArn=${valid.context.embeddingModelArn}`,
      '--context', 'opsAlertEmail=ops@example.test',
    ]);
    expect(() => assertDeployableProductionConfig(config)).not.toThrow();
  });

  // apiProtection is optional reviewed context; unset means none, an unknown value is refused.
  it('validates apiProtection and emits it only when present', () => {
    const withMode = (m: unknown) => ({ ...valid, context: { ...valid.context, apiProtection: m } });
    expect(contextArguments(parseDeploymentConfig(withMode('none')))).toContain('apiProtection=none');
    expect(contextArguments(parseDeploymentConfig(withMode('secret-header')))).toContain('apiProtection=secret-header');
    expect(contextArguments(parseDeploymentConfig(valid)).join(' ')).not.toContain('apiProtection');
    expect(() => parseDeploymentConfig(withMode('iam'))).toThrow(/apiProtection.*allowed: none/);
    expect(() => parseDeploymentConfig(withMode(''))).toThrow(/apiProtection/);
  });

  // Generation settings are optional reviewed context; when present they are validated and emitted.
  it('validates and emits generationTemperature and generationMaxTokens when present', () => {
    const withGen = (t: unknown, m: unknown) => ({ ...valid, context: { ...valid.context, generationTemperature: t, generationMaxOutput: m } });
    const args = contextArguments(parseDeploymentConfig(withGen(0, 800)));
    expect(args).toContain('generationTemperature=0');
    expect(args).toContain('generationMaxTokens=800');
    expect(() => parseDeploymentConfig(withGen(1.5, 800))).toThrow(/generationTemperature/);
    expect(() => parseDeploymentConfig(withGen(0.2, 10))).toThrow(/generationMaxTokens/);
  });

  // The stale-index threshold is optional reviewed context; unset -> the stack default (48).
  it('validates and emits sourceImport as JSON when present', () => {
    const withExport = (v: unknown) => ({ ...valid, context: { ...valid.context, sourceImport: v } });
    expect(contextArguments(parseDeploymentConfig(withExport({ gitlab: { concurrency: 3 } })))).toContain('sourceImport={"gitlab":{"concurrency":3}}');
    expect(contextArguments(parseDeploymentConfig(valid)).join(' ')).not.toContain('sourceImport');
    expect(() => parseDeploymentConfig(withExport({ jira: {} }))).toThrow(/not a source/);
    expect(() => parseDeploymentConfig(withExport({ gitlab: { concurrency: 41 } }))).toThrow(/application cap/);
  });

  it('validates and emits indexWarnAfterHours when present', () => {
    const withWarn = (h: unknown) => ({ ...valid, context: { ...valid.context, indexWarnAfterHours: h } });
    expect(contextArguments(parseDeploymentConfig(withWarn(72)))).toContain('indexWarnAfterHours=72');
    expect(contextArguments(parseDeploymentConfig(valid)).join(' ')).not.toContain('indexWarnAfterHours');
    expect(() => parseDeploymentConfig(withWarn(0))).toThrow(/indexWarnAfterHours/);
  });

  // The conversation window is optional reviewed context; unset -> the stack default (6).
  it('validates and emits conversationWindowTurns when present', () => {
    const withWindow = (n: unknown) => ({ ...valid, context: { ...valid.context, conversationWindowTurns: n } });
    expect(contextArguments(parseDeploymentConfig(withWindow(10)))).toContain('conversationWindowTurns=10');
    expect(contextArguments(parseDeploymentConfig(valid)).join(' ')).not.toContain('conversationWindowTurns');
    for (const bad of [0, 21]) expect(() => parseDeploymentConfig(withWindow(bad))).toThrow(/conversationWindowTurns/);
  });

  // Budget amounts and the account type are optional reviewed context; unset -> stack defaults.
  it('validates and emits the budget amounts and organizationManagementAccount when present', () => {
    const withCost = (extra: Record<string, unknown>) => ({ ...valid, context: { ...valid.context, ...extra } });
    const args = contextArguments(parseDeploymentConfig(withCost({ dailyBudgetUsd: 20, monthlyBudgetUsd: 50, organizationManagementAccount: true })));
    expect(args).toContain('dailyBudgetUsd=20');
    expect(args).toContain('monthlyBudgetUsd=50');
    expect(args).toContain('organizationManagementAccount=true');
    const plain = contextArguments(parseDeploymentConfig(valid)).join(' ');
    expect(plain).not.toMatch(/BudgetUsd|organizationManagementAccount/);
    expect(() => parseDeploymentConfig(withCost({ monthlyBudgetUsd: 0 }))).toThrow(/monthlyBudgetUsd/);
    expect(() => parseDeploymentConfig(withCost({ dailyBudgetUsd: 'x' }))).toThrow(/dailyBudgetUsd/);
    expect(() => parseDeploymentConfig(withCost({ organizationManagementAccount: 'yes' }))).toThrow(/organizationManagementAccount/);
  });

  it('validates and emits anomalyMonitorArn when present', () => {
    const withArn = (v: unknown) => ({ ...valid, context: { ...valid.context, anomalyMonitorArn: v } });
    const arn = 'arn:aws:ce::123456789012:anomalymonitor/11111111-2222-3333-4444-555555555555';
    expect(contextArguments(parseDeploymentConfig(withArn(arn)))).toContain(`anomalyMonitorArn=${arn}`);
    expect(contextArguments(parseDeploymentConfig(valid)).join(' ')).not.toContain('anomalyMonitorArn');
    expect(() => parseDeploymentConfig(withArn('arn:aws:ce::123:anomalymonitor/x'))).toThrow(/anomalyMonitorArn/);
    expect(() => parseDeploymentConfig(withArn(5))).toThrow(/anomalyMonitorArn/);
  });

  // The reranker and the guardrail tier are optional reviewed keys, emitted only when present; the embedding model is required.
  it('validates and emits rerankerModelArn, guardrailTier and embeddingModelArn', () => {
    const withKeys = (keys: Record<string, unknown>) => ({ ...valid, context: { ...valid.context, ...keys } });
    const reranker = 'arn:aws:bedrock:eu-central-1::foundation-model/amazon.rerank-v1:0';
    const embedding = 'arn:aws:bedrock:eu-west-1::foundation-model/amazon.titan-embed-text-v2:0';
    const args = contextArguments(parseDeploymentConfig(withKeys({
      rerankerModelArn: reranker, guardrailTier: 'standard', embeddingModelArn: embedding,
    })));
    expect(args).toEqual(expect.arrayContaining([
      `rerankerModelArn=${reranker}`, 'guardrailTier=standard', `embeddingModelArn=${embedding}`,
    ]));
    const plain = contextArguments(parseDeploymentConfig(valid)).join(' ');
    for (const key of ['rerankerModelArn', 'guardrailTier']) expect(plain).not.toContain(key);
    expect(plain).toContain('embeddingModelArn=');
    const { embeddingModelArn: _omitted, ...withoutEmbedding } = valid.context;
    expect(() => parseDeploymentConfig({ ...valid, context: withoutEmbedding })).toThrow(/embeddingModelArn/);
    expect(() => parseDeploymentConfig(withKeys({ guardrailTier: 'premium' }))).toThrow(/guardrailTier/);
    expect(() => parseDeploymentConfig(withKeys({ rerankerModelArn: 'arn:aws:bedrock:us-west-2::foundation-model/amazon.rerank-v1:0' }))).toThrow(/rerankerModelArn/);
    // The only Rerank client calls eu-central-1 (RERANK_REGION), so any other EU region is a
    // reviewed config that fails every reranked request at runtime.
    expect(() => parseDeploymentConfig(withKeys({ rerankerModelArn: 'arn:aws:bedrock:eu-west-1::foundation-model/amazon.rerank-v1:0' }))).toThrow(/eu-central-1/);
    expect(() => parseDeploymentConfig(withKeys({ embeddingModelArn: 'arn:aws:bedrock:eu-central-1::foundation-model/x' }))).toThrow(/embeddingModelArn/);
  });

  it('rejects the removed generationPromptTemplate key', () => {
    expect(() => parseDeploymentConfig({ ...valid, context: { ...valid.context, generationPromptTemplate: 'off' } })).toThrow(/generationPromptTemplate/);
  });

  // The RetrieveAndGenerate rollback is gone, with its 2 settings. A reviewed file that still
  // sets one fails review, so nobody believes a rollback exists.
  it.each([['generationPath', 'retrieve-and-generate'], ['queryDecomposition', false]])('rejects the removed %s key', (key, value) => {
    expect(() => parseDeploymentConfig({ ...valid, context: { ...valid.context, [key]: value } })).toThrow(new RegExp(`unknown: ${key}`));
  });

  describe('the removed IP allowlist key is refused', () => {
    it('rejects allowedCidrs in the reviewed production config', () => {
      expect(() => parseDeploymentConfig({ ...valid, context: { ...valid.context, allowedCidrs: ['198.51.100.0/24'] } })).toThrow(/allowedCidrs/);
    });
  });

  describe('browser origins are validated, not merely shaped', () => {
    it('rejects a wildcard origin, the exact thing P1 removed from browser CORS', () => {
      // P1 replaced wildcard CORS with an explicit allowedOrigins list. A wildcard
      // reaching a reviewed production config would put it straight back.
      expect(() => parseDeploymentConfig({ ...valid, context: { ...valid.context, allowedOrigins: ['*'] } })).toThrow();
      expect(() => parseDeploymentConfig({ ...valid, context: { ...valid.context, allowedOrigins: ['https://*.example.com'] } })).toThrow();
    });

    it('rejects an origin carrying a path or credentials, which are not origins', () => {
      expect(() => parseDeploymentConfig({ ...valid, context: { ...valid.context, allowedOrigins: ['https://x.example.com/admin'] } })).toThrow();
      expect(() => parseDeploymentConfig({ ...valid, context: { ...valid.context, allowedOrigins: ['https://user:pass@x.example.com'] } })).toThrow();
    });

    it('still accepts a real config, so the guard is not simply refusing everything', () => {
      expect(() => parseDeploymentConfig(valid)).not.toThrow();
    });
  });

  // Models are configuration, but the EU-only rule is not: prompts carry retrieved document
  // text, so a model reached through a non-EU or global inference profile would move that text out
  // of the EU. `eu.` profiles keep it inside the EU geography.
  describe('model ARNs are configurable but must keep data in the EU', () => {
    it('rejects a global or US inference profile for generation', () => {
      for (const id of ['global.anthropic.claude-x', 'us.anthropic.claude-x']) {
        const modelArn = `arn:aws:bedrock:eu-west-1:123456789012:inference-profile/${id}`;
        expect(() => parseDeploymentConfig({ ...valid, context: { ...valid.context, modelArn } })).toThrow(/EU/);
      }
    });

    it('accepts an optional non-answer check model and passes it to CDK', () => {
      const nonAnswerCheckModelArn = 'arn:aws:bedrock:eu-west-1:123456789012:inference-profile/eu.judge';
      const config = parseDeploymentConfig({ ...valid, context: { ...valid.context, nonAnswerCheckModelArn } });
      expect(contextArguments(config)).toContain(`nonAnswerCheckModelArn=${nonAnswerCheckModelArn}`);
    });

    it('omits the non-answer check model when unset, so the judge reuses the generation model', () => {
      expect(contextArguments(parseDeploymentConfig(valid)).join(' ')).not.toContain('nonAnswerCheckModelArn');
    });

    // The tagged application inference profile carries the `project` cost tag, so model spend
    // shows up under the project's budget filter. Its id is random, so the model Region check proves it at deploy
    // by resolving its destinations (infra/model-region-check.ts), not by the ARN text.
    it('accepts an application inference profile for either model', () => {
      const appProfile = 'arn:aws:bedrock:eu-west-1:123456789012:application-inference-profile/a1b2c3d4e5f6';
      const config = parseDeploymentConfig({ ...valid, context: { ...valid.context, modelArn: appProfile, nonAnswerCheckModelArn: appProfile } });
      expect(config.context.modelArn).toBe(appProfile);
      expect(config.context.nonAnswerCheckModelArn).toBe(appProfile);
    });

    it('applies the same EU rule to the non-answer check model', () => {
      const nonAnswerCheckModelArn = 'arn:aws:bedrock:eu-west-1:123456789012:inference-profile/global.anthropic.judge';
      expect(() => parseDeploymentConfig({ ...valid, context: { ...valid.context, nonAnswerCheckModelArn } })).toThrow(/EU/);
    });
  });

  it('rejects an accidental legacy or optional stack before AWS identity is consulted', () => {
    expect(() => parseDeploymentConfig({ ...valid, targetStacks: ['RagStack', 'RagRetrievalStack'] })).toThrow('targetStacks must be exactly');
  });

  it('rejects the prior deployment-config schema before any AWS action', () => {
    expect(() => parseDeploymentConfig({ ...valid, schemaVersion: 1 })).toThrow('schemaVersion must be 2');
  });

  it('rejects a valid but wrong AWS account before CDK diff or deploy', () => {
    expect(() => assertExpectedAccount(parseDeploymentConfig(valid), '210987654321')).toThrow('AWS account mismatch');
  });

  it('rejects secrets in checked-in deployment config', () => {
    expect(() => parseDeploymentConfig({ ...valid, token: 'not-allowed' })).toThrow('forbidden');
  });

  it('lets the repository template validate structurally but prevents it reaching AWS', () => {
    const template = parseDeploymentConfig({
      ...valid,
      expectedAccountId: '000000000000',
      context: { ...valid.context, modelArn: 'arn:aws:bedrock:eu-west-1:000000000000:inference-profile/replace-me', gitlabProjects: [], gitlabBaseUrl: 'https://gitlab.example.invalid/replace-me', confluenceSpaces: [], confluenceBaseUrl: 'https://example.atlassian.net', opsAlertEmail: 'replace-me@example.invalid' },
    });
    expect(() => assertDeployableProductionConfig(template)).toThrow('destination-account placeholder');
  });

  it('requires a real ops recipient before a production review can reach AWS', () => {
    const config = parseDeploymentConfig({ ...valid, context: { ...valid.context, opsAlertEmail: 'replace-me@example.invalid' } });
    expect(() => assertDeployableProductionConfig(config)).toThrow('opsAlertEmail');
    // One problem keeps its bare message - no list preamble to read past.
    expect(() => assertDeployableProductionConfig(config)).not.toThrow('fields still need');
  });

  // A production deploy runs only in CI, so the gate names every missing field in 1 run.
  describe('an unconfigured production config names every missing field at once', () => {
    const templateContext = {
      modelArn: 'arn:aws:bedrock:eu-west-1:000000000000:inference-profile/replace-me',
      gitlabProjects: [],
      gitlabBaseUrl: 'https://gitlab.example.invalid/replace-me',
      confluenceSpaces: [],
      confluenceBaseUrl: 'https://example.atlassian.net',
      opsAlertEmail: 'replace-me@example.invalid',
    };
    const template = () =>
      parseDeploymentConfig({ ...valid, expectedAccountId: '000000000000', context: { ...valid.context, ...templateContext } });

    it('reports all five, so one CI run tells the Owner the whole list', () => {
      let message = '';
      try { assertDeployableProductionConfig(template()); } catch (error) { message = (error as Error).message; }

      expect(message).toContain('5 fields still need destination facts');
      // Every field, each keeping the exact wording it had when it threw alone.
      expect(message).toContain('expectedAccountId is still the destination-account placeholder');
      expect(message).toContain('context.modelArn is still a placeholder');
      expect(message).toContain('GitLab text-source scope is not configured');
      expect(message).toContain('Confluence text-source scope is not configured');
      expect(message).toContain('context.opsAlertEmail is still a placeholder');
    });

    it('counts down as fields are filled in, so the list is derived and not a fixed string', () => {
      const partly = parseDeploymentConfig({
        ...valid,
        expectedAccountId: valid.expectedAccountId, // real account supplied
        context: { ...valid.context, ...templateContext, modelArn: valid.context.modelArn, opsAlertEmail: 'ops@example.com' },
      });
      let message = '';
      try { assertDeployableProductionConfig(partly); } catch (error) { message = (error as Error).message; }

      expect(message).toContain('2 fields still need destination facts');
      expect(message).not.toContain('expectedAccountId');
      expect(message).not.toContain('context.modelArn');
      expect(message).not.toContain('opsAlertEmail');
      expect(message).toContain('GitLab text-source scope is not configured');
    });
  });

  // Owner decision 2026-11-25: production needs at least 1 text source, not both. A source is
  // either fully configured (list and real URL) or fully unset (empty list and placeholder URL).
  describe('production needs at least 1 text source', () => {
    const gitlabUnset = { gitlabProjects: [], gitlabBaseUrl: 'https://gitlab.example.invalid/replace-me' };
    const confluenceUnset = { confluenceSpaces: [], confluenceBaseUrl: 'https://example.atlassian.net' };
    const withContext = (extra: Record<string, unknown>) => parseDeploymentConfig({ ...valid, context: { ...valid.context, ...extra } });
    const messageOf = (extra: Record<string, unknown>) => {
      try { assertDeployableProductionConfig(withContext(extra)); } catch (error) { return (error as Error).message; }
      return '';
    };

    it('accepts GitLab only', () => {
      expect(() => assertDeployableProductionConfig(withContext(confluenceUnset))).not.toThrow();
    });

    it('accepts Confluence only', () => {
      expect(() => assertDeployableProductionConfig(withContext(gitlabUnset))).not.toThrow();
    });

    it('refuses no source and names both', () => {
      const message = messageOf({ ...gitlabUnset, ...confluenceUnset });
      expect(message).toContain('GitLab text-source scope is not configured');
      expect(message).toContain('Confluence text-source scope is not configured');
    });

    it('refuses a placeholder URL with a non-empty list, even when the other source is fine', () => {
      expect(messageOf({ gitlabBaseUrl: 'https://gitlab.example.invalid/replace-me' })).toBe('GitLab text-source scope is not configured');
      expect(messageOf({ confluenceBaseUrl: 'https://example.atlassian.net' })).toBe('Confluence text-source scope is not configured');
    });

    it('refuses a real URL with an empty list, even when the other source is fine', () => {
      expect(messageOf({ gitlabProjects: [] })).toBe('GitLab text-source scope is not configured');
      expect(messageOf({ confluenceSpaces: [] })).toBe('Confluence text-source scope is not configured');
    });
  });
});
