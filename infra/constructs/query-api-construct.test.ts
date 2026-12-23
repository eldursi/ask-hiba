// The query API's Lambda permissions and the query role's Bedrock actions, on the synthesized template.
import { describe, it, expect } from 'vitest';
import { synthRetrieval } from '../../tests/support/synth.js';

const template = synthRetrieval();

describe('QueryApiConstruct', () => {
  // API Gateway invokes the Lambda from the deployed stage only. The console's test-invoke button needs its own
  // permission per method; without it, the 2 methods have 1 permission each.
  it('grants API Gateway invoke from the deployed stage only, with no test-invoke-stage permission', () => {
    const sourceArns = Object.values(template.findResources('AWS::Lambda::Permission'))
      .filter((p) => (p as { Properties: { Principal?: string } }).Properties.Principal === 'apigateway.amazonaws.com')
      .map((p) => JSON.stringify((p as { Properties: { SourceArn: unknown } }).Properties.SourceArn));
    expect(sourceArns.filter((arn) => arn.includes('test-invoke-stage'))).toEqual([]);
    expect(sourceArns.filter((arn) => arn.includes('/POST/query'))).toHaveLength(1);
    expect(sourceArns.filter((arn) => arn.includes('/POST/feedback'))).toHaveLength(1);
  });

  // Inference on an inference profile needs only bedrock:InvokeModel; no runtime code reads the profile.
  it('grants the query role no bedrock:GetInferenceProfile', () => {
    const policies = Object.entries(template.findResources('AWS::IAM::Policy')).filter(([id]) =>
      id.startsWith('QueryApiQueryFn'),
    );
    expect(policies.length).toBeGreaterThan(0);
    expect(JSON.stringify(policies)).toContain('bedrock:InvokeModel');
    expect(JSON.stringify(policies)).not.toContain('bedrock:GetInferenceProfile');
  });
});

it('publishes the query URL as a standard String parameter and keeps the endpoint output', () => {
  const apiId = Object.keys(template.findResources('AWS::ApiGateway::RestApi'))[0]!;
  const stageId = Object.keys(template.findResources('AWS::ApiGateway::Stage'))[0]!;
  const parameters = Object.values(template.findResources('AWS::SSM::Parameter'));
  expect(parameters).toHaveLength(1);
  expect(parameters[0].Properties).toMatchObject({
    Name: '/ask-hiba/query-api-url',
    Type: 'String',
    Tier: 'Standard',
  });
  const value = JSON.stringify(parameters[0].Properties.Value);
  expect(value).toContain(apiId);
  expect(value).toContain(stageId);
  expect(
    template.toJSON().Outputs[Object.keys(template.toJSON().Outputs).find((id) => id.startsWith('QueryApiEndpoint'))!]
      .Value,
  ).toEqual(parameters[0].Properties.Value);
});
