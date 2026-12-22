// Shared storage keeps separate responsibilities and action-specific permissions.
import { describe, expect, it } from 'vitest';
import { policyStatements, queryLambdaEnv, synthStacks } from './support/synth.js';

describe('the three-table architecture', () => {
  const { ingestionTemplate, retrievalTemplate } = synthStacks({
    gitlabProjects: 'team/repo',
    confluenceSpaces: 'ENG',
  });

  it('has 1 system-state table in ingestion and 2 tables in retrieval', () => {
    const state = ingestionTemplate.findResources('AWS::DynamoDB::Table');
    expect(Object.keys(state)).toHaveLength(1);
    expect(Object.values(state)[0]!.Properties).toMatchObject({
      KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }],
      BillingMode: 'PAY_PER_REQUEST',
      TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true },
    });
    retrievalTemplate.resourceCountIs('AWS::DynamoDB::Table', 2);
    const env = queryLambdaEnv(retrievalTemplate);
    expect(env.SYSTEM_STATE_TABLE_NAME).toBeDefined();
  });

  it('restricts every system-state action by key and grants feedback only PutItem', () => {
    const statements = [...policyStatements(ingestionTemplate), ...policyStatements(retrievalTemplate)];
    const state = statements.filter((s) => JSON.stringify(s.Resource).includes('FreshnessTable'));
    expect(state.length).toBeGreaterThan(5);
    for (const statement of state) {
      expect(statement.Condition, JSON.stringify(statement)).toBeDefined();
      expect(JSON.stringify(statement.Condition)).toContain('dynamodb:LeadingKeys');
      expect((statement.Condition as Record<string, unknown>).Null).toEqual({ 'dynamodb:LeadingKeys': 'false' });
    }
    const feedback = statements.filter(
      (s) =>
        JSON.stringify(s.Resource).includes('FeedbackTable') &&
        (Array.isArray(s.Action) ? s.Action : [s.Action]).some((a: string) =>
          /dynamodb:(PutItem|UpdateItem|DeleteItem|BatchWriteItem)/.test(a),
        ),
    );
    expect(feedback).toHaveLength(1);
    expect([feedback[0].Action].flat()).toEqual(['dynamodb:PutItem']);
    const all = JSON.stringify(statements);
    expect(all).not.toContain('dynamodb:Query');
    expect(all).not.toContain('dynamodb:Scan');
  });
});
