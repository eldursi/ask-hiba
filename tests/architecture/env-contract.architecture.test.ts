// Architecture test: the query Lambda env is written from contracts/query-settings.ts and read only through it.
// infra writes the variables and src/compose.ts reads them, with no compiler link between the two.
// This synthesizes the real stack and boots the real wiring file with its env. A dropped
// optional variable changes behaviour silently, so the guards below name each one.
import { describe, it, expect } from 'vitest';
import { IMPORT_LOCK, INDEX_LOCK, SYNC_TIMING } from '../../infra/constructs/sync-timing.js';
import { QUERY_ENV_NAMES, queryLambdaEnvironment } from '../../contracts/query-settings.js';
import { createProductionApp } from '../../src/compose.js';
import {
  PRODUCTION_CONTEXT, asDeployedEnv, grantCovers, policyStatements, queryLambdaEnv as envOf, synthIngestion, synthRetrieval,
} from '../support/synth.js';

// The production context: the dev default omits keys (modelArn) that every production deploy sets.
const queryLambdaEnv = (overrides: Record<string, unknown> = {}): Record<string, unknown> =>
  envOf(synthRetrieval({ ...PRODUCTION_CONTEXT, ...overrides }));

describe('architecture: the query Lambda env contract satisfies the wiring file', () => {
  it('composes the production app from exactly the variables infra deploys', () => {
    const env = asDeployedEnv(queryLambdaEnv());
    // No try/catch: a throw here IS the finding, and its message names the missing variable.
    expect(() => createProductionApp(env)).not.toThrow();
  });

  // Secret-header mode adds API_PROTECTION and API_PROTECTION_SECRET_ARN. Both
  // halves must agree on the names, or the Lambda fails at cold start (or, worse, serves openly).
  it('composes the production app in secret-header mode, with the shared secret wired', () => {
    const env = asDeployedEnv(queryLambdaEnv({ apiProtection: 'secret-header' }));
    expect(createProductionApp(env).sharedSecret).toBeTypeOf('function');
  });

  // `compose.ts` requires MODEL_ARN in TWO places (the generation implementation and the non-answer
  // check), while infra only sets it when the modelArn prop is present. That conditional is
  // invisible from the application side.
  it('deploys MODEL_ARN on the production context', () => {
    expect(queryLambdaEnv().MODEL_ARN, 'compose requires MODEL_ARN at cold start').toBeDefined();
  });

  // One engine, so no engine switch. The managed-KB engine and RETRIEVAL_BACKEND were removed.
  it('deploys no RETRIEVAL_BACKEND engine switch', () => {
    expect(queryLambdaEnv().RETRIEVAL_BACKEND).toBeUndefined();
  });

  // The dev default deliberately omits modelArn, and that is FINE - `parseProductionConfig`
  // refuses to build a deploy without it. Pinned so nobody "fixes" the omission by giving
  // MODEL_ARN a default: a fallback value would hide a missing production setting. The guarantee lives in the deploy gate, not in a fallback value.
  it('leaves MODEL_ARN unset on the dev default, where the deploy gate is what enforces it', () => {
    expect(envOf(synthRetrieval()).MODEL_ARN).toBeUndefined();
  });

  // Guards the direction that fails silently rather than loudly. These three change BEHAVIOUR by
  // their absence, so a drop is invisible: no throw, no alarm, a healthy-looking deployment.
  it('deploys every variable whose ABSENCE would silently change behaviour', () => {
    const vars = queryLambdaEnv();
    // Absent => the freshness check has nothing to check and admits every query.
    expect(vars.FRESHNESS_REQUIRED_SOURCES, 'freshness check needs its source list').toBeDefined();
    // Absent => requiredPositiveInt throws; present but wrong => the stale-index warning moves
    // silently. This threshold replaced the 28-hour refusal (MAX_FRESHNESS_SECONDS).
    expect(vars.INDEX_WARN_AFTER_HOURS, 'context indexWarnAfterHours, default 48').toBe('48');
    expect(vars.MAX_FRESHNESS_SECONDS, 'the 28-hour refusal is gone').toBeUndefined();
    // Absent => entry.ts computes an empty allowlist and every browser request is rejected.
    expect(vars.TRUSTED_ORIGINS, 'browser access').toBe('https://backstage.example.test');
  });

  // The stale-index threshold is configuration. The context reaches the Lambda, and a value
  // that is not a positive whole number of hours fails synth rather than cold start.
  it('deploys the indexWarnAfterHours context as INDEX_WARN_AFTER_HOURS', () => {
    expect(queryLambdaEnv({ indexWarnAfterHours: '72' }).INDEX_WARN_AFTER_HOURS).toBe('72');
    expect(() => queryLambdaEnv({ indexWarnAfterHours: '0' })).toThrow(/indexWarnAfterHours/);
  });
});

