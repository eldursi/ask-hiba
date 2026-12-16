// CostControlConstruct: the money backstop (cost layer 3). The MONTHLY AWS Budget at 100%
// ACTUAL publishes to an SNS topic; a Budget watcher Lambda engages the Spend stop (a DynamoDB item
// in the system state table). The daily budget, the monthly 50/80% ACTUAL and 100% FORECASTED notifications
// and a Cost Anomaly Detection subscription only alert the ops topic. The real-time question
// cap and the Spend stop check live in the DynamoCostGuard implementation: Budgets data updates up to 3
// times a day, so this construct is a backstop, not a real-time limit.
// One org-wide budget and one Spend stop: no per-team logic.
import { Duration, Stack } from 'aws-cdk-lib';
import { Runtime } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { CfnBudget } from 'aws-cdk-lib/aws-budgets';
import { CfnAnomalyMonitor, CfnAnomalySubscription } from 'aws-cdk-lib/aws-ce';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { LambdaSubscription } from 'aws-cdk-lib/aws-sns-subscriptions';
import { PolicyStatement, Effect, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Construct } from 'constructs';
import {
  BUDGET_WATCHER_UNRECOGNISED_LOG_EVENT,
  COST_TAG_FILTER,
  COST_TAG_KEY,
  COST_TAG_VALUE,
  DEFAULT_DAILY_BUDGET_USD,
  DEFAULT_MONTHLY_BUDGET_USD,
  SPEND_STOP_SET_LOG_EVENT,
} from '../config.js';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { SPEND_STOP_KEY } from '../../contracts/runtime-constants.js';
import { opsLogGroup } from './log-retention.js';
import { logEventAlarm, opsAlarm } from './ops-alarm.js';
import { leadingKeysCondition } from './leading-keys.js';

const ENTRY = join(dirname(fileURLToPath(import.meta.url)), '..', 'lambdas', 'budget-watcher', 'index.ts');

export interface CostControlConstructProps {
  readonly systemStateTable: ITable;
  // Daily cost alert (USD, context `dailyBudgetUsd`). Alert only: it never trips the Spend stop.
  readonly dailyBudgetUsd?: number;
  // Monthly cost ceiling (USD, context `monthlyBudgetUsd`). 100% ACTUAL trips the Spend stop.
  readonly monthlyBudgetUsd?: number;
  // Context `organizationManagementAccount`. AWS allows a cost-allocation-tag anomaly monitor only
  // in the management account; a member account gets the AWS-services monitor instead (default).
  readonly organizationManagementAccount?: boolean;
  // Context `anomalyMonitorArn`: an account holds at most 1 AWS-services anomaly monitor, so a deploy
  // into an account that already has one subscribes OpsAlerts to that monitor instead of creating a second.
  readonly anomalyMonitorArn?: string;
  // The ops-alerts topic, separate from the internal Budgets topic.
  readonly opsTopic: ITopic;
}

