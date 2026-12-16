// The production wiring fails fast on missing config and otherwise builds the app graph.
// Constructing the AWS clients makes no network call.
import { describe, it, expect } from 'vitest';
import { createProductionApp } from './compose.js';
import { createFakeRouter, type FakeAppOptions } from '../tests/support/fake-router.js';
import { TEST_DEADLINE_MS } from '../tests/support/query-test-values.js';
import { handleQuery } from './modules/serving/handler.js';
import { FakeAuditLog } from './implementations/fake/fake-audit-log.js';
import { QUERY_ENV_NAMES, readQuerySettings } from '../contracts/query-settings.js';
import { ConverseGeneration, type ConverseGenerationConfig } from './implementations/bedrock/converse-generation.js';

const FULL_ENV = {
  SYSTEM_STATE_TABLE_NAME: 'system-state',
  FEEDBACK_TABLE_NAME: 'feedback',
  CONVERSATION_TABLE_NAME: 'conversations',
  FRESHNESS_REQUIRED_SOURCES: 'gitlab,confluence',
  INDEX_WARN_AFTER_HOURS: '48',
  DAILY_CAP: '40',
  CONVERSATION_WINDOW_TURNS: '6',
  GUARDRAIL_ID: 'gr-1',
  GUARDRAIL_VERSION: 'DRAFT',
  IO_GUARDRAIL_ID: 'gr-io',
  IO_GUARDRAIL_VERSION: '1',
  AUDIT_LOG_GROUP: '/rag/audit',
  AUDIT_LOG_STREAM: 'stream-1',
  MODEL_ARN: 'arn:aws:bedrock:eu-west-1:000000000000:inference-profile/eu.x',
  // The stacks always write these; the hybrid retriever needs them.
  VECTOR_INDEX_ARN: 'arn:aws:s3vectors:eu-west-1:111122223333:bucket/b/index/i',
  EMBEDDING_MODEL_ARN: 'arn:aws:bedrock:eu-west-1::foundation-model/amazon.titan-embed-text-v2:0',
} as NodeJS.ProcessEnv;

describe('wiring file', () => {
  it.each<{ options: FakeAppOptions; status: number; body: Record<string, unknown> }>([
    { options: {}, status: 200, body: { refused: false, contextUsagePercent: 100, sessionId: expect.any(String) } },
    { options: { grounded: false }, status: 200, body: { refused: true, contextUsagePercent: 0 } },
    { options: { dailyCap: 0 }, status: 429, body: { kind: 'cost/over-cap' } },
    { options: { freshnessState: 'stale' }, status: 200, body: { index: { stale: true } } },
  ])('builds and runs the fake router with $options, zero AWS', async ({ options, status, body }) => {
    const res = await handleQuery(createFakeRouter(options), new FakeAuditLog(), { text: 'How long are logs retained?' }, { deadlineMs: TEST_DEADLINE_MS });
    expect(res.status).toBe(status);
    expect(res.body).toMatchObject(body);
  });

  it('fails fast when a required env var is missing', () => {
    const { SYSTEM_STATE_TABLE_NAME: _state, ...partial } = FULL_ENV;
    expect(() => createProductionApp(partial)).toThrow(/SYSTEM_STATE_TABLE_NAME/);
  });

  it('builds the production app graph from full env (no network)', () => {
    const app = createProductionApp(FULL_ENV);
    expect(app.router).toBeDefined();
    expect(app.auditLog).toBeDefined();
  });

  // A deployment with no source (the dev default) serves the sample corpus. The index age is
  // then unknown, and every response says so (`updatedAt: null`, `stale: true`).
  it.each([
    ['empty', ''],
    ['only separators', ' , , '],
    ['unset', undefined],
  ])('builds with no freshness source (%s)', (_label, value) => {
    const { FRESHNESS_REQUIRED_SOURCES: _omit, ...rest } = FULL_ENV;
    const env = value === undefined ? rest : { ...rest, FRESHNESS_REQUIRED_SOURCES: value };
    expect(createProductionApp(env).router).toBeDefined();
  });

  it('still builds when sources are configured', () => {
    const app = createProductionApp({ ...FULL_ENV, FRESHNESS_REQUIRED_SOURCES: 'gitlab' });
    expect(app.router).toBeDefined();
  });

  // Synth allows 64 to 4096 (contracts/query-settings.ts); cold start enforces the same range.
  it('fails fast when GENERATION_MAX_TOKENS is outside the synth range', () => {
    expect(() => createProductionApp({ ...FULL_ENV, GENERATION_MAX_TOKENS: '5000' })).toThrow(/GENERATION_MAX_TOKENS/);
    expect(() => createProductionApp({ ...FULL_ENV, GENERATION_MAX_TOKENS: '63' })).toThrow(/GENERATION_MAX_TOKENS/);
  });

  it('fails fast when DAILY_CAP is not a positive integer', () => {
    expect(() => createProductionApp({ ...FULL_ENV, DAILY_CAP: 'abc' })).toThrow(/DAILY_CAP/);
    expect(() => createProductionApp({ ...FULL_ENV, DAILY_CAP: '0' })).toThrow(/DAILY_CAP/);
  });
});

