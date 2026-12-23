// Alarm email delivery (measured on dev). IngestionStack owns the OpsAlerts policy for CloudWatch,
// Budgets and Cost Anomaly Detection, replacing the SNS default policy, so CloudWatch alarms may publish
// only when that policy names them. Dev showed every alarm action failing with "CloudWatch Alarms is not
// authorized to perform: SNS:Publish". AWS: https://repost.aws/knowledge-center/cloudwatch-configure-alarm-sns
import { describe, expect, it } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildApp } from '../infra/app.js';
import { NO_BUNDLING, TEST_EMBEDDING_MODEL_ARN, testOutdir } from './support/test-app.js';
import { synthIngestion, synthStacks } from './support/synth.js';

const { ingestionTemplate, retrievalTemplate } = synthStacks({
  gitlabProjects: 'team/repo-a',
  confluenceSpaces: 'ENG',
});
type Statement = {
  Principal?: { Service?: unknown };
  Action?: unknown;
  Condition?: Record<string, Record<string, unknown>>;
};
const statements = Object.values(ingestionTemplate.findResources('AWS::SNS::TopicPolicy')).flatMap(
  (p) => (p.Properties.PolicyDocument as { Statement: Statement[] }).Statement,
);

describe('OpsAlerts topic policy', () => {
  it('has the same policy when ingestion is synthesized alone and through buildApp', () => {
    const context = {
      ...NO_BUNDLING,
      embeddingModelArn: TEST_EMBEDDING_MODEL_ARN,
      gitlabProjects: 'team/repo-a',
      confluenceSpaces: 'ENG',
    };
    const app = buildApp(context, testOutdir());
    const full = Template.fromStack(app.node.findChild('AskHibaIngestionStack') as Stack);
    expect(synthIngestion(context).findResources('AWS::SNS::TopicPolicy')).toEqual(
      full.findResources('AWS::SNS::TopicPolicy'),
    );
  });

  it.each(['budgets.amazonaws.com', 'costalerts.amazonaws.com'])(
    'allows %s in the isolated ingestion policy with the account condition',
    (service) => {
      const policies = synthIngestion().findResources('AWS::SNS::TopicPolicy');
      const isolated = Object.values(policies).flatMap((p) => p.Properties.PolicyDocument.Statement as Statement[]);
      const matches = isolated.filter((s) => s.Principal?.Service === service);
      expect(matches).toHaveLength(1);
      expect(matches[0]!.Action).toBe('SNS:Publish');
      expect(matches[0]!.Condition!.StringEquals!['aws:SourceAccount']).toEqual({ Ref: 'AWS::AccountId' });
      if (service === 'budgets.amazonaws.com')
        expect(JSON.stringify(matches[0]!.Condition!.ArnLike!['aws:SourceArn'])).toContain(':budget/*');
    },
  );

  it('lets CloudWatch alarms of this account and Region publish, and nothing else from CloudWatch', () => {
    const cloudwatch = statements.filter((s) => JSON.stringify(s.Principal?.Service) === '"cloudwatch.amazonaws.com"');
    expect(cloudwatch).toHaveLength(1);
    const [s] = cloudwatch;
    expect(s!.Action).toBe('sns:Publish');
    expect(s!.Condition!.StringEquals!['aws:SourceAccount']).toEqual({ Ref: 'AWS::AccountId' });
    expect(JSON.stringify(s!.Condition!.ArnLike!['aws:SourceArn'])).toContain(':alarm:*');
  });
});

it('gives the Budget watcher 256 MB', () => {
  const watchers = Object.values(retrievalTemplate.findResources('AWS::Lambda::Function')).filter(
    (r) => r.Properties.Environment?.Variables?.BUDGET_TOPIC_ARN,
  );
  expect(watchers).toHaveLength(1);
  expect(watchers[0]!.Properties.MemorySize).toBe(256);
});
