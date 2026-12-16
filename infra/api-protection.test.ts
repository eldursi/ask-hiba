// Context apiProtection: `none` leaves the API public (no resource policy, authorization
// NONE); `secret-header` adds the shared secret and wires the query Lambda to read it.
// An unknown value fails synth with the allowed list.
import { describe, it, expect } from 'vitest';
import { queryLambda as queryFn, synthRetrieval as synth } from '../tests/support/synth.js';

describe('apiProtection context on the retrieval stack', () => {
  it.each([{}, { apiProtection: 'none' }])('synthesizes the open API with %j', (context) => {
    const t = synth(context);
    const api = Object.values(t.findResources('AWS::ApiGateway::RestApi'))[0] as any;
    expect(api.Properties.Policy).toBeUndefined();
    const methods = Object.values(t.findResources('AWS::ApiGateway::Method')) as any[];
    expect(methods.length).toBeGreaterThan(0);
    for (const m of methods) expect(m.Properties.AuthorizationType).toBe('NONE');
  });

  it('fails synth on an unknown mode and names the allowed modes', () => {
    expect(() => synth({ apiProtection: 'iam' })).toThrow(/apiProtection.*"iam".*allowed: none, secret-header/);
  });

  it.each([{}, { apiProtection: 'none' }])('creates no shared secret and sets no protection env with %j', (context) => {
    const t = synth(context);
    t.resourceCountIs('AWS::SecretsManager::Secret', 0);
    const vars = queryFn(t).Properties.Environment.Variables;
    expect(vars).not.toHaveProperty('API_PROTECTION');
    expect(vars).not.toHaveProperty('API_PROTECTION_SECRET_ARN');
  });
});

describe('apiProtection secret-header', () => {
  const t = synth({ apiProtection: 'secret-header' });
  const secrets = t.findResources('AWS::SecretsManager::Secret');
  const [secretId] = Object.keys(secrets);

  it('creates one shared secret the Owner sets', () => {
    expect(Object.keys(secrets)).toHaveLength(1);
    expect(secretId).toMatch(/ProxySecret/);
  });

  it('wires the mode and the secret ARN into the query Lambda, read through the secrets extension', () => {
    const fn = queryFn(t);
    const vars = fn.Properties.Environment.Variables;
    expect(vars.API_PROTECTION).toBe('secret-header');
    expect(vars.API_PROTECTION_SECRET_ARN).toEqual({ Ref: secretId });
    expect(JSON.stringify(fn.Properties.Layers)).toContain('AWS-Parameters-and-Secrets-Lambda-Extension');
  });

  it('grants the query Lambda read access to that secret only', () => {
    const policies = Object.values(t.findResources('AWS::IAM::Policy')) as any[];
    const reads = policies.flatMap((p) => p.Properties.PolicyDocument.Statement).filter((s: any) =>
      [s.Action].flat().includes('secretsmanager:GetSecretValue'),
    );
    expect(reads).toHaveLength(1);
    expect(reads[0].Resource).toEqual({ Ref: secretId });
  });

  it('keeps the API itself without a resource policy or authorizer', () => {
    const api = Object.values(t.findResources('AWS::ApiGateway::RestApi'))[0] as any;
    expect(api.Properties.Policy).toBeUndefined();
    for (const m of Object.values(t.findResources('AWS::ApiGateway::Method')) as any[]) {
      expect(m.Properties.AuthorizationType).toBe('NONE');
    }
  });
});
