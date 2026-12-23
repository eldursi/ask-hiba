// Architecture test file: locks the observability guarantees - every Lambda/state-machine
// log group has bounded retention (never-expire is a cost leak) and the operational failure signals
// (API 5xx, Query Lambda health, importer errors, sync failures) alarm to the shared ops-alerts SNS
// topic.
import { describe, it, expect } from 'vitest';
import { Match } from 'aws-cdk-lib/assertions';
import { AUDIT_DELIVERY_FAILED } from '../../contracts/runtime-constants.js';
import { synthIngestion, synthRetrieval, synthStacks } from '../support/synth.js';

describe('architecture: observability - alarms + log retention', () => {
  const { ingestionTemplate: ingestionT, retrievalTemplate: retrievalT } = synthStacks();

  // Every serving-side alarm notifies SNS: an alarm without an action tells nobody. The topic is the
  // shared ops topic that IngestionStack owns. alarm-names pins which alarms exist.
  it('RetrievalStack alarms API 5xx + Query Lambda health, every alarm wired to SNS', () => {
    retrievalT.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmDescription: Match.stringLikeRegexp('5xx'),
    });
    const alarms = retrievalT.findResources('AWS::CloudWatch::Alarm');
    for (const [id, a] of Object.entries(alarms)) {
      const actions = (a.Properties as { AlarmActions?: unknown[] }).AlarmActions;
      expect(actions && actions.length > 0, `alarm ${id} has no SNS action`).toBe(true);
    }
  });

  // 1 shared ops topic, no second cost topic. The importer alarms: architecture/alarm-names and architecture/sync-alarms.
  it('owns the single ops topic', () => {
    ingestionT.resourceCountIs('AWS::SNS::Topic', 1);
  });

  it('subscribes the configured Owner email to the shared ops topic', () => {
    const configured = synthIngestion({ opsAlertEmail: 'ops@example.test' });
    configured.hasResourceProperties('AWS::SNS::Subscription', {
      Protocol: 'email',
      Endpoint: 'ops@example.test',
    });
  });

  // Verifies the retention sweep: no explicit log group is left never-expire in either new stack.
  it('every explicit log group carries bounded retention in the new stacks', () => {
    for (const t of [ingestionT, retrievalT]) {
      const groups = t.findResources('AWS::Logs::LogGroup');
      expect(Object.keys(groups).length).toBeGreaterThan(0);
      for (const [id, g] of Object.entries(groups)) {
        const days = (g.Properties as { RetentionInDays?: number }).RetentionInDays;
        expect(Boolean(days), `log group ${id} has never-expire retention`).toBe(true);
      }
    }
  });

  // Verifies EVERY Lambda in the target serving stack routes to an explicit log group (not just
  // that some explicit groups exist) - so a Lambda added without one, which would default to a
  // never-expire group, fails here (the resource-level check alone let framework Lambdas
  // slip). Scoped to RetrievalStack: its Lambdas are all first-party; IngestionStack carries
  // CDK-managed BucketDeployment and auto-delete Lambdas whose LoggingConfig we don't set here.
  it('every Lambda in RetrievalStack routes to an explicit (bounded-retention) log group', () => {
    const fns = retrievalT.findResources('AWS::Lambda::Function');
    expect(Object.keys(fns).length).toBeGreaterThan(0);
    for (const [id, fn] of Object.entries(fns)) {
      const logging = (fn.Properties as { LoggingConfig?: { LogGroup?: unknown } }).LoggingConfig;
      expect(Boolean(logging?.LogGroup), `Lambda ${id} has no explicit LogGroup (would never expire)`).toBe(true);
    }
  });

  // Metrics from the audit record, 1 dashboard, Bedrock throttle + Refusal-rate + audit-delivery alarms, X-Ray.
  describe('dashboard, audit metrics, alarms, tracing', () => {
    const auditGroupId = (): string => {
      const groups = retrievalT.findResources('AWS::Logs::LogGroup', {
        Properties: { LogGroupName: '/ask-hiba/audit-retrieval' },
      });
      expect(Object.keys(groups)).toHaveLength(1);
      return Object.keys(groups)[0]!;
    };
    const filtersOn = (logGroupRef: unknown) =>
      Object.values(retrievalT.findResources('AWS::Logs::MetricFilter'))
        .map(
          (f) =>
            f.Properties as {
              LogGroupName: unknown;
              FilterPattern: string;
              MetricTransformations: { MetricName: string; MetricValue: string }[];
            },
        )
        .filter((p) => JSON.stringify(p.LogGroupName) === JSON.stringify(logGroupRef));

    it('derives latency, Refusal, error and context-usage metrics from the audit record', () => {
      const filters = filtersOn({ Ref: auditGroupId() });
      const metric = (name: string) => filters.find((f) => f.MetricTransformations[0]!.MetricName === name);
      // biome-ignore lint/suspicious/noNonNullAssertedOptionalChain: architecture test stays code-unchanged (AGENTS.md rule 9)
      expect(metric('Latency')?.MetricTransformations[0]!.MetricValue).toBe('$.latencyMs');
      // biome-ignore lint/suspicious/noNonNullAssertedOptionalChain: architecture test stays code-unchanged (AGENTS.md rule 9)
      expect(metric('ContextUsagePercent')?.MetricTransformations[0]!.MetricValue).toBe('$.contextUsagePercent');
      expect(metric('Refused')?.FilterPattern).toContain('refused');
      expect(metric('Answered')?.FilterPattern).toContain('answered');
      expect(metric('Errors')?.FilterPattern).toContain('error');
    });

    it('counts failed rejected-request audit writes from the query Lambda log', () => {
      const all = Object.values(retrievalT.findResources('AWS::Logs::MetricFilter')).map(
        (f) => f.Properties as { FilterPattern: string; MetricTransformations: { MetricName: string }[] },
      );
      const failed = all.find((f) => f.MetricTransformations[0]!.MetricName === 'AuditDeliveryFailed');
      expect(failed?.FilterPattern).toContain(AUDIT_DELIVERY_FAILED);
    });

    it('builds one dashboard', () => {
      retrievalT.resourceCountIs('AWS::CloudWatch::Dashboard', 1);
    });

    it('alarms on Bedrock throttles, refusals and audit-delivery failures, all to SNS', () => {
      for (const description of ['Bedrock', 'refused', 'audit']) {
        retrievalT.hasResourceProperties('AWS::CloudWatch::Alarm', {
          AlarmDescription: Match.stringLikeRegexp(description),
          AlarmActions: Match.anyValue(),
        });
      }
      // All Bedrock runtime throttles, without the ModelId dimension: AWS publishes both and says a
      // dimensioned query undercounts.
      retrievalT.hasResourceProperties('AWS::CloudWatch::Alarm', {
        Namespace: 'AWS/Bedrock',
        MetricName: 'InvocationThrottles',
        Dimensions: Match.absent(),
      });
    });

    // Owner decision: 3 refused questions within 15 minutes page ops, however many were answered.
    it('alarms when 3 or more questions are refused within 15 minutes', () => {
      retrievalT.hasResourceProperties('AWS::CloudWatch::Alarm', {
        Namespace: 'AskHiba/Query',
        MetricName: 'Refused',
        Statistic: 'Sum',
        Period: 900,
        Threshold: 3,
        ComparisonOperator: 'GreaterThanOrEqualToThreshold',
        EvaluationPeriods: 1,
        TreatMissingData: 'notBreaching',
        AlarmActions: Match.anyValue(),
        AlarmDescription: Match.stringLikeRegexp('^3 or more questions refused within 15 minutes'),
      });
    });

    it('takes the refusal count and window from context refusalAlarmCount and refusalAlarmMinutes', () => {
      const t = synthRetrieval({ refusalAlarmCount: '5', refusalAlarmMinutes: '60' });
      t.hasResourceProperties('AWS::CloudWatch::Alarm', {
        MetricName: 'Refused',
        Period: 3600,
        Threshold: 5,
        AlarmDescription: Match.stringLikeRegexp('^5 or more questions refused within 60 minutes'),
      });
      expect(() => synthRetrieval({ refusalAlarmMinutes: '1441' })).toThrow(/refusalAlarmMinutes/);
      expect(() => synthRetrieval({ refusalAlarmCount: '0' })).toThrow(/refusalAlarmCount/);
    });

    // At a cap of 40 questions a day the 5-per-5-min 5xx alarm rarely fires, so the two
    // error kinds that stop every question page on the first occurrence. `CapReached`: the
    // org-wide allowance is spent and every user gets 429 until 00:00 UTC. `PermanentFailures`:
    // a Legacy or revoked model or a missing vector index makes every question a 502. `GroundingUnavailable`: the
    // grounding check itself fails (guardrail missing, no GROUNDING filter ran, ApplyGuardrail errors).
    it('alarms on the first cost/over-cap, retrieval/permanent or generation/permanent, and grounding/backend-unavailable audit record', () => {
      const filters = filtersOn({ Ref: auditGroupId() });
      for (const [metricName, errorKind, pattern] of [
        ['CapReached', 'cost/over-cap', '{ $.errorKind = "cost/over-cap" }'],
        [
          'PermanentFailures',
          'permanent',
          '{ ($.errorKind = "retrieval/permanent") || ($.errorKind = "generation/permanent") }',
        ],
        ['GroundingUnavailable', 'grounding/backend-unavailable', '{ $.errorKind = "grounding/backend-unavailable" }'],
      ] as const) {
        const filter = filters.find((f) => f.MetricTransformations[0]!.MetricName === metricName);
        expect(filter?.FilterPattern, metricName).toBe(pattern);
        retrievalT.hasResourceProperties('AWS::CloudWatch::Alarm', {
          MetricName: metricName,
          Namespace: 'AskHiba/Query',
          Statistic: 'Sum',
          Period: 300,
          Threshold: 1,
          EvaluationPeriods: 1,
          ComparisonOperator: 'GreaterThanOrEqualToThreshold',
          TreatMissingData: 'notBreaching',
          AlarmActions: Match.anyValue(),
          AlarmDescription: Match.stringLikeRegexp(errorKind),
        });
      }
    });

    it('enables X-Ray on the query Lambda and the API stage', () => {
      retrievalT.hasResourceProperties('AWS::Lambda::Function', {
        Environment: { Variables: Match.objectLike({ CONVERSATION_TABLE_NAME: Match.anyValue() }) },
        TracingConfig: { Mode: 'Active' },
      });
      retrievalT.hasResourceProperties('AWS::ApiGateway::Stage', { TracingEnabled: true });
    });
  });
});