// 1 answer path: Converse. The RetrieveAndGenerate rollback, GENERATION_PATH and context
// `generationPath` were removed. The reranker ARN and the Rerank grant exist only when set.
describe('architecture: the one answer path', () => {
  const queryPolicyActions = (overrides: Record<string, unknown> = {}): string[] => {
    const json = JSON.stringify(synthRetrieval({ ...PRODUCTION_CONTEXT, ...overrides }).findResources('AWS::IAM::Policy'));
    return [...json.matchAll(/"(bedrock:[A-Za-z]+)"/g)].map((m) => m[1]!);
  };
  const RERANKER = 'arn:aws:bedrock:eu-central-1::foundation-model/test-reranker';

  // The answer path is Converse with hybrid S3 Vectors retrieval.
  it('defaults to Converse + hybrid retrieval: no reranker variable and no Rerank grant', () => {
    const vars = queryLambdaEnv();
    expect(vars.VECTOR_INDEX_ARN).toBeDefined();
    expect(vars.RERANKER_MODEL_ARN).toBeUndefined();
    expect(queryPolicyActions()).not.toContain('bedrock:Rerank');
  });

  // No path switch. A leftover context `generationPath` is not read: it changes nothing.
  it('deploys no GENERATION_PATH and grants no bedrock:RetrieveAndGenerate', () => {
    expect(queryLambdaEnv().GENERATION_PATH).toBeUndefined();
    expect(queryLambdaEnv({ generationPath: 'retrieve-and-generate' })).toEqual(queryLambdaEnv());
    expect(queryPolicyActions()).not.toContain('bedrock:RetrieveAndGenerate');
    expect(queryPolicyActions()).toEqual(expect.arrayContaining(['bedrock:InvokeModel', 'bedrock:ApplyGuardrail']));
    expect(queryPolicyActions(), 'no KB Retrieve').not.toContain('bedrock:Retrieve');
  });

  it('turns the Rerank step on with its reranker, grants, and composes', () => {
    const on = { rerankerModelArn: RERANKER };
    const vars = queryLambdaEnv(on);
    expect(vars).toMatchObject({ RERANKER_MODEL_ARN: RERANKER });
    expect(queryPolicyActions(on)).toEqual(expect.arrayContaining(['bedrock:InvokeModel', 'bedrock:Rerank']));
    expect(() => createProductionApp(asDeployedEnv(vars))).not.toThrow();
  });

  // Rerank also needs bedrock:InvokeModel on the reranker model, which lives in eu-central-1
  // (https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-prereq.html). An eu-west-1-only
  // foundation-model grant would make every Rerank call fail with AccessDenied.
  it('grants bedrock:InvokeModel on the eu-central-1 reranker model', () => {
    const reranker = 'arn:aws:bedrock:eu-central-1::foundation-model/cohere.rerank-v3-5:0';
    const statements = policyStatements(synthRetrieval({ ...PRODUCTION_CONTEXT, rerankerModelArn: reranker }))
      .filter((s) => [s.Action].flat().includes('bedrock:InvokeModel'));
    expect(statements.some((s) => [s.Resource].flat().some((r) => grantCovers(r, reranker)))).toBe(true);
  });
});

