// The query settings: synth and cold start read 1 row per setting, so a value that passes synth
// starts the Lambda with the same value, and a bad value fails both with the same message.
import { describe, expect, it } from 'vitest';
import {
  QUERY_SETTINGS,
  parseQueryContext,
  readQuerySettings,
  toQueryLambdaEnv,
  type QueryContext,
  type QueryResources,
  type QuerySettingKey,
} from './query-settings.js';

const RESOURCES: QueryResources = {
  systemStateTableName: 'system-state',
  freshnessRequiredSources: ['gitlab', 'confluence'],
  feedbackTableName: 'feedback',
  conversationTableName: 'conversations',
  guardrailId: 'gr-1',
  guardrailVersion: '3',
  ioGuardrailId: 'gr-io',
  ioGuardrailVersion: '1',
  auditLogGroup: '/rag/audit',
  auditLogStream: 'query',
  vectorIndexArn: 'arn:aws:s3vectors:eu-west-1:111122223333:bucket/b/index/i',
  embeddingModelArn: 'arn:aws:bedrock:eu-west-1::foundation-model/amazon.titan-embed-text-v2:0',
  apiProtectionSecretArn: 'arn:aws:secretsmanager:eu-west-1:111122223333:secret:x',
};

const MODEL = 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.anthropic.test';
// A valid context value per operator setting, and the typed value it gives. A new row needs a line here.
const VALID: Partial<Record<QuerySettingKey, [string, unknown]>> = {
  dailyCap: ['125', 125],
  indexWarnAfterHours: ['72', 72],
  conversationWindowTurns: ['2', 2],
  allowedOrigins: [
    'https://a.example.test, https://b.example.test',
    ['https://a.example.test', 'https://b.example.test'],
  ],
  modelArn: [MODEL, MODEL],
  nonAnswerCheckModelArn: [MODEL, MODEL],
  nonAnswerCheck: ['off', false],
  numberOfResults: ['20', 20],
  suppressDeprecated: ['false', false],
  rerankCandidates: ['50', 50],
  passagesToModel: ['5', 5],
  generationTemperature: ['0', 0],
  generationMaxTokens: ['4096', 4096],
  rerankerModelArn: [
    'arn:aws:bedrock:eu-central-1::foundation-model/cohere.rerank-v3-5:0',
    'arn:aws:bedrock:eu-central-1::foundation-model/cohere.rerank-v3-5:0',
  ],
  apiProtection: ['secret-header', 'secret-header'],
  groundingThreshold: ['1', 1],
  guardrailTier: ['standard', 'standard'],
};
// Malformed or out-of-range context values per operator setting.
const BAD: Partial<Record<QuerySettingKey, string[]>> = {
  dailyCap: ['0', '-1', '1.5', 'abc'],
  indexWarnAfterHours: ['0', 'abc'],
  conversationWindowTurns: ['0', '21', '1.5', 'abc'],
  allowedOrigins: ['*', 'https://x.example.test/admin', 'https://user:pass@x.example.test', 'not a url'],
  nonAnswerCheck: ['yes', 'true'],
  numberOfResults: ['0', '3.7', '101', '   '],
  suppressDeprecated: ['yes'],
  rerankCandidates: ['0', '1.5', 'abc', '101'],
  passagesToModel: ['0', '1.5', 'abc'],
  generationTemperature: ['-0.1', '1.1', 'abc', '   ', '\t\n'],
  generationMaxTokens: ['63', '4097', '5000', '1.5'],
  apiProtection: ['iam'],
  groundingThreshold: ['0', '1.1'],
  guardrailTier: ['premium'],
};

const ROWS = Object.entries(QUERY_SETTINGS) as [QuerySettingKey, { env?: string; context?: string }][];
const contextRows = ROWS.filter(([, r]) => r.context);
// Every context has a model: the Lambda cannot start without MODEL_ARN.
const contextOf =
  (values: Record<string, unknown>) =>
  (key: string): unknown =>
    ({ modelArn: MODEL, ...values })[key];
const envOf = (settings: QueryContext): Record<string, string> => toQueryLambdaEnv(settings, RESOURCES);
const thrown = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error('expected a throw');
};

