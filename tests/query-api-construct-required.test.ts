// The query construct has no defaults that let the request continue unchecked: omitting the freshness table, or giving an unknown
// apiProtection mode, fails at synth. The modes as synthesized: api-protection.test.ts.
// The settings come from 1 parse of the context (contracts/query-settings.ts).
import { describe, it, expect } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { Table, AttributeType } from 'aws-cdk-lib/aws-dynamodb';
import { LogGroup } from 'aws-cdk-lib/aws-logs';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { QueryApiConstruct, type QueryApiConstructProps } from '../infra/constructs/query-api-construct.js';
import { testApp } from './support/test-app.js';
import { parseQueryContext } from '../contracts/query-settings.js';

function build(override: Record<string, unknown>): void {
  const stack = new Stack(testApp(), 'T', { env: { region: 'eu-west-1' } });
  const table = (id: string) => new Table(stack, id, { partitionKey: { name: 'pk', type: AttributeType.STRING } });
  const base = {
    systemStateTable: table('Fresh'),
    feedbackTable: table('Feedback'),
    conversationTable: table('Conversation'),
    // The default path is Converse + hybrid, which needs the index and the KB's embedding model.
    vectorIndexArn: 'arn:aws:s3vectors:eu-west-1:111122223333:bucket/b/index/i',
    embeddingModelArn: 'arn:aws:bedrock:eu-west-1::foundation-model/amazon.titan-embed-text-v2:0',
    auditLogGroup: new LogGroup(stack, 'Audit'),
    opsTopic: new Topic(stack, 'Ops'),
    settings: parseQueryContext((key) => ({ dailyCap: '10' } as Record<string, unknown>)[key]),
  };
  new QueryApiConstruct(stack, 'QueryApi', { ...base, ...override } as unknown as QueryApiConstructProps);
}

describe('QueryApiConstruct required props', () => {
  it('constructs with an explicit freshness table', () => {
    expect(() => build({})).not.toThrow();
  });
  it('fails without a freshness table', () => {
    expect(() => build({ systemStateTable: undefined })).toThrow(/systemStateTable/);
  });
});