export class CostControlConstruct extends Construct {
  constructor(scope: Construct, id: string, props: CostControlConstructProps) {
    super(scope, id);
    const account = Stack.of(this).account;

    // The topic is created FIRST so its ARN can be handed to the Budget watcher: the Budget watcher refuses to
    // engage on a delivery that did not come from this exact topic (see below).
    //
    // Deliberately NOT encrypted. AWS documents that a Budgets notification target topic with
    // server-side encryption enabled will silently fail to receive notifications unless the KMS key
    // policy additionally grants budgets.amazonaws.com kms:GenerateDataKey*/kms:Decrypt - so
    // "encrypt every topic" applied here would take the money backstop offline with no error
    // surfaced anywhere. AWS also documents that Budgets cannot publish to an SNS topic in a
    // DIFFERENT account, which is why the confused-deputy conditions below can safely pin
    // aws:SourceAccount to this account with no legitimate cross-account case to accommodate.
    const topic = new Topic(this, 'BudgetAlarmTopic');

    // The log group keeps its old logical id: a new id would replace the group and drop its logs.
    const watcherLogs = opsLogGroup(this, 'CircuitBreakerLogs');
    const watcher = new NodejsFunction(this, 'BudgetWatcher', {
      runtime: Runtime.NODEJS_24_X,
      entry: ENTRY,
      handler: 'handler',
      timeout: Duration.seconds(30),
      bundling: { externalModules: [] }, // bundle the pinned DynamoDB SDK
      logGroup: watcherLogs,
      environment: {
        SYSTEM_STATE_TABLE_NAME: props.systemStateTable.tableName,
        // The Budget watcher VALIDATES before engaging: the delivery must arrive from this topic and carry
        // an AWS Budgets notification naming this account. Conditioning the topic policy narrows
        // who can deliver; this is the check that decides whether to trip, and it is the half that
        // survives a future loosening of the policy.
        BUDGET_TOPIC_ARN: topic.topicArn,
        EXPECTED_ACCOUNT_ID: account,
      },
    });
    watcher.addToRolePolicy(new PolicyStatement({
      actions: ['dynamodb:PutItem'], resources: [props.systemStateTable.tableArn],
      conditions: leadingKeysCondition([SPEND_STOP_KEY]),
    }));
    topic.addSubscription(new LambdaSubscription(watcher));

    // AWS Budgets must be allowed to publish to the topic (the service, not an account principal).
    //
    // CONFUSED-DEPUTY PREVENTION. Unconditioned, this statement lets budgets.amazonaws.com publish
    // here on behalf of ANY AWS account: anyone who learns the topic ARN creates a $0.01 budget in
    // their own account, points it at this ARN, and trips our Spend stop - a remote, unauthenticated
    // full outage of /query requiring a manual reset. aws:SourceAccount + aws:SourceArn confine the
    // grant to budgets owned by THIS account.
    // https://docs.aws.amazon.com/cost-management/latest/userguide/cross-service-confused-deputy-prevention.html
    //
    // Two details that are easy to get wrong, both of which refuse the request and SILENTLY:
    //   * The region segment is EMPTY (`arn:aws:budgets::<account>:budget/*`). Budgets is a global
    //     service; inserting eu-west-1 there matches nothing.
    //   * The match is ArnLike over a WILDCARD, never StringEquals on a full budget ARN. AWS does
    //     not document the exact ARN Budgets stamps on a notification, so a pinned value that turns
    //     out to be wrong drops every notification - the Spend stop goes offline with no error,
    //     no alarm and no log anywhere. The wildcard is as tight as it can be made safely.
    topic.addToResourcePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        principals: [new ServicePrincipal('budgets.amazonaws.com')],
        actions: ['SNS:Publish'],
        resources: [topic.topicArn],
        conditions: {
          StringEquals: { 'aws:SourceAccount': account },
          ArnLike: { 'aws:SourceArn': `arn:aws:budgets::${account}:budget/*` },
        },
      }),
    );

    // An engaged Spend stop takes every answer offline until someone resets it by hand, so the
    // engage is an alarm, not only a log line. The Budget watcher logs SPEND_STOP_SET_LOG_EVENT; both
    // sides import the constant, so a rename cannot unhook the alarm. A metric filter (not an SNS
    // publish from the Lambda) keeps the Budget watcher's dependencies and IAM small.
    const watcherEvent = {
      topic: props.opsTopic,
      logGroup: watcherLogs,
      metricNamespace: 'RagCostControl',
      period: Duration.minutes(1),
      defaultValue: 0,
    };
    logEventAlarm(this, 'SpendStopSet', {
      ...watcherEvent,
      event: SPEND_STOP_SET_LOG_EVENT,
      metricName: 'SpendStopSet',
      alarmDescription:
        'Spend stop SET - every /query call is now refused until it is manually reset',
    });
    // A delivery the Budget watcher cannot parse returns success: the errors alarm below stays OK and the
    // Spend stop never trips. The Budget watcher logs BUDGET_WATCHER_UNRECOGNISED_LOG_EVENT instead.
    logEventAlarm(this, 'BudgetWatcherUnrecognised', {
      ...watcherEvent,
      event: BUDGET_WATCHER_UNRECOGNISED_LOG_EVENT,
      metricName: 'BudgetWatcherUnrecognisedMessage',
      alarmDescription:
        'Budget watcher got a message it could not identify as a Budgets notification - the Spend stop did NOT engage',
    });
    // If the Budget watcher itself errors, the Spend stop may not trip on a budget breach.
    opsAlarm(this, 'BudgetWatcherErrorsAlarm', {
      topic: props.opsTopic,
      metric: watcher.metricErrors({ period: Duration.minutes(5) }),
      threshold: 1,
      alarmDescription: 'Budget watcher Lambda erroring - the Spend stop may not trip on a budget breach',
    });

    // Both budgets are scoped to this project's cost-allocation tag. Without the filter a budget is
    // account-wide, and another project in the same account could trip this Spend stop. See
    // COST_TAG_FILTER in infra/config.ts for the Billing activation step this depends on.
    const costFilters = { TagKeyValue: [COST_TAG_FILTER] };
    const notify = (notificationType: 'ACTUAL' | 'FORECASTED', threshold: number, address: string) => ({
      notification: { notificationType, comparisonOperator: 'GREATER_THAN', threshold, thresholdType: 'PERCENTAGE' },
      // A notification takes 1 SNS subscriber (CloudFormation NotificationWithSubscribers).
      subscribers: [{ subscriptionType: 'SNS', address }],
    });

    // Monthly ACTUAL 100% → the Budget watcher topic → Spend stop. The ops topic hears about the trip from
    // SpendStopSetAlarm above. The early warnings go straight to the ops topic. FORECASTED stays
    // silent until AWS has about 5 weeks of usage data for a new account.
    const ops = props.opsTopic.topicArn;
    new CfnBudget(this, 'MonthlyBudget', {
      budget: {
        budgetType: 'COST',
        timeUnit: 'MONTHLY',
        budgetLimit: { amount: props.monthlyBudgetUsd ?? DEFAULT_MONTHLY_BUDGET_USD, unit: 'USD' },
        costFilters,
      },
      notificationsWithSubscribers: [
        notify('ACTUAL', 100, topic.topicArn),
        notify('ACTUAL', 50, ops), notify('ACTUAL', 80, ops), notify('FORECASTED', 100, ops),
      ],
    });

    // Alert-only daily budget: it never reaches the Budget watcher topic.
    new CfnBudget(this, 'DailyBudget', {
      budget: {
        budgetType: 'COST',
        timeUnit: 'DAILY',
        budgetLimit: { amount: props.dailyBudgetUsd ?? DEFAULT_DAILY_BUDGET_USD, unit: 'USD' },
        costFilters,
      },
      notificationsWithSubscribers: [notify('ACTUAL', 100, ops)],
    });

    const opsTopic = props.opsTopic;
    const opsAccount = Stack.of(opsTopic).account;

    // Budgets and Cost Anomaly Detection must be allowed to publish to the ops topic, for THIS
    // account only (confused-deputy prevention, as on the Budget watcher topic above). The policy lands in
    // the stack that owns the topic. The ops topic must stay unencrypted for the same reason.
    // https://docs.aws.amazon.com/cost-management/latest/userguide/ad-SNS.html
    opsTopic.addToResourcePolicy(new PolicyStatement({
      effect: Effect.ALLOW,
      principals: [new ServicePrincipal('budgets.amazonaws.com')],
      actions: ['SNS:Publish'],
      resources: [opsTopic.topicArn],
      conditions: {
        StringEquals: { 'aws:SourceAccount': opsAccount },
        ArnLike: { 'aws:SourceArn': `arn:aws:budgets::${opsAccount}:budget/*` },
      },
    }));
    opsTopic.addToResourcePolicy(new PolicyStatement({
      effect: Effect.ALLOW,
      principals: [new ServicePrincipal('costalerts.amazonaws.com')],
      actions: ['SNS:Publish'],
      resources: [opsTopic.topicArn],
      conditions: { StringEquals: { 'aws:SourceAccount': opsAccount } },
    }));

    // Cost Anomaly Detection. "Cost monitors for ... cost allocation tags ... can only be created in
    // the management account" (AWS), so a member account watches AWS services. An account holds at
    // most 1 AWS-services monitor: a deploy fails if the account already has one.
    const monitorArn = props.anomalyMonitorArn ?? (props.organizationManagementAccount
      ? new CfnAnomalyMonitor(this, 'AnomalyMonitor', {
          monitorName: `${COST_TAG_KEY}-${COST_TAG_VALUE}`,
          monitorType: 'CUSTOM',
          monitorSpecification: JSON.stringify({ Tags: { Key: COST_TAG_KEY, Values: [COST_TAG_VALUE] } }),
        })
      : new CfnAnomalyMonitor(this, 'AnomalyMonitor', {
          monitorName: `${COST_TAG_VALUE}-aws-services`,
          monitorType: 'DIMENSIONAL',
          monitorDimension: 'SERVICE',
        })).attrMonitorArn;
    new CfnAnomalySubscription(this, 'AnomalySubscription', {
      subscriptionName: `${COST_TAG_VALUE}-anomalies`,
      monitorArnList: [monitorArn],
      frequency: 'IMMEDIATE', // the only frequency that delivers to SNS
      // `Threshold` is deprecated; GREATER_THAN_OR_EQUAL is the only match option AWS accepts.
      thresholdExpression: JSON.stringify({
        Dimensions: { Key: 'ANOMALY_TOTAL_IMPACT_ABSOLUTE', MatchOptions: ['GREATER_THAN_OR_EQUAL'], Values: ['10'] },
      }),
      subscribers: [{ type: 'SNS', address: ops }],
    });
  }
}