// Compose reads the environment only through readQuerySettings (contracts/query-settings.ts).
// Missing required -> named at cold start; unknown in env -> ignored; absent optional -> its default.
describe('the cold-start settings read', () => {
  it('names each missing required variable at cold start', () => {
    // MODEL_ARN is `required-at-cold-start`: synth may omit it, the Lambda may not.
    for (const name of ['SYSTEM_STATE_TABLE_NAME', 'DAILY_CAP', 'AUDIT_LOG_STREAM', 'INDEX_WARN_AFTER_HOURS', 'CONVERSATION_WINDOW_TURNS', 'FEEDBACK_TABLE_NAME', 'MODEL_ARN', 'IO_GUARDRAIL_ID', 'IO_GUARDRAIL_VERSION']) {
      const { [name]: _omit, ...partial } = FULL_ENV;
      expect(() => createProductionApp(partial)).toThrow(new RegExp(`missing required env var: ${name}`));
    }
  });

  it('ignores a variable the settings do not list', () => {
    expect(() => createProductionApp({ ...FULL_ENV, AWS_REGION: 'eu-west-1', SOMETHING_ELSE: 'x' })).not.toThrow();
  });

  it('lists no removed variable', () => {
    // GENERATION_PATH and QUERY_DECOMPOSITION went with the RetrieveAndGenerate rollback.
    for (const removed of ['GENERATION_PATH', 'QUERY_DECOMPOSITION', 'MAX_AGENT_ITERATION']) {
      expect(QUERY_ENV_NAMES).not.toContain(removed);
    }
  });

  it('returns the default for an absent or empty optional variable', () => {
    expect(readQuerySettings(FULL_ENV).apiProtection).toBe('none');
    expect(readQuerySettings({ ...FULL_ENV, NON_ANSWER_CHECK: '' }).nonAnswerCheck).toBe(true);
    expect(createProductionApp(FULL_ENV).trustedOrigins).toEqual([]);
  });

  it('hands the trusted origins to the API entry', () => {
    expect(createProductionApp({ ...FULL_ENV, TRUSTED_ORIGINS: 'https://a.example.test,https://b.example.test' }).trustedOrigins)
      .toEqual(['https://a.example.test', 'https://b.example.test']);
  });
});

// The non-answer check is a yes/no call, so it can run on a cheaper model than generation.
// Tested through the composed app.
describe('non-answer check model selection', () => {
  const JUDGE = 'arn:aws:bedrock:eu-west-1:000000000000:inference-profile/eu.judge';
  const judgeOf = (env: NodeJS.ProcessEnv): { config: { modelArn: string } } | undefined =>
    (createProductionApp(env).router as unknown as { deps: { answerPolicy: { nonAnswerCheck?: { config: { modelArn: string } } } } })
      .deps.answerPolicy.nonAnswerCheck;

  // The 1 window setting reaches both the Conversation module and the store's retry.
  it.each(['2', '6'])('passes CONVERSATION_WINDOW_TURNS=%s to the Conversation and its store', (value) => {
    const conversation = (createProductionApp({ ...FULL_ENV, CONVERSATION_WINDOW_TURNS: value }).router as unknown as
      { deps: { conversation: { windowTurns: number; store: { config: { windowTurns: number } } } } }).deps.conversation;
    expect(conversation.windowTurns).toBe(Number(value));
    expect(conversation.store.config.windowTurns).toBe(Number(value));
  });

  it('uses NON_ANSWER_CHECK_MODEL_ARN when set', () => {
    expect(judgeOf({ ...FULL_ENV, NON_ANSWER_CHECK_MODEL_ARN: JUDGE })?.config.modelArn).toBe(JUDGE);
  });

  it('falls back to MODEL_ARN when unset', () => {
    expect(judgeOf(FULL_ENV)?.config.modelArn).toBe(FULL_ENV.MODEL_ARN);
  });

  it('has no non-answer check when NON_ANSWER_CHECK is off', () => {
    expect(judgeOf({ ...FULL_ENV, NON_ANSWER_CHECK: 'off' })).toBeUndefined();
  });

  it('fails fast when MODEL_ARN is not set', () => {
    const { MODEL_ARN: _omit, ...partial } = FULL_ENV;
    expect(() => createProductionApp(partial)).toThrow(/MODEL_ARN/);
  });
});

