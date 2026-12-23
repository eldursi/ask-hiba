// Shared alarm helpers. Every alarm notifies the ops-alerts SNS topic, which is separate from the
// Budgets topic so their subscriptions can differ. AWS delivers nothing to an email subscription
// until the recipient confirms it, so a green deploy does not prove an alarm reaches anyone; the
// alert delivery check in docs/release-checks.md ("Before access opens") proves it.
import { Duration } from 'aws-cdk-lib';
import { Alarm, ComparisonOperator, TreatMissingData, type IMetric } from 'aws-cdk-lib/aws-cloudwatch';
import { SnsAction } from 'aws-cdk-lib/aws-cloudwatch-actions';
import { FilterPattern, MetricFilter, type ILogGroup } from 'aws-cdk-lib/aws-logs';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import type { StateMachine } from 'aws-cdk-lib/aws-stepfunctions';
import type { Construct } from 'constructs';

// The metric namespace of the ingestion log-event and Knowledge Base alarms.
export const INGESTION_METRIC_NAMESPACE = 'AskHiba/Ingestion';

export interface OpsAlarmProps {
  readonly topic: ITopic;
  readonly metric: IMetric;
  readonly threshold: number;
  readonly evaluationPeriods?: number; // default 1
  readonly comparisonOperator?: ComparisonOperator; // default GREATER_THAN_OR_EQUAL_TO_THRESHOLD
  readonly alarmDescription: string;
  // Default NOT_BREACHING: a quiet error metric must not pin the alarm in ALARM. An alarm whose
  // subject is silence (a heartbeat, anything published only on success) must pass BREACHING, or it
  // sits in OK through the silence it should catch (example: SourceFreshnessAlarm, index-machine.ts).
  readonly treatMissingData?: TreatMissingData;
}

// Notifies on both breach AND recovery (addAlarmAction + addOkAction) so a resolved incident is
// visible in the same channel, not just the raising of it.
export const opsAlarm = (scope: Construct, id: string, props: OpsAlarmProps): Alarm => {
  const alarm = new Alarm(scope, id, {
    metric: props.metric,
    threshold: props.threshold,
    evaluationPeriods: props.evaluationPeriods ?? 1,
    comparisonOperator: props.comparisonOperator ?? ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    alarmDescription: props.alarmDescription,
    treatMissingData: props.treatMissingData ?? TreatMissingData.NOT_BREACHING,
  });
  const action = new SnsAction(props.topic);
  alarm.addAlarmAction(action);
  alarm.addOkAction(action);
  return alarm;
};

// The 2 execution alarms of 1 sync machine: `TimedOutExecutionsAlarm` and `AbortedExecutionsAlarm`. A
// machine timeout or a manual stop is not catchable in-machine, so without them a stuck run would page nobody.
export const executionAlarms = (scope: Construct, machine: StateMachine, topic: ITopic, name: string): void => {
  const period = { period: Duration.hours(6) };
  // No failed-execution alarm: every failure path of the sync machines sends its own email,
  // which names the source and the error, so an alarm would be a 2nd email for the same failure. A
  // timeout or an abort ends the run without that email, so both keep an alarm.
  const alarms = [
    {
      id: 'TimedOutExecutionsAlarm',
      metric: machine.metricTimedOut(period),
      what: 'an execution that hit its timeout (not catchable in-machine)',
    },
    {
      id: 'AbortedExecutionsAlarm',
      metric: machine.metricAborted(period),
      what: 'an aborted execution (a manual stop leaves its source locks until they expire)',
    },
  ];
  for (const a of alarms) {
    opsAlarm(scope, a.id, {
      topic,
      metric: a.metric,
      threshold: 1,
      alarmDescription: `${name} state machine had ${a.what}`,
    });
  }
};

export interface LogEventAlarmProps {
  readonly topic: ITopic;
  readonly logGroup: ILogGroup;
  // The literal term the code logs. A term match, not a JSON selector: Lambda's default text log
  // format prefixes each line with a timestamp and request id, so the line is not JSON.
  readonly event: string;
  readonly metricNamespace: string;
  readonly metricName: string;
  readonly period: Duration;
  readonly alarmDescription: string;
  // Set 0 to publish zeros, so the alarm has data instead of sitting in INSUFFICIENT_DATA.
  readonly defaultValue?: number;
}

// A metric filter `<id>Filter` that counts 1 logged event, and an alarm `<id>Alarm` on any
// occurrence. Returns the metric so a dashboard can draw it.
export const logEventAlarm = (scope: Construct, id: string, props: LogEventAlarmProps): IMetric => {
  const filter = new MetricFilter(scope, `${id}Filter`, {
    logGroup: props.logGroup,
    filterPattern: FilterPattern.literal(`"${props.event}"`),
    metricNamespace: props.metricNamespace,
    metricName: props.metricName,
    metricValue: '1',
    ...(props.defaultValue !== undefined ? { defaultValue: props.defaultValue } : {}),
  });
  const metric = filter.metric({ statistic: 'Sum', period: props.period });
  opsAlarm(scope, `${id}Alarm`, { topic: props.topic, metric, threshold: 1, alarmDescription: props.alarmDescription });
  return metric;
};
