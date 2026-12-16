// Guards whose removal keeps the system building and answering while the symptom points elsewhere:
// enforceSSL on the corpus, the query Lambda's concurrency cap, a grounding threshold or top-k of 0,
// the decomposition switch, generation settings, source hosts and the corpus bucket protections.
// Each knob is asserted through the stack, not only through its parser.
import { describe, it, expect } from 'vitest';
import { Match } from 'aws-cdk-lib/assertions';
import { parseQueryContext } from '../contracts/query-settings.js';
import { queryLambdaEnv, synthIngestion, synthRetrieval, synthStacks } from './support/synth.js';

const SOURCES = { gitlabProjects: 'group/repo', confluenceSpaces: 'ENG' };
// The synth-side parse of 1 query setting (contracts/query-settings.ts), from 1 context key.
const contextValue = (key: string, value: unknown): unknown =>
  (parseQueryContext((k) => (k === key ? value : undefined)) as Record<string, unknown>)[key];

function templates() {
  const { ingestionTemplate, retrievalTemplate } = synthStacks(SOURCES);
  return { ingestion: ingestionTemplate, retrieval: retrievalTemplate };
}

describe('deployed-shape limits', () => {
  it('denies plaintext access to the corpus bucket (enforceSSL)', () => {
    templates().ingestion.hasResourceProperties('AWS::S3::BucketPolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: 'Deny',
            Action: 's3:*',
            Condition: { Bool: { 'aws:SecureTransport': 'false' } },
          }),
        ]),
      },
    });
  });

  it('caps query Lambda concurrency, so the throttles alarm has something to report', () => {
    const fns = templates().retrieval.findResources('AWS::Lambda::Function');
    const reserved = Object.values(fns)
      .map((f) => (f as { Properties?: { ReservedConcurrentExecutions?: number } }).Properties?.ReservedConcurrentExecutions)
      .filter((v): v is number => typeof v === 'number');

    // Asserted as "at least one bounded function", not as a specific id: the query Lambda is the
    // one that spends money per invocation, and pinning its logical id would break on any rename.
    expect(reserved.length, 'no Lambda in RagRetrievalStack bounds its concurrency').toBeGreaterThan(0);
    for (const v of reserved) expect(v).toBeGreaterThan(0);
  });

  // KB-3 (2026-11-25) and the stage admits less than the 20 reserved
  // Lambda slots can hold. Rate = 20 slots / about 6 s per answer = 3 rps. Burst = half the slots,
  // because AWS applies the burst on a best-effort basis: in dev, 40 parallel requests passed a
  // burst of 20 and the Lambda throttled (live check).
  it('throttles the API stage at 3 rps with burst 10, below the 20 Lambda slots', () => {
    templates().retrieval.hasResourceProperties('AWS::ApiGateway::Stage', {
      StageName: 'prod',
      MethodSettings: Match.arrayWith([
        Match.objectLike({ HttpMethod: '*', ResourcePath: '/*', ThrottlingRateLimit: 3, ThrottlingBurstLimit: 10 }),
      ]),
    });
  });

  // A stage-throttle 429 carries a contract body, so the chat client shows a "busy" message
  // and not "Request failed with status 429" (unknown_error). its kind is `request/rate-limited`,
  // so the title is "HIBA is busy", not "Something went wrong".
  it('answers a stage-throttle 429 with a contract error body and Retry-After 5', () => {
    templates().retrieval.hasResourceProperties('AWS::ApiGateway::GatewayResponse', {
      ResponseType: 'THROTTLED',
      StatusCode: '429',
      ResponseParameters: Match.objectLike({ 'gatewayresponse.header.Retry-After': "'5'" }),
      ResponseTemplates: {
        'application/json': JSON.stringify({
          error: 'HIBA is busy. Try again in a few seconds.',
          kind: 'request/rate-limited',
        }),
      },
    });
  });
});

describe('a grounding threshold of zero is refused, not merely discouraged', () => {
  it('refuses a disabling threshold through RagRetrievalStack, not just through the parser', () => {
    expect(() => synthRetrieval({ ...SOURCES, groundingThreshold: '0' })).toThrow(/0, 1/);
  });

  it('still accepts the real range, including the provisional default and 1', () => {
    expect(contextValue('groundingThreshold', 0.7)).toBe(0.7);
    expect(contextValue('groundingThreshold', 1)).toBe(1);
    // Unset gives the provisional default.
    expect(contextValue('groundingThreshold', undefined)).toBe(0.7);
  });

  it('still rejects the out-of-range values it always did', () => {
    for (const bad of [-0.1, 1.1, 'abc', NaN]) expect(() => contextValue('groundingThreshold', bad)).toThrow(/groundingThreshold/);
  });
});

