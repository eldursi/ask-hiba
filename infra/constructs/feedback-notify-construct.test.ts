// The feedback email as synthesized: the FeedbackTable stream feeds 1 EventBridge Pipe that
// publishes 1 email per thumbs-down to the ops topic. No Lambda, no daily cap, nothing new on the query Lambda.
import { describe, expect, it } from 'vitest';
import { policyStatements, queryLambda, synthStacks } from '../../tests/support/synth.js';

const { ingestionTemplate, retrievalTemplate: t } = synthStacks(
  { gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG', opsAlertEmail: 'ops@example.test' });

// The Pipe reuses the ingestion stack's ops-topic export, read from that stack's outputs.
const opsTopicId = Object.keys(ingestionTemplate.findResources('AWS::SNS::Topic')).find((id) => id.startsWith('OpsAlerts'))!;
const opsTopicExport = Object.values(ingestionTemplate.toJSON().Outputs as Record<string, { Value: unknown; Export?: { Name: string } }>)
  .find((o) => JSON.stringify(o.Value) === JSON.stringify({ Ref: opsTopicId }))!.Export!.Name;
const OPS_TOPIC = { 'Fn::ImportValue': opsTopicExport };
const resources = (type: string) => t.findResources(type);
const logicalId = (type: string, prefix: string): string => {
  const ids = Object.keys(resources(type)).filter((id) => id.startsWith(prefix));
  expect(ids, `${type} ${prefix}*`).toHaveLength(1);
  return ids[0]!;
};
const pipeEntries = () => Object.entries(resources('AWS::Pipes::Pipe'));
const pipe = () => pipeEntries()[0]![1] as any;
const dlqId = () => logicalId('AWS::SQS::Queue', 'FeedbackNotifyDlq');
const roleId = () => pipe().Properties.RoleArn['Fn::GetAtt'][0] as string;
const roleStatements = (): any[] => Object.values(resources('AWS::IAM::Policy'))
  .filter((p: any) => p.Properties.Roles.some((r: any) => r.Ref === roleId()))
  .flatMap((p: any) => p.Properties.PolicyDocument.Statement);
const actionsOf = (s: any): string[] => [s.Action].flat();

describe('feedback email Pipe', () => {
  it('FeedbackTable keeps its logical id and its NEW_AND_OLD_IMAGES stream (no replacement)', () => {
    const table = resources('AWS::DynamoDB::Table').FeedbackTableF528636C;
    expect(table, 'FeedbackTableF528636C').toBeDefined();
    expect(table!.Properties.StreamSpecification).toEqual({ StreamViewType: 'NEW_AND_OLD_IMAGES' });
  });

  it('exactly 1 Pipe reads the table stream and publishes to the ops topic', () => {
    expect(pipeEntries()).toHaveLength(1);
    expect(pipe().Properties.Source).toEqual({ 'Fn::GetAtt': ['FeedbackTableF528636C', 'StreamArn'] });
    expect(pipe().Properties.Target).toEqual(OPS_TOPIC);
  });

  it('stream settings: LATEST, batch 1, 2 retries, record age 1 h, the DLQ', () => {
    expect(pipe().Properties.SourceParameters.DynamoDBStreamParameters).toEqual({
      StartingPosition: 'LATEST',
      BatchSize: 1,
      MaximumRetryAttempts: 2,
      MaximumRecordAgeInSeconds: 3600,
      DeadLetterConfig: { Arn: { 'Fn::GetAtt': [dlqId(), 'Arn'] } },
    });
  });

  it('exactly 1 filter: NewImage.verdict = down', () => {
    expect(pipe().Properties.SourceParameters.FilterCriteria).toEqual({
      Filters: [{ Pattern: '{"dynamodb":{"NewImage":{"verdict":{"S":["down"]}}}}' }],
    });
  });

  it('the template holds the report marker and 4 fields, and no other item data', () => {
    const template: string = pipe().Properties.TargetParameters.InputTemplate;
    expect(template).toContain('"report": "thumbs-down"');
    for (const path of ['pk', 'timestamp', 'category', 'comment']) expect(template).toContain(`<$.dynamodb.NewImage.${path}.S>`);
    for (const absent of ['sourceIp', 'question', 'queryText', 'verdict', 'ttl', '<$.dynamodb.NewImage>']) expect(template).not.toContain(absent);
  });

  it('the role trusts pipes.amazonaws.com from this account and only reads the stream, publishes and sends to the DLQ', () => {
    const role = resources('AWS::IAM::Role')[roleId()]!;
    expect(role.Properties.AssumeRolePolicyDocument.Statement).toEqual([expect.objectContaining({
      Principal: { Service: 'pipes.amazonaws.com' },
      Condition: { StringEquals: { 'aws:SourceAccount': { Ref: 'AWS::AccountId' } } },
    })]);
    const actions = roleStatements().flatMap(actionsOf);
    expect(actions.filter((a) => /^dynamodb:/.test(a)).sort())
      .toEqual(['dynamodb:DescribeStream', 'dynamodb:GetRecords', 'dynamodb:GetShardIterator', 'dynamodb:ListStreams']);
    const publish = roleStatements().filter((s) => actionsOf(s).includes('sns:Publish'));
    expect(publish.map((s) => s.Resource)).toEqual([OPS_TOPIC]);
    const send = roleStatements().filter((s) => actionsOf(s).some((a) => a.startsWith('sqs:')));
    expect(send.map((s) => s.Resource)).toEqual([{ 'Fn::GetAtt': [dlqId(), 'Arn'] }]);
    expect(actions.some((a) => a.startsWith('kms:'))).toBe(false);
  });

  it('the Pipe waits for its role policy', () => {
    const policies = Object.keys(resources('AWS::IAM::Policy')).filter((id) =>
      (resources('AWS::IAM::Policy')[id]!.Properties.Roles as any[]).some((r) => r.Ref === roleId()));
    expect(policies).toHaveLength(1);
    expect([pipeEntries()[0]![1].DependsOn].flat()).toContain(policies[0]);
  });

  it('the DLQ keeps 14 days, is encrypted and allows SSL only', () => {
    const queue = resources('AWS::SQS::Queue')[dlqId()]!;
    expect(queue.Properties).toMatchObject({ MessageRetentionPeriod: 1209600, SqsManagedSseEnabled: true });
    const policy = Object.values(resources('AWS::SQS::QueuePolicy'))
      .find((p: any) => p.Properties.Queues.some((q: any) => q.Ref === dlqId())) as any;
    expect(policy.Properties.PolicyDocument.Statement).toContainEqual(expect.objectContaining({
      Effect: 'Deny', Condition: { Bool: { 'aws:SecureTransport': 'false' } },
    }));
  });

  it('FeedbackNotifyDlqAlarm fires on 1 visible DLQ message and notifies the ops topic', () => {
    const alarm = resources('AWS::CloudWatch::Alarm')[logicalId('AWS::CloudWatch::Alarm', 'FeedbackNotifyDlqAlarm')]!;
    expect(alarm.Properties).toMatchObject({
      Namespace: 'AWS/SQS', MetricName: 'ApproximateNumberOfMessagesVisible', Statistic: 'Maximum', Period: 300, Threshold: 1,
      Dimensions: [{ Name: 'QueueName', Value: { 'Fn::GetAtt': [dlqId(), 'QueueName'] } }],
    });
    expect(alarm.Properties.AlarmActions).toEqual([OPS_TOPIC]);
  });

  it('the Pipe logs errors only, without execution data', () => {
    const log = pipe().Properties.LogConfiguration;
    expect(log.Level).toBe('ERROR');
    expect(log.IncludeExecutionData).toBeUndefined();
    expect(log.CloudwatchLogsLogDestination.LogGroupArn).toEqual({ 'Fn::GetAtt': [logicalId('AWS::Logs::LogGroup', 'FeedbackNotifyLogs'), 'Arn'] });
  });

  it('the old notifier is gone: no Lambda, no event source mapping, no notify-cap# grant', () => {
    expect(Object.keys(resources('AWS::Lambda::Function')).filter((id) => id.startsWith('FeedbackNotify'))).toEqual([]);
    expect(Object.keys(resources('AWS::Lambda::EventSourceMapping')).filter((id) => id.startsWith('FeedbackNotify'))).toEqual([]);
    expect(JSON.stringify(policyStatements(t))).not.toContain('notify-cap#');
  });

  it('the query Lambda has no sns:Publish', () => {
    const queryRole = (queryLambda(t).Properties as any).Role['Fn::GetAtt'][0];
    const statements = Object.values(resources('AWS::IAM::Policy'))
      .filter((p: any) => p.Properties.Roles.some((r: any) => r.Ref === queryRole))
      .flatMap((p: any) => p.Properties.PolicyDocument.Statement);
    expect(statements.some((s: any) => actionsOf(s).includes('sns:Publish'))).toBe(false);
  });
});
