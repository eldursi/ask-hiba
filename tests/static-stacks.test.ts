// ADR-0029: docs share the retrieval API and never create a third stack or CloudFront distribution.
import { describe, it, expect, afterEach } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { buildApp } from '../infra/app.js';
import { NO_BUNDLING, TEST_EMBEDDING_MODEL_ARN, testOutdir } from './support/test-app.js';
import { DOCS_SITE_PATH } from '../infra/constructs/docs-site-construct.js';

const app = (context: Record<string, unknown> = {}) =>
  buildApp({ ...NO_BUNDLING, embeddingModelArn: TEST_EMBEDDING_MODEL_ARN, ...context }, testOutdir());
const stacks = (context: Record<string, unknown> = {}) =>
  app(context).node.children.filter((c): c is Stack => Stack.isStack(c));
const names = (context: Record<string, unknown> = {}) =>
  stacks(context)
    .map((s) => s.stackName)
    .sort();
let created = false;
const fakeBuild = () => {
  if (existsSync(DOCS_SITE_PATH)) return;
  mkdirSync(DOCS_SITE_PATH, { recursive: true });
  writeFileSync(join(DOCS_SITE_PATH, 'index.html'), '<html></html>');
  created = true;
};
afterEach(() => {
  if (created) rmSync(DOCS_SITE_PATH, { recursive: true, force: true });
  created = false;
});

const docsTemplate = (context: Record<string, unknown> = {}) => {
  fakeBuild();
  return Template.fromStack(
    stacks({ docsSite: 'true', ...context }).find((s) => s.stackName.startsWith('AskHibaRetrievalStack'))!,
  );
};

describe('optional documentation on the retrieval API', () => {
  it('keeps exactly 2 stacks with or without the flag or build folder', () => {
    const expected = ['AskHibaIngestionStack', 'AskHibaRetrievalStack'];
    expect(names()).toEqual(expected);
    fakeBuild();
    expect(names()).toEqual(expected);
    expect(names({ docsSite: 'true' })).toEqual(expected);
  });

  it('requires built assets when docsSite is enabled', () => {
    if (existsSync(DOCS_SITE_PATH)) return;
    expect(() => names({ docsSite: 'true' })).toThrow(/docsSite.*site/);
  });

  it('adds no docs routes or docs parameter when disabled', () => {
    const template = Template.fromStack(stacks().find((s) => s.stackName === 'AskHibaRetrievalStack')!);
    expect(
      Object.values(template.findResources('AWS::ApiGateway::Method')).map((r) => r.Properties.HttpMethod),
    ).not.toContain('GET');
    template.resourceCountIs('AWS::SSM::Parameter', 1);
  });

  it('serves docs privately through S3 GET integrations and redirects the entry URL', () => {
    const template = docsTemplate();
    template.resourceCountIs('AWS::CloudFront::Distribution', 0);
    const methods = Object.values(template.findResources('AWS::ApiGateway::Method'));
    const s3 = methods.filter((r) => r.Properties.Integration?.Type === 'AWS');
    expect(s3).toHaveLength(1);
    expect(s3[0]!.Properties).toMatchObject({
      HttpMethod: 'GET',
      AuthorizationType: 'NONE',
      Integration: {
        IntegrationHttpMethod: 'GET',
        RequestParameters: { 'integration.request.path.key': 'method.request.path.proxy' },
      },
    });
    expect(JSON.stringify(s3[0]!.Properties.Integration.Uri)).toContain('s3:path/');
    expect(s3[0]!.Properties.Integration.IntegrationResponses).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          StatusCode: '200',
          ResponseParameters: { 'method.response.header.Content-Type': 'integration.response.header.Content-Type' },
        }),
        expect.objectContaining({ StatusCode: '404', SelectionPattern: '403|404' }),
        expect.objectContaining({ StatusCode: '500', SelectionPattern: '5\\d{2}' }),
      ]),
    );
    const redirect = methods.find((r) => r.Properties.Integration?.Type === 'MOCK');
    expect(redirect!.Properties.Integration.IntegrationResponses[0]).toMatchObject({
      StatusCode: '302',
      ResponseParameters: { 'method.response.header.Location': "'docs/index.html'" },
    });
    const role = Object.entries(template.findResources('AWS::IAM::Role')).find(([, r]) =>
      JSON.stringify(r.Properties.AssumeRolePolicyDocument).includes('apigateway.amazonaws.com'),
    )!;
    const policy = Object.values(template.findResources('AWS::IAM::Policy')).find((r) =>
      JSON.stringify(r.Properties.Roles).includes(role[0]),
    )!;
    expect(policy.Properties.PolicyDocument.Statement).toHaveLength(1);
    expect(policy.Properties.PolicyDocument.Statement[0]).toMatchObject({ Action: 's3:GetObject', Effect: 'Allow' });
    const docsBucketId = Object.keys(template.findResources('AWS::S3::Bucket')).find((id) =>
      id.startsWith('DocsSite'),
    )!;
    expect(JSON.stringify(policy.Properties.PolicyDocument.Statement[0].Resource)).toContain(docsBucketId);
    template.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
    });
  });

  it('overrides only the docs method throttles and passes browser binary responses through', () => {
    const template = docsTemplate();
    template.hasResourceProperties('AWS::ApiGateway::RestApi', { BinaryMediaTypes: ['*/*'] });
    template.hasResourceProperties('AWS::ApiGateway::Stage', {
      MethodSettings: Match.arrayWith([
        Match.objectLike({ HttpMethod: '*', ResourcePath: '/*', ThrottlingRateLimit: 3, ThrottlingBurstLimit: 10 }),
        Match.objectLike({
          HttpMethod: 'GET',
          ResourcePath: '/~1docs',
          ThrottlingRateLimit: 50,
          ThrottlingBurstLimit: 100,
        }),
        Match.objectLike({
          HttpMethod: 'GET',
          ResourcePath: '/~1docs~1{proxy+}',
          ThrottlingRateLimit: 50,
          ThrottlingBurstLimit: 100,
        }),
      ]),
    });
  });

  it('publishes the canonical docs URL and scopes both endpoint parameters for branch copies', () => {
    const template = docsTemplate({ deploymentName: 'feat-docs' });
    const parameters = Object.values(template.findResources('AWS::SSM::Parameter'));
    expect(parameters.map((r) => r.Properties.Name).sort()).toEqual([
      '/ask-hiba/docs-url-feat-docs',
      '/ask-hiba/query-api-url-feat-docs',
    ]);
    const docs = parameters.find((r) => r.Properties.Name.includes('/docs-url'))!;
    expect(docs.Properties).toMatchObject({ Type: 'String', Tier: 'Standard' });
    const value = JSON.stringify(docs.Properties.Value);
    expect(value).toContain(Object.keys(template.findResources('AWS::ApiGateway::RestApi'))[0]);
    expect(value).toContain(Object.keys(template.findResources('AWS::ApiGateway::Stage'))[0]);
    expect(value).toContain('/docs/index.html');
    expect(template.toJSON().Outputs.DocsUrl.Value).toEqual(docs.Properties.Value);
  });
});
