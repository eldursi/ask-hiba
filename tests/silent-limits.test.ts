// Guards whose removal keeps the system building and answering while the symptom points elsewhere:
// enforceSSL on the corpus, the query Lambda's concurrency cap, a grounding threshold or top-k of 0,
// generation settings, source hosts and the corpus bucket protections.
// Each knob is asserted through the stack, not only through its parser.
import { describe, it, expect } from 'vitest';
import { Match } from 'aws-cdk-lib/assertions';
import { queryLambda, queryLambdaEnv, synthIngestion, synthRetrieval, synthStacks } from './support/synth.js';

const SOURCES = { gitlabProjects: 'group/repo', confluenceSpaces: 'ENG' };

const templates = () => {
  const { ingestionTemplate, retrievalTemplate } = synthStacks(SOURCES);
  return { ingestion: ingestionTemplate, retrieval: retrievalTemplate };
};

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
    const query = queryLambda(templates().retrieval) as unknown as {
      Properties: { ReservedConcurrentExecutions?: number };
    };
    expect(query.Properties.ReservedConcurrentExecutions, 'the query Lambda has no concurrency cap').toBe(20);
  });

  // The stage admits less than the 20 reserved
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
  // so the title is "Too many questions right now", not "Something went wrong".
  it('answers a stage-throttle 429 with a contract error body and Retry-After 5', () => {
    templates().retrieval.hasResourceProperties('AWS::ApiGateway::GatewayResponse', {
      ResponseType: 'THROTTLED',
      StatusCode: '429',
      ResponseParameters: Match.objectLike({ 'gatewayresponse.header.Retry-After': "'5'" }),
      ResponseTemplates: {
        'application/json': JSON.stringify({
          error: 'Try again in a few seconds.',
          kind: 'request/rate-limited',
        }),
      },
    });
  });
});

describe('a grounding threshold of zero is refused, not merely discouraged', () => {
  it('refuses a disabling threshold through AskHibaRetrievalStack, not just through the parser', () => {
    expect(() => synthRetrieval({ ...SOURCES, groundingThreshold: '0' })).toThrow(/0, 1/);
  });
});

describe('the retrieval breadth knob refuses values outside the supported range', () => {
  // The parser existing does not help if `retrieval-stack.ts` goes back to its inline ternary.
  it.each(['0', '101'])('refuses breadth %s through the stack, not just through the parser', (numberOfResults) => {
    expect(() => synthRetrieval({ ...SOURCES, numberOfResults })).toThrow(/integer from 1 to 100/);
  });
});

// Generation settings are CDK context written to the query Lambda; bad values fail at synth.
describe('generation settings context', () => {
  const env = (context: Record<string, string>): Record<string, unknown> =>
    queryLambdaEnv(synthRetrieval({ ...SOURCES, ...context }));

  it('writes configured values, and accepts temperature 0 and 1', () => {
    expect(env({ generationTemperature: '0', generationMaxTokens: '64' })).toMatchObject({
      GENERATION_TEMPERATURE: '0',
      GENERATION_MAX_TOKENS: '64',
    });
    expect(env({ generationTemperature: '1', generationMaxTokens: '4096' })).toMatchObject({
      GENERATION_TEMPERATURE: '1',
      GENERATION_MAX_TOKENS: '4096',
    });
  });
});

// `gitlabBaseUrl` defaults to https://gitlab.com, so a renamed context read would send the export
// Lambda, with the destination's token, to public GitLab. The config validates the value; this
// checks that the value reaches the deployed Lambda.
describe('the ingestion stack fetches from the host it was told to', () => {
  const ingestionEnv = (context: Record<string, string>): Record<string, unknown>[] => {
    const fns = synthIngestion({ ...SOURCES, ...context }).findResources('AWS::Lambda::Function');
    const envs = Object.values(fns).map(
      (r) =>
        (r as { Properties?: { Environment?: { Variables?: Record<string, unknown> } } }).Properties?.Environment
          ?.Variables ?? {},
    );
    expect(envs.length, 'no Lambdas in the ingestion stack - it changed shape').toBeGreaterThan(0);
    return envs;
  };

  const envValue = (envs: Record<string, unknown>[], key: string): unknown =>
    envs.map((e) => e[key]).find((v) => v !== undefined);

  it('sends the configured GitLab host, never the public gitlab.com default', () => {
    const envs = ingestionEnv({ gitlabBaseUrl: 'https://gitlab.internal.example.com' });
    expect(envValue(envs, 'GITLAB_BASE_URL')).toBe('https://gitlab.internal.example.com');
    expect(
      JSON.stringify(envs),
      'the public GitLab reached a Lambda that is configured for a self-hosted host',
    ).not.toContain('https://gitlab.com');
  });

  it('sends the configured Confluence host, not the placeholder tenant', () => {
    const envs = ingestionEnv({ confluenceBaseUrl: 'https://real.atlassian.net' });
    expect(envValue(envs, 'CONFLUENCE_BASE_URL')).toBe('https://real.atlassian.net');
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
    expect(corpus, 'no CorpusBucket - a rename would stop this check from looking at it').toBeDefined();
    return (corpus![1] as { Properties: Record<string, unknown> }).Properties;
  };

  it('blocks public access on all four settings, not three of them', () => {
    expect(corpusBucket().PublicAccessBlockConfiguration).toEqual({
      BlockPublicAcls: true,
      BlockPublicPolicy: true,
      IgnorePublicAcls: true,
      RestrictPublicBuckets: true,
    });
  });
});
