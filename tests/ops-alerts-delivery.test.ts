// Alarm email delivery (measured on dev). The OpsAlerts topic has its own policy (the budgets and
// costalerts statements of the cost controls replace the SNS default policy), so CloudWatch alarms may publish
// only when that policy names them. Dev showed every alarm action failing with "CloudWatch Alarms is not
// authorized to perform: SNS:Publish". AWS: https://repost.aws/knowledge-center/cloudwatch-configure-alarm-sns
import { describe, expect, it } from 'vitest';
import { synthStacks } from './support/synth.js';

const { ingestionTemplate } = synthStacks({ gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' });
type Statement = { Principal?: { Service?: unknown }; Action?: unknown; Condition?: Record<string, Record<string, unknown>> };
const statements = Object.values(ingestionTemplate.findResources('AWS::SNS::TopicPolicy')).flatMap((p) =>
  (p.Properties.PolicyDocument as { Statement: Statement[] }).Statement);

describe('OpsAlerts topic policy', () => {
  it('lets CloudWatch alarms of this account and Region publish, and nothing else from CloudWatch', () => {
    const cloudwatch = statements.filter((s) => JSON.stringify(s.Principal?.Service) === '"cloudwatch.amazonaws.com"');
    expect(cloudwatch).toHaveLength(1);
    const [s] = cloudwatch;
    expect(s!.Action).toBe('sns:Publish');
    expect(s!.Condition!.StringEquals!['aws:SourceAccount']).toEqual({ Ref: 'AWS::AccountId' });
    expect(JSON.stringify(s!.Condition!.ArnLike!['aws:SourceArn'])).toContain(':alarm:*');
  });
});
