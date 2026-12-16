// Architecture test: the sync alarms are the only ops signal for a stale index, because a stale index
// answers and is flagged instead of refusing. An incomplete import succeeds, so freshness is alarmed
// as SUM < 1 with TreatMissingData BREACHING. Assertions read the synthesized template, because
// `ops-alarm.ts` defaults treatMissingData to NOT_BREACHING.
import { describe, it, expect } from 'vitest';
import { FRESHNESS_ALARM_WINDOW_HOURS, IMPORT_DURATION_ALARM } from '../../infra/constructs/sync-timing.js';
import { EXCLUDED_DOCUMENT_LOG_EVENT, IMPORT_BATCH_LOG_EVENT, LISTING_FAILED_LOG_EVENT } from '../../ingestion/core/scope-run.js';
import { TIME_MARGIN_MS } from '../../ingestion/core/scope-worker.js';
import { definitions, type AslDefinition } from '../support/asl-simulator.js';
import { synthIngestion } from '../support/synth.js';

// Both sources configured: both machines exist and serve both sources.
const t = synthIngestion({ gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' });

interface AlarmProps {
  Namespace?: string;
  MetricName?: string;
  Dimensions?: { Name: string; Value: unknown }[];
  Period?: number;
  EvaluationPeriods?: number;
  Statistic?: string;
  Threshold?: number;
  ComparisonOperator?: string;
  TreatMissingData?: string;
  AlarmDescription?: string;
  AlarmActions?: unknown[];
}

function alarms(): AlarmProps[] {
  return Object.values(t.findResources('AWS::CloudWatch::Alarm')).map((r) => r.Properties as AlarmProps);
}

function machine(prefix: 'ImportSource' | 'IndexSource'): AslDefinition {
  const found = Object.entries(definitions(t)).filter(([id]) => id.startsWith(prefix));
  expect(found.length, `exactly one ${prefix} machine`).toBe(1);
  return found[0]![1];
}

describe('architecture: ingestion sync alarms are the only ops signal for a stale index', () => {
  it('alarms importer Lambda Errors, not a DLQ no synchronous invoke can reach', () => {
    const lambdaErrorAlarms = alarms().filter((a) => a.Namespace === 'AWS/Lambda' && a.MetricName === 'Errors');
    expect(lambdaErrorAlarms.length, 'both importers must alarm on Lambda Errors').toBe(2);
    for (const a of lambdaErrorAlarms) {
      expect(a.Statistic).toBe('Sum');
      expect(a.Threshold).toBe(1);
      expect(a.AlarmActions && a.AlarmActions.length > 0, 'import error alarm has no SNS action').toBe(true);
    }
    // 2 queue-depth alarms are DLQs: the schedule DLQ (assertion 4), which EventBridge Scheduler writes,
    // and the index request DLQ. The 3rd SQS alarm is the request queue's age (consumer stopped).
    const queueDepthAlarms = alarms().filter((a) => a.Namespace === 'AWS/SQS' && a.MetricName === 'ApproximateNumberOfMessagesVisible');
    expect(queueDepthAlarms).toHaveLength(2);
    expect(alarms().filter((a) => a.Namespace === 'AWS/SQS' && a.MetricName === 'ApproximateAgeOfOldestMessage')
      .map((a) => a.Threshold)).toEqual([3600]);
    expect(queueDepthAlarms.map((a) => a.AlarmDescription)).toEqual(
      expect.arrayContaining([expect.stringMatching(/Scheduler/), expect.stringMatching(/sync DLQ/)]),
    );
  });

  // Every failure path emails the source and the error, so no ExecutionsFailed alarm (no 2nd email).
  it('alarms ExecutionsTimedOut and ExecutionsAborted on each machine', () => {
    const stateAlarms = alarms().filter((a) => a.Namespace === 'AWS/States');
    expect(stateAlarms).toHaveLength(4);
    const machines = new Set(stateAlarms.map((a) => JSON.stringify(a.Dimensions)));
    expect(machines.size, 'ImportSource and IndexSource').toBe(2);
    for (const dims of machines) {
      const metrics = stateAlarms.filter((a) => JSON.stringify(a.Dimensions) === dims).map((a) => a.MetricName).sort();
      expect(metrics).toEqual(['ExecutionsAborted', 'ExecutionsTimedOut']);
    }
    for (const a of stateAlarms) expect(a.AlarmActions && a.AlarmActions.length > 0, `${a.MetricName} alarm has no SNS action`).toBe(true);
  });

  // 3a. D-265 (plan section 4): the last complete sync metric is published inside FinaliseResult (FinaliseFn),
  // after the commit only, best effort (the order is tested in ingestion/tests/finalise-index.test.ts).
  // No machine publishes it.
  it('publishes the freshness metric from the finalisation Lambda only, in its own namespace', () => {
    expect(JSON.stringify(machine('ImportSource'))).not.toContain('putMetricData');
    expect(JSON.stringify(machine('IndexSource'))).not.toContain('putMetricData');
    const grants = Object.entries(t.findResources('AWS::IAM::Policy'))
      .filter(([, p]) => JSON.stringify(p.Properties.PolicyDocument).includes('cloudwatch:PutMetricData'));
    expect(grants.map(([id]) => id)).toEqual([expect.stringMatching(/^IndexSourceFinaliseFn/)]);
    expect(JSON.stringify(grants[0]![1])).toContain('"cloudwatch:namespace":"RagIngestion/Sync"');
  });

  // 3b. The alarm that catches every silent cause, including a succeeded-but-incomplete run.
  it('alarms SUM < 1 over the derived freshness window with TreatMissingData BREACHING, per source', () => {
    for (const source of ['gitlab', 'confluence']) {
      const found = alarms().filter((a) => a.MetricName === 'LastCompleteSyncUpdated' &&
        (a.Dimensions ?? []).some((d) => d.Name === 'Source' && d.Value === source));
      expect(found.length, `exactly one freshness alarm for ${source}`).toBe(1);
      const a = found[0]!;
      expect(a.Statistic).toBe('Sum');
      expect(a.Threshold).toBe(1);
      expect(a.ComparisonOperator).toBe('LessThanThreshold');
      expect(a.TreatMissingData, `${source} freshness alarm must treat missing data as BREACHING`).toBe('breaching');
      // Bound to the DERIVATION, not a literal; the bounds on that window are in sync-cadence.
      expect((a.Period ?? 0) * (a.EvaluationPeriods ?? 0)).toBe(FRESHNESS_ALARM_WINDOW_HOURS * 3600);
      expect(a.Period).toBeGreaterThanOrEqual(3600); // CloudWatch caps sub-hour periods at 1 day in total
      expect(a.AlarmActions && a.AlarmActions.length > 0, 'freshness alarm has no SNS action').toBe(true);
      expect(a.AlarmDescription).toMatch(/stale/i);
    }
  });

  // 4. The likeliest first-deploy failure: Scheduler cannot start ImportSource at all.
  it('gives each Scheduler target a DLQ, a retry policy, and an alarm on the DLQ', () => {
    const schedules = Object.values(t.findResources('AWS::Scheduler::Schedule')).map((r) => r.Properties);
    expect(schedules.length).toBeGreaterThan(0);
    const [schedule] = schedules;
    for (const s of schedules) {
      expect(s.Target.RetryPolicy.MaximumRetryAttempts).toBe(2);
      expect(s.Target.DeadLetterConfig.Arn).toEqual({ 'Fn::GetAtt': [expect.stringMatching(/^ImportSourceScheduleDlq/), 'Arn'] });
    }
    // Scheduler sends to the DLQ with the schedule's execution role, so that role needs SendMessage.
    const roleId = schedule!.Target.RoleArn['Fn::GetAtt'][0];
    const rolePolicies = Object.values(t.findResources('AWS::IAM::Policy'))
      .filter((p) => JSON.stringify(p.Properties.Roles).includes(roleId));
    expect(JSON.stringify(rolePolicies)).toContain('sqs:SendMessage');
    const dlqAlarm = alarms().find((a) => a.Namespace === 'AWS/SQS' && a.MetricName === 'ApproximateNumberOfMessagesVisible'
      && JSON.stringify(a.Dimensions).includes('"ImportSourceScheduleDlq'));
    expect(dlqAlarm, 'schedule DLQ must be alarmed').toBeDefined();
    expect(dlqAlarm?.AlarmActions && dlqAlarm.AlarmActions.length > 0).toBe(true);
  });

  // 5. A held-back document (for example, not UTF-8, or a metadata file over budget) succeeds the run, so no failure metric moves.
  it('alarms every held-back document through a metric filter on each importer log group', () => {
    expectLogEventAlarms(EXCLUDED_DOCUMENT_LOG_EVENT);
  });

  // ADR-0025: the filters match the literal terms the Node.js code logs. A renamed constant must not silence them.
  it('the metric filter terms are the literal lines the ingestion code logs', () => {
    expect([EXCLUDED_DOCUMENT_LOG_EVENT, LISTING_FAILED_LOG_EVENT, IMPORT_BATCH_LOG_EVENT])
      .toEqual(['RAG_INGEST_HELD_BACK', 'RAG_INGEST_PROJECT_STALE', 'RAG_INGEST_SCOPE_DONE']);
    const patterns = Object.values(t.findResources('AWS::Logs::MetricFilter')).map((r) => r.Properties.FilterPattern as string);
    expect(patterns).toContain('"RAG_INGEST_HELD_BACK"');
    expect(patterns).toContain('"RAG_INGEST_PROJECT_STALE"');
    // The end-of-call line has no filter and no alarm: it is a log record only.
    expect(patterns).not.toContain('"RAG_INGEST_SCOPE_DONE"');
  });

  // 6. A project or space that cannot be listed is kept and marked stale, and the run still
  // completes, so no failure metric moves.
  it('alarms every stale project or space through a metric filter on each importer log group', () => {
    expectLogEventAlarms(LISTING_FAILED_LOG_EVENT);
  });

  // 7. No in-Lambda time budget, so the Duration Maximum at 840 s, 60 s before the importer timeout, is the
  // only early warning. The budget-stop filters and alarms are gone with the budget.
  it('alarms each importer Duration at 840 s, 60 s before its timeout; no budget-stop alarm remains', () => {
    const duration = alarms().filter((a) => a.Namespace === 'AWS/Lambda' && a.MetricName === 'Duration');
    expect(duration).toHaveLength(2);
    for (const a of duration) {
      expect(a.Statistic).toBe('Maximum');
      expect(a.Threshold).toBe(IMPORT_DURATION_ALARM.toMilliseconds());
      expect(a.Threshold).toBe(840_000);
      expect(a.ComparisonOperator).toBe('GreaterThanOrEqualToThreshold');
      expect(a.AlarmActions && a.AlarmActions.length > 0).toBe(true);
    }
    expect(JSON.stringify(t.toJSON())).not.toContain('RAG_INGEST_BUDGET_STOP');
  });

  // 8. D-266: a busy importer call runs until TIME_MARGIN_MS is left (ingestion/core/scope-worker.ts), so
  // every busy call reaches timeout - margin. The alarm must sit above that point and below the timeout.
  // The test imports the TypeScript constant: the worker and this test read the same value.
  it('alarms each importer Duration above the worker stop point (timeout - TIME_MARGIN_MS) and below the timeout', () => {
    const marginMs = TIME_MARGIN_MS;
    const importers = Object.values(t.findResources('AWS::Lambda::Function'))
      .map((r) => r.Properties as { Environment?: { Variables?: Record<string, unknown> }; Timeout?: number })
      .filter((p) => p.Environment?.Variables?.REQUESTS_PER_MINUTE !== undefined);
    expect(importers).toHaveLength(2);
    const duration = alarms().filter((a) => a.Namespace === 'AWS/Lambda' && a.MetricName === 'Duration');
    expect(duration).toHaveLength(2);
    for (const fn of importers) {
      const timeoutMs = fn.Timeout! * 1000;
      for (const a of duration) {
        expect(a.Threshold!).toBeGreaterThan(timeoutMs - marginMs);
        expect(a.Threshold!).toBeLessThan(timeoutMs);
      }
    }
  });
});

function expectLogEventAlarms(event: string): void {
  const filters = Object.values(t.findResources('AWS::Logs::MetricFilter'))
    .map((r) => r.Properties as {
      FilterPattern: string;
      MetricTransformations: { MetricNamespace: string; MetricName: string; MetricValue: string }[];
    })
    .filter((f) => f.FilterPattern.includes(event));
  expect(filters.length, `gitlab + confluence importers each need a ${event} filter`).toBe(2);
  for (const f of filters) {
    const [m] = f.MetricTransformations;
    expect(m!.MetricValue).toBe('1');
    const alarm = alarms().find((a) => a.Namespace === m!.MetricNamespace && a.MetricName === m!.MetricName);
    expect(alarm, `no alarm on ${m!.MetricName}`).toBeDefined();
    expect(alarm?.Statistic).toBe('Sum');
    expect(alarm?.Threshold).toBe(1);
    expect(alarm?.AlarmActions && alarm.AlarmActions.length > 0, `${m!.MetricName} alarm has no SNS action`).toBe(true);
  }
}
