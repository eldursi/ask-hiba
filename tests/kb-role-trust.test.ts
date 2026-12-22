// The Knowledge Base service role trusts bedrock.amazonaws.com only for OUR account (aws:SourceAccount)
// and only for knowledge bases in this Region and account (aws:SourceArn), the confused-deputy guard AWS
// recommends: https://docs.aws.amazon.com/bedrock/latest/userguide/kb-permissions.html
import { describe, it, expect } from 'vitest';
import { synthIngestion } from './support/synth.js';

describe('Knowledge Base service role trust policy', () => {
  it('requires aws:SourceAccount and an aws:SourceArn ArnLike on knowledge-base/*', () => {
    const template = synthIngestion();
    const kbRoles = Object.values(template.findResources('AWS::IAM::Role')).filter((r: any) =>
      JSON.stringify(r.Properties.AssumeRolePolicyDocument).includes('bedrock.amazonaws.com'),
    );
    expect(kbRoles).toHaveLength(1);
    const statement = (kbRoles[0] as any).Properties.AssumeRolePolicyDocument.Statement[0];
    expect(statement.Condition.StringEquals['aws:SourceAccount']).toBeDefined();
    const arn = JSON.stringify(statement.Condition.ArnLike['aws:SourceArn']);
    expect(arn).toContain(':bedrock:eu-west-1:');
    expect(arn).toContain(':knowledge-base/*');
    expect(arn).toContain('AWS::Partition');
    expect(arn).toContain('AWS::AccountId');
  });
});