// API protection: API_PROTECTION selects the edge mode. Unset is `none` (no shared
// secret); `secret-header` needs the secret's ARN; anything else fails at cold start.
describe('API protection mode', () => {
  it('has no shared secret by default', () => {
    expect(createProductionApp(FULL_ENV).sharedSecret).toBeUndefined();
    expect(createProductionApp({ ...FULL_ENV, API_PROTECTION: 'none' }).sharedSecret).toBeUndefined();
  });

  it('wires a shared secret reader in secret-header mode, and needs the secret ARN', () => {
    const arn = 'arn:aws:secretsmanager:eu-west-1:111122223333:secret:x';
    const app = createProductionApp({ ...FULL_ENV, API_PROTECTION: 'secret-header', API_PROTECTION_SECRET_ARN: arn });
    expect(app.sharedSecret).toBeTypeOf('function');
    expect(() => createProductionApp({ ...FULL_ENV, API_PROTECTION: 'secret-header' })).toThrow(/API_PROTECTION_SECRET_ARN/);
  });

  it('fails fast on an unknown mode', () => {
    expect(() => createProductionApp({ ...FULL_ENV, API_PROTECTION: 'iam' })).toThrow(/API_PROTECTION/);
  });
});

// 1 generation implementation: Converse, with or without a reranker. A leftover
// GENERATION_PATH in the environment is ignored, like any variable the contract does not list.
describe('the generation implementation', () => {
  const generationOf = (env: NodeJS.ProcessEnv): unknown =>
    (createProductionApp(env).router as unknown as { deps: { generation: unknown } }).deps.generation;

  it('wires the Converse implementation, with or without a reranker', () => {
    expect(generationOf(FULL_ENV)).toBeInstanceOf(ConverseGeneration);
    expect(generationOf({ ...FULL_ENV, RERANKER_MODEL_ARN: 'arn:aws:bedrock:eu-central-1::foundation-model/r' })).toBeInstanceOf(ConverseGeneration);
    expect(generationOf({ ...FULL_ENV, GENERATION_PATH: 'retrieve-and-generate' })).toBeInstanceOf(ConverseGeneration);
  });
});

// The retriever is the S3 Vectors hybrid retriever: it needs the index ARN and the Knowledge Base's embedding
// model. The input-output guardrail is applied on this path too.
describe('retrieval wiring', () => {
  const configOf = (env: NodeJS.ProcessEnv): ConverseGenerationConfig =>
    (createProductionApp(env).router as unknown as { deps: { generation: { config: ConverseGenerationConfig } } }).deps.generation.config;

  it('wires the hybrid retriever', () => {
    expect(configOf(FULL_ENV).retriever).toBeTypeOf('function');
  });

  it('needs VECTOR_INDEX_ARN and EMBEDDING_MODEL_ARN', () => {
    const { VECTOR_INDEX_ARN: _index, ...noIndex } = FULL_ENV;
    expect(() => createProductionApp(noIndex)).toThrow(/VECTOR_INDEX_ARN/);
    const { EMBEDDING_MODEL_ARN: _model, ...noModel } = FULL_ENV;
    expect(() => createProductionApp(noModel)).toThrow(/EMBEDDING_MODEL_ARN/);
  });

  it('passes the input-output guardrail to ConverseGeneration', () => {
    expect(configOf(FULL_ENV).inputOutputGuardrail).toEqual({ guardrailId: 'gr-io', guardrailVersion: '1' });
  });
});
