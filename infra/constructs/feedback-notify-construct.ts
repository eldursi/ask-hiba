// FeedbackNotifyConstruct: a thumbs-down on FeedbackTable sends 1 email to the ops topic
// `OpsAlerts`. A native EventBridge Pipe reads the table stream, keeps only NewImage.verdict = down and
// publishes 1 message per report. No code, no daily cap. The /feedback route and the query Lambda do not change.
import { Duration, Stack } from 'aws-cdk-lib';
import { Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import { CfnPipe } from 'aws-cdk-lib/aws-pipes';
import { Queue, QueueEncryption } from 'aws-cdk-lib/aws-sqs';
import type { Table } from 'aws-cdk-lib/aws-dynamodb';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Construct } from 'constructs';
import { opsLogGroup } from './log-retention.js';
import { opsAlarm } from './ops-alarm.js';

// The email body: data only. A missing optional field (category, comment) becomes "".
// The Pipes docs page contradicts itself on escaping a `<$.path>` value inside JSON. Measured on dev:
// a comment with quotes, a backslash and a newline arrived as valid, escaped JSON.
export const FEEDBACK_EMAIL_TEMPLATE =
  '{"report": "thumbs-down", "traceId": <$.dynamodb.NewImage.pk.S>, ' +
  '"timestamp": <$.dynamodb.NewImage.timestamp.S>, "category": <$.dynamodb.NewImage.category.S>, ' +
  '"comment": <$.dynamodb.NewImage.comment.S>}';

/** What `FeedbackNotifyConstruct` reads from and sends to. */
export interface FeedbackNotifyConstructProps {
  /** FeedbackTable. It must have a stream with new images. */
  readonly feedbackTable: Table;
  /** The ops topic (`OpsAlerts`) that emails each thumbs-down report. */
  readonly opsTopic: ITopic;
}

/** The thumbs-down email: an EventBridge Pipe from the FeedbackTable stream to the ops topic, its DLQ, its error log group and the DLQ alarm. */
export class FeedbackNotifyConstruct extends Construct {
  constructor(scope: Construct, id: string, props: FeedbackNotifyConstructProps) {
    super(scope, id);

    // A record that fails 3 times or is over 1 hour old goes here (stream position only, no item data).
    const dlq = new Queue(this, 'Dlq', {
      retentionPeriod: Duration.days(14),
      encryption: QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
    });

    const role = new Role(this, 'PipeRole', {
      assumedBy: new ServicePrincipal('pipes.amazonaws.com', {
        conditions: { StringEquals: { 'aws:SourceAccount': Stack.of(this).account } },
      }),
    });
    props.feedbackTable.grantStreamRead(role);
    props.opsTopic.grantPublish(role);
    dlq.grantSendMessages(role);

    // Errors only, without execution data: the log names the failure, not the comment text.
    const logs = opsLogGroup(this, 'Logs');
    logs.grantWrite(role);

    const pipe = new CfnPipe(this, 'Pipe', {
      source: props.feedbackTable.tableStreamArn!,
      target: props.opsTopic.topicArn,
      roleArn: role.roleArn,
      sourceParameters: {
        dynamoDbStreamParameters: {
          startingPosition: 'LATEST',
          batchSize: 1,
          maximumRetryAttempts: 2, // 3 tries in total
          maximumRecordAgeInSeconds: 3600, // the defaults are infinite
          deadLetterConfig: { arn: dlq.queueArn },
        },
        // 1 filter: a repeated down on the same answer sends again.
        filterCriteria: {
          filters: [{ pattern: JSON.stringify({ dynamodb: { NewImage: { verdict: { S: ['down'] } } } }) }],
        },
      },
      targetParameters: { inputTemplate: FEEDBACK_EMAIL_TEMPLATE },
      logConfiguration: { level: 'ERROR', cloudwatchLogsLogDestination: { logGroupArn: logs.logGroupArn } },
    });
    // Without this the Pipe can start before its role may read the stream.
    pipe.node.addDependency(role);

    opsAlarm(this, 'DlqAlarm', {
      topic: props.opsTopic,
      metric: dlq.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5), statistic: 'Maximum' }),
      threshold: 1,
      alarmDescription:
        'A thumbs-down email failed 3 times or was over 1 hour old. The report stays in FeedbackTable; the email is lost.',
    });
  }
}