// Ownership expiries are fixed from an execution start, and only the acceptance Lambda writes them.
// A hard-coded fallback on the construct would still compile, so this checks the synthesized values.
describe('architecture: the deployed ownership expiries are IMPORT_LOCK and INDEX_LOCK', () => {
  it('the acceptance Lambda alone carries the expiries; no importer carries a lock length', () => {
    const template = synthIngestion(PRODUCTION_CONTEXT);
    const vars = Object.values(template.findResources('AWS::Lambda::Function'))
      .map((fn) => (fn as any).Properties?.Environment?.Variables ?? {});
    const owners = vars.filter((v) => v.IMPORT_OWNERSHIP_SECONDS !== undefined);
    expect(owners, 'Lambdas that write ownership expiries').toHaveLength(1);
    expect(owners[0]).toMatchObject({
      IMPORT_OWNERSHIP_SECONDS: String(IMPORT_LOCK.toSeconds()), INDEX_OWNERSHIP_SECONDS: String(INDEX_LOCK.toSeconds()),
      DRAIN_SECONDS: String(SYNC_TIMING.drainWait.toSeconds()),
    });
    expect(owners[0].SYSTEM_STATE_TABLE_NAME, 'ownership expiries without a control table').toBeDefined();
    expect(vars.filter((v) => v.SOURCE_LOCK_SECONDS !== undefined)).toEqual([]);
  });
});

// Two directions: every contract key is deployable, and compose reads nothing unlisted.
describe('architecture: the query Lambda env contract file', () => {
  const CONTRACT_KEYS = [...QUERY_ENV_NAMES].sort();
  // CDK's paramsAndSecrets option writes these; they are not application settings.
  const EXTENSION_KEYS = [
    'PARAMETERS_SECRETS_EXTENSION_CACHE_ENABLED', 'PARAMETERS_SECRETS_EXTENSION_CACHE_SIZE',
    'PARAMETERS_SECRETS_EXTENSION_HTTP_PORT', 'PARAMETERS_SECRETS_EXTENSION_LOG_LEVEL',
    'PARAMETERS_SECRETS_EXTENSION_MAX_CONNECTIONS', 'SECRETS_MANAGER_TIMEOUT_MILLIS',
    'SECRETS_MANAGER_TTL', 'SSM_PARAMETER_STORE_TIMEOUT_MILLIS', 'SSM_PARAMETER_STORE_TTL',
  ];

  it('the synthesised env keys, across the deploy modes, equal the contract keys', () => {
    const everyOptionOn = {
      apiProtection: 'secret-header',
      rerankerModelArn: 'arn:aws:bedrock:eu-central-1::foundation-model/test-reranker',
      nonAnswerCheckModelArn: 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.anthropic.judge',
      nonAnswerCheck: 'on',
      generationTemperature: '0.2',
      generationMaxTokens: '800',
    };
    const deployed = new Set([...Object.keys(queryLambdaEnv()), ...Object.keys(queryLambdaEnv(everyOptionOn))]);
    expect([...deployed].filter((name) => !EXTENSION_KEYS.includes(name)).sort()).toEqual(CONTRACT_KEYS);
  });

  it('compose reads no variable outside the contract', () => {
    const read = new Set<string>();
    const vars = asDeployedEnv(queryLambdaEnv({ apiProtection: 'secret-header' }));
    const env = new Proxy(vars, {
      get: (target, name) => {
        if (typeof name === 'string') read.add(name);
        return target[name as string];
      },
    });
    createProductionApp(env);
    expect(read.size, 'the proxy saw the reads').toBeGreaterThan(0);
    expect([...read].filter((name) => !CONTRACT_KEYS.includes(name))).toEqual([]);
  });

  it('the construct refuses a variable the contract does not list, and a missing required one', () => {
    const deployed = asDeployedEnv(queryLambdaEnv());
    expect(() => queryLambdaEnvironment({ ...deployed, NOT_IN_CONTRACT: 'x' })).toThrow(/NOT_IN_CONTRACT/);
    const { DAILY_CAP: _omit, ...missing } = deployed;
    expect(() => queryLambdaEnvironment(missing)).toThrow(/DAILY_CAP/);
  });

  it('NON_ANSWER_CHECK is settable by deploy', () => {
    expect(queryLambdaEnv({ nonAnswerCheck: 'off' }).NON_ANSWER_CHECK).toBe('off');
  });
});