describe('query settings: 1 row per setting', () => {
  it('has a reader for every row: a setting nothing reads is not a setting', () => {
    const unread = Object.entries(QUERY_SETTINGS)
      .filter(([, r]) => /^none\b/.test(r.readBy))
      .map(([k]) => k);
    expect(unread).toEqual([]);
  });

  it('has a valid sample for every operator setting', () => {
    for (const [key] of contextRows) expect(VALID[key], key).toBeDefined();
  });

  it.each(contextRows.map(([key]) => key))('%s: context to env to settings gives the same value', (key) => {
    const [raw, value] = VALID[key]!;
    const row = QUERY_SETTINGS[key] as { env?: string; context: string };
    const settings = parseQueryContext(contextOf({ [row.context]: raw }));
    expect(settings[key as keyof QueryContext]).toEqual(value);
    if (!row.env) return; // a synth-only setting of the query API
    const env = envOf(settings);
    expect(env[row.env]).toBeDefined();
    expect((readQuerySettings(env) as Record<string, unknown>)[key]).toEqual(value);
  });

  it.each(contextRows.flatMap(([key]) => (BAD[key] ?? []).map((bad) => [key, bad] as const)))(
    '%s=%s fails synth and cold start with the same message',
    (key, bad) => {
      const row = QUERY_SETTINGS[key] as { env?: string; context: string };
      const atSynth = thrown(() => parseQueryContext(contextOf({ [row.context]: bad })));
      expect(atSynth).toContain(row.context);
      if (!row.env) return;
      const env = { ...envOf(parseQueryContext(contextOf({}))), [row.env]: bad };
      expect(thrown(() => readQuerySettings(env))).toBe(atSynth);
    },
  );

  it('applies the synth defaults and writes them', () => {
    const settings = parseQueryContext(contextOf({}));
    expect(settings).toMatchObject({
      dailyCap: 40,
      indexWarnAfterHours: 48,
      conversationWindowTurns: 6,
      generationTemperature: 0.2,
      generationMaxTokens: 800,
      allowedOrigins: [],
      apiProtection: 'none',
      groundingThreshold: 0.7,
      guardrailTier: 'classic',
    });
    const env = envOf(settings);
    expect(env).toMatchObject({
      DAILY_CAP: '40',
      INDEX_WARN_AFTER_HOURS: '48',
      CONVERSATION_WINDOW_TURNS: '6',
      GENERATION_TEMPERATURE: '0.2',
      GENERATION_MAX_TOKENS: '800',
    });
    // The default mode and an empty origin list write no variable.
    expect(env).not.toHaveProperty('API_PROTECTION');
    expect(env).not.toHaveProperty('TRUSTED_ORIGINS');
    // An unset optional switch writes nothing; cold start applies its default.
    expect(env).not.toHaveProperty('NON_ANSWER_CHECK');
    expect(readQuerySettings(env)).toMatchObject({
      nonAnswerCheck: true,
      suppressDeprecated: true,
      apiProtection: 'none',
      allowedOrigins: [],
    });
  });

  it('defaults to 100 candidates and 20 passages to the model, written to the env and read back', () => {
    const env = envOf(parseQueryContext(contextOf({})));
    expect(env).toMatchObject({ RERANK_CANDIDATES: '100', PASSAGES_TO_MODEL: '20' });
    expect(readQuerySettings(env)).toMatchObject({ rerankCandidates: 100, passagesToModel: 20 });
    const { RERANK_CANDIDATES: _a, PASSAGES_TO_MODEL: _b, ...bare } = env;
    expect(readQuerySettings(bare)).toMatchObject({ rerankCandidates: 100, passagesToModel: 20 });
  });

  it('refuses passagesToModel above rerankCandidates at synth and at cold start, with the same message', () => {
    const atSynth = thrown(() => parseQueryContext(contextOf({ rerankCandidates: '10', passagesToModel: '20' })));
    expect(atSynth).toContain('passagesToModel');
    const env = { ...envOf(parseQueryContext(contextOf({}))), RERANK_CANDIDATES: '10', PASSAGES_TO_MODEL: '20' };
    expect(thrown(() => readQuerySettings(env))).toBe(atSynth);
  });

  it('names a missing required variable at cold start', () => {
    const env = envOf(parseQueryContext(contextOf({})));
    for (const name of [
      'SYSTEM_STATE_TABLE_NAME',
      'DAILY_CAP',
      'INDEX_WARN_AFTER_HOURS',
      'CONVERSATION_WINDOW_TURNS',
      'MODEL_ARN',
      'IO_GUARDRAIL_VERSION',
    ]) {
      const { [name]: _omit, ...partial } = env;
      expect(() => readQuerySettings(partial)).toThrow(`missing required env var: ${name}`);
    }
  });
});

it.each([undefined, ''])('defaults an absent result count at cold start (%j)', (numberOfResults) => {
  const env = envOf(parseQueryContext(contextOf({})));
  expect(readQuerySettings({ ...env, NUMBER_OF_RESULTS: numberOfResults }).numberOfResults).toBe(12);
});

it.each(['1', '100', ' 100 '])('accepts result count boundaries at synth and cold start (%j)', (raw) => {
  const settings = parseQueryContext(contextOf({ numberOfResults: raw }));
  expect(settings.numberOfResults).toBe(Number(raw));
  expect(readQuerySettings(envOf(settings)).numberOfResults).toBe(Number(raw));
});

it.each([
  ['NUMBER_OF_RESULTS', '101'],
  ['GENERATION_TEMPERATURE', '   '],
  ['GENERATION_TEMPERATURE', '\t\n'],
])('rejects invalid numeric settings independently at cold start (%s=%j)', (name, raw) => {
  const env = envOf(parseQueryContext(contextOf({})));
  expect(() => readQuerySettings({ ...env, [name]: raw })).toThrow(name);
});
