// Architecture test: the /query edge shape, so the REST API and the query Lambda
// config cannot drift silently.
import { describe, it, expect } from 'vitest';
import { queryLambda, synthRetrieval as synth } from '../support/synth.js';

describe('architecture: /query REST API edge', () => {
  // Verifies the query endpoint is an API Gateway REST API, not an HTTP API/WAF substitute.
  it('synthesizes a REST API for /query', () => {
    const template = synth();
    template.resourceCountIs('AWS::ApiGateway::RestApi', 1);
    template.hasResourceProperties('AWS::ApiGateway::Method', {
      HttpMethod: 'POST',
      AuthorizationType: 'NONE',
    });
  });

  // ADR-0020 defers API authentication. This pins that decision: no resource policy,
  // no IP condition, so a restored allowlist (or a half-removed one) fails here and must come with
  // an ADR change.
  it('synthesizes the REST API with no resource policy', () => {
    const apis = Object.values(synth().findResources('AWS::ApiGateway::RestApi')) as any[];
    expect(apis).toHaveLength(1);
    expect(apis[0].Properties).not.toHaveProperty('Policy');
  });

  it('creates no API credential resources or query Lambda layers', () => {
    const template = synth();
    template.resourceCountIs('AWS::SecretsManager::Secret', 0);
    template.resourceCountIs('AWS::ApiGateway::Authorizer', 0);
    expect(queryLambda(template).Properties).not.toHaveProperty('Layers');
  });

  // The query Lambda must give up before API Gateway's integration timeout.
  it('the query Lambda times out before API Gateway', () => {
    // Then the application returns its own typed error with a traceId, not an uncorrelated 504.
    const query = queryLambda(synth()) as unknown as { Properties: { Timeout: number; MemorySize: number } };
    expect(query.Properties.Timeout).toBeLessThan(29);
    expect(query.Properties.MemorySize).toBeGreaterThan(128);
  });
});

// The default endpoint is REGIONAL and accepts TLS 1.2 or 1.3 only. The enhanced policy needs
// an endpoint access mode (BASIC).
describe('architecture: /query REST API transport', () => {
  it('uses a REGIONAL endpoint, the enhanced TLS 1.2 policy and BASIC access mode', () => {
    const template = synth();
    template.hasResourceProperties('AWS::ApiGateway::RestApi', {
      EndpointConfiguration: { Types: ['REGIONAL'] },
      SecurityPolicy: 'SecurityPolicy_TLS13_1_2_2021_06',
      EndpointAccessMode: 'BASIC',
    });
  });
});