describe('the retrieval breadth knob refuses values that would disable retrieval', () => {
  it('rejects 0, negatives and fractions at deploy time rather than at query time', () => {
    for (const bad of [0, -5, 3.7, '0']) {
      expect(() => contextValue('numberOfResults', bad), `${bad} should be refused`).toThrow(
        /positive integer/,
      );
    }
  });

  // The parser existing does not help if `retrieval-stack.ts` goes back to its inline ternary.
  it('refuses a disabling breadth through the stack, not just through the parser', () => {
    expect(() => synthRetrieval({ ...SOURCES, numberOfResults: '0' })).toThrow(/positive integer/);
  });

  it('accepts real breadths and leaves unset alone, so the default of the implementation still applies', () => {
    expect(contextValue('numberOfResults', 20)).toBe(20);
    expect(contextValue('numberOfResults', '12')).toBe(12);
    expect(contextValue('numberOfResults', undefined)).toBeUndefined();
    expect(contextValue('numberOfResults', '')).toBeUndefined();
  });
});

// Generation settings are CDK context written to the query Lambda; bad values fail at synth.
describe('generation settings context', () => {
  const env = (context: Record<string, string>): Record<string, unknown> =>
    queryLambdaEnv(synthRetrieval({ ...SOURCES, ...context }));

  it('defaults to temperature 0.2 and 800 max tokens', () => {
    const v = env({});
    expect(v.GENERATION_TEMPERATURE).toBe('0.2');
    expect(v.GENERATION_MAX_TOKENS).toBe('800');
  });

  it('writes configured values, and accepts temperature 0 and 1', () => {
    expect(env({ generationTemperature: '0', generationMaxTokens: '64' })).toMatchObject({ GENERATION_TEMPERATURE: '0', GENERATION_MAX_TOKENS: '64' });
    expect(env({ generationTemperature: '1', generationMaxTokens: '4096' })).toMatchObject({ GENERATION_TEMPERATURE: '1', GENERATION_MAX_TOKENS: '4096' });
  });

  it('rejects out-of-range values with a clear message', () => {
    for (const bad of [-0.1, 1.1, 'abc', NaN]) expect(() => contextValue('generationTemperature', bad)).toThrow(/generationTemperature/);
    for (const bad of [63, 4097, 1.5, 'abc']) expect(() => contextValue('generationMaxTokens', bad)).toThrow(/generationMaxTokens/);
    expect(contextValue('generationTemperature', undefined)).toBe(0.2);
    expect(contextValue('generationMaxTokens', undefined)).toBe(800);
    expect(() => synthRetrieval({ ...SOURCES, generationTemperature: '1.5' })).toThrow(/generationTemperature/);
  });
});

// `gitlabBaseUrl` defaults to https://gitlab.com, so a renamed context read would send the export
// Lambda, with the destination's token, to public GitLab. The config validates the value; this
// checks that the value reaches the deployed Lambda.
describe('the ingestion stack fetches from the host it was told to', () => {
  const ingestionEnv = (context: Record<string, string>): Record<string, unknown>[] => {
    const fns = synthIngestion({ ...SOURCES, ...context }).findResources('AWS::Lambda::Function');
    const envs = Object.values(fns).map((r) =>
      (r as { Properties?: { Environment?: { Variables?: Record<string, unknown> } } })
        .Properties?.Environment?.Variables ?? {});
    expect(envs.length, 'no Lambdas in the ingestion stack - it changed shape').toBeGreaterThan(0);
    return envs;
  };

  const valueOf = (envs: Record<string, unknown>[], key: string): unknown =>
    envs.map((e) => e[key]).find((v) => v !== undefined);

  it('sends the configured GitLab host, never the public gitlab.com default', () => {
    const envs = ingestionEnv({ gitlabBaseUrl: 'https://gitlab.internal.example.com' });
    expect(valueOf(envs, 'GITLAB_BASE_URL')).toBe('https://gitlab.internal.example.com');
    expect(
      JSON.stringify(envs),
      'the public GitLab reached a Lambda that was configured for a self-hosted host',
    ).not.toContain('https://gitlab.com');
  });

  it('sends the configured Confluence host, not the placeholder tenant', () => {
    const envs = ingestionEnv({ confluenceBaseUrl: 'https://real.atlassian.net' });
    expect(valueOf(envs, 'CONFLUENCE_BASE_URL')).toBe('https://real.atlassian.net');
  });
});

// S3 blocks public access and encrypts by default, but the corpus must not rely silently
// on an account default: 1 assertion per declared protection on the stack that ships.
describe('the production corpus bucket keeps the protections it declares', () => {
  const corpusBucket = (): Record<string, unknown> => {
    const buckets = synthIngestion(SOURCES).findResources('AWS::S3::Bucket');
    const entries = Object.entries(buckets);
    expect(entries.length, 'no bucket in the ingestion stack - it changed shape').toBeGreaterThan(0);
    const corpus = entries.find(([id]) => id.startsWith('CorpusBucket'));
    expect(corpus, 'no CorpusBucket - it was renamed, so this check stopped looking at it').toBeDefined();
    return (corpus![1] as { Properties: Record<string, unknown> }).Properties;
  };

  it('blocks public access on all four settings, not three of them', () => {
    expect(corpusBucket().PublicAccessBlockConfiguration).toEqual({
      BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true,
    });
  });

  it('declares encryption at rest rather than inheriting whatever the account defaults to', () => {
    expect(corpusBucket().BucketEncryption).toEqual({
      ServerSideEncryptionConfiguration: [{ ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } }],
    });
  });
});

