// ObservabilityConstruct: metrics derived from the /query audit record, 1 dashboard, and the alarms
// the query-API construct does not own (Bedrock throttles, refused questions, audit-delivery failures, and
// the first `cost/over-cap`, `retrieval/permanent` or `generation/permanent` record). Each metric filter reads a JSON field
// that `query-handler.ts` writes, so a metric and the audit trail cannot disagree.
import { Duration } from 'aws-cdk-lib';
import { Dashboard, GraphWidget, MathExpression, Metric, type IMetric } from 'aws-cdk-lib/aws-cloudwatch';
import { FilterPattern, MetricFilter, QueryDefinition, QueryString, type ILogGroup } from 'aws-cdk-lib/aws-logs';
import type { RestApi } from 'aws-cdk-lib/aws-apigateway';
import type { Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Construct } from 'constructs';
import { logEventAlarm, opsAlarm } from './ops-alarm.js';
import { AUDIT_DELIVERY_FAILED } from '../../contracts/runtime-constants.js';
import type { QueryAuditEvent, QueryAuditOutcome } from '../../src/modules/interfaces/audit-log.js';
import { scopedName } from '../deployment-name.js';
import type { AppError } from '../../src/core/errors/errors.js';

export const QUERY_METRICS_NAMESPACE = 'RagSystem/Query';

// Refused questions within a window before ops is paged, however many were answered. CDK context
// `refusalAlarmCount` and `refusalAlarmMinutes`; a CloudWatch alarm period of 1 minute or more must be
// a multiple of 60 seconds and, at 1 evaluation period, at most 1 day.
export const REFUSAL_ALARM_SETTINGS = {
  refusalAlarmCount: { fallback: 3, min: 1, max: 100 },
  refusalAlarmMinutes: { fallback: 15, min: 1, max: 1440 },
} as const;
// Bedrock throttles per 5-minute period before ops is paged. Not calibrated: [VERIFY] after the
// first weeks of real traffic.
const BEDROCK_THROTTLE_ALARM_THRESHOLD = 5;
// These error kinds stop every question, and at a small daily cap the 5xx alarm (5 per 5 min) rarely
// fires, so 1 audit record in 5 minutes pages ops.
const STOP_EVERY_QUESTION_ALARM_THRESHOLD = 1;

// 1 priced model: its application inference profile id (the ModelId dimension of Bedrock's token
// metrics) and its prices from deployment/unit-prices.json.
export interface ModelCost {
  readonly profileId: string;
  readonly inputUsdPerMillion: number;
  readonly outputUsdPerMillion: number;
}

export interface ObservabilityConstructProps {
  readonly auditLogGroup: ILogGroup;
  readonly queryFn: LambdaFunction;
  readonly api: RestApi;
  readonly opsTopic: ITopic;
  // The cost widgets appear only when every model in use has a price.
  readonly modelCosts: readonly ModelCost[];
  readonly guardrails: ReadonlyArray<{ readonly arn: string; readonly version: string }>;
  readonly refusalAlarm: { readonly count: number; readonly minutes: number };
}

// 1 refusal alarm setting: unset gives the default; a value outside the range is refused, naming the key.
export const parseRefusalAlarmSetting = (
  key: keyof typeof REFUSAL_ALARM_SETTINGS,
  value: unknown,
  name: string = key,
): number => {
  const { fallback, min, max } = REFUSAL_ALARM_SETTINGS[key];
  if (value === undefined || value === null || value === '') return fallback;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`${name} must be a whole number from ${min} to ${max} (got ${JSON.stringify(value)})`);
  }
  return n;
};

export class ObservabilityConstruct extends Construct {
  constructor(scope: Construct, id: string, props: ObservabilityConstructProps) {
    super(scope, id);
    const period = Duration.minutes(5);
    const fromAudit = (
      metricName: string,
      filterPattern: ReturnType<typeof FilterPattern.exists>,
      metricValue = '1',
    ) => {
      const filter = new MetricFilter(this, `${metricName}Filter`, {
        logGroup: props.auditLogGroup,
        metricNamespace: scopedName(this, QUERY_METRICS_NAMESPACE),
        metricName,
        filterPattern,
        metricValue,
      });
      return filter.metric({ period, statistic: 'Sum' });
    };

    // The weekly unanswered-questions report. A saved query stores no time range, so the name says
    // "7 days" and the person who runs it picks that range. Console only: it shows question text, so
    // no widget, export or email.
    new QueryDefinition(this, 'UnansweredQuestionsQuery', {
      queryDefinitionName: scopedName(this, 'RAG unanswered questions (run for 7 days)', ' - '),
      queryString: new QueryString({
        filterStatements: [
          "outcome = 'refused'",
          // The refusal reason can follow session, rewrite or guardrail steps, so match a step at any position in the
          // JSON message. A record with a `guardrail-intervened/*` step is left out on purpose.
          '@message like /"type":"(no-evidence|non-answer-check)"/',
          '@message not like /"type":"guardrail-intervened/',
        ],
        stats: 'count(*) as asks, max(@timestamp) as lastAsked by tolower(trim(queryText)) as question',
        sort: 'asks desc',
        limit: 100,
      }),
      logGroups: [props.auditLogGroup],
    });

    // The field names and values come from the audit record type (src/modules/interfaces/audit-log.ts):
    // a renamed field or outcome fails tsc here, not silently in the deployed filter.
    const field = (name: keyof QueryAuditEvent) => `$.${name}`;
    const outcomeIs = (outcome: QueryAuditOutcome) => FilterPattern.stringValue(field('outcome'), '=', outcome);
    const errorKindIs = (kind: AppError['kind']) => FilterPattern.stringValue(field('errorKind'), '=', kind);
    const answered = fromAudit('Answered', outcomeIs('answered'));
    const refused = fromAudit('Refused', outcomeIs('refused'));
    const errors = fromAudit('Errors', outcomeIs('error'));
    const latency = fromAudit('Latency', FilterPattern.exists(field('latencyMs')), field('latencyMs'));
    const contextUsage = fromAudit(
      'ContextUsagePercent',
      FilterPattern.exists(field('contextUsagePercent')),
      field('contextUsagePercent'),
    );
    // The error kinds that stop every question, read from `errorKind` in the audit record.
    const capReached = fromAudit('CapReached', errorKindIs('cost/over-cap'));
    const permanentFailures = fromAudit(
      'PermanentFailures',
      FilterPattern.any(errorKindIs('retrieval/permanent'), errorKindIs('generation/permanent')),
    );
    // The grounding check itself failed (guardrail missing, no GROUNDING filter ran, ApplyGuardrail error).
    // The API error alarm needs 5 errors per period, so a quiet system would see this late.
    const groundingUnavailable = fromAudit('GroundingUnavailable', errorKindIs('grounding/backend-unavailable'));

    // The edge logs this marker (`AUDIT_DELIVERY_FAILED`, contracts/runtime-constants.ts) when an audit write fails: a best-effort rejected request,
    // or an answered one whose request is refused and the answer withheld.
    const auditDeliveryFailed = logEventAlarm(this, 'AuditDeliveryFailed', {
      topic: props.opsTopic,
      logGroup: props.queryFn.logGroup,
      event: AUDIT_DELIVERY_FAILED,
      metricNamespace: scopedName(this, QUERY_METRICS_NAMESPACE),
      metricName: 'AuditDeliveryFailed',
      period,
      alarmDescription:
        'Query audit records not delivered (a rejected-request write failed, or an answered query failed closed)',
    });

    // Refusals per answered-or-refused query, in percent, for the dashboard only; an hour with no
    // question reads 0.
    const refusalRate = new MathExpression({
      expression: 'IF((FILL(a,0)+FILL(r,0)) > 0, 100*FILL(r,0)/(FILL(a,0)+FILL(r,0)), 0)',
      usingMetrics: { a: answered, r: refused },
      period: Duration.hours(1),
      label: 'Refusal rate (%)',
    });

    // All Bedrock runtime throttles in the account and Region, without the ModelId dimension:
    // AWS publishes both and states that a dimensioned query undercounts. The documented operations
    // are Converse, ConverseStream, InvokeModel and InvokeModelWithResponseStream.
    // https://docs.aws.amazon.com/bedrock/latest/userguide/monitoring-runtime-metrics.html
    const bedrockThrottles = new Metric({
      namespace: 'AWS/Bedrock',
      metricName: 'InvocationThrottles',
      period,
      statistic: 'Sum',
    });

    new Dashboard(this, 'Dashboard', {
      widgets: [
        [
          graph('Latency (ms, from the audit record)', [
            latency.with({ statistic: 'p50', label: 'p50' }),
            latency.with({ statistic: 'p95', label: 'p95' }),
          ]),
          graph('Outcomes', [answered, refused, errors]),
          graph('Refusal rate (%)', [refusalRate]),
        ],
        [
          graph('Context usage (%)', [contextUsage.with({ statistic: 'Average' })]),
          graph('Bedrock throttles', [bedrockThrottles]),
        ],
        [
          graph('Query Lambda', [props.queryFn.metricErrors({ period }), props.queryFn.metricThrottles({ period })]),
          graph('API 4xx / 5xx', [
            props.api.metricClientError({ period, statistic: 'Sum' }),
            props.api.metricServerError({ period, statistic: 'Sum' }),
          ]),
          graph('Audit delivery failures (rejected requests and withheld answers)', [auditDeliveryFailed]),
        ],
        costWidgets(answered, props.modelCosts, props.guardrails),
      ],
    });

    const topic = props.opsTopic;
    opsAlarm(this, 'BedrockThrottlesAlarm', {
      topic,
      metric: bedrockThrottles,
      threshold: BEDROCK_THROTTLE_ALARM_THRESHOLD,
      alarmDescription: 'Bedrock runtime throttling model invocations (all models in the Region)',
    });
    const { count, minutes } = props.refusalAlarm;
    opsAlarm(this, 'RefusalsAlarm', {
      topic,
      metric: refused.with({ period: Duration.minutes(minutes) }),
      threshold: count,
      alarmDescription: `${count} or more questions refused within ${minutes} minutes (retrieval or grounding regression, or a gap in the docs)`,
    });
    opsAlarm(this, 'CapReachedAlarm', {
      topic,
      metric: capReached,
      threshold: STOP_EVERY_QUESTION_ALARM_THRESHOLD,
      alarmDescription:
        'cost/over-cap: the org-wide daily question cap is reached; every user gets 429 until 00:00 UTC',
    });
    opsAlarm(this, 'PermanentFailuresAlarm', {
      topic,
      metric: permanentFailures,
      threshold: STOP_EVERY_QUESTION_ALARM_THRESHOLD,
      alarmDescription:
        'retrieval/permanent or generation/permanent: Bedrock refuses every question (Legacy or revoked model, a missing vector index, or denied access); every user gets 502',
    });
    opsAlarm(this, 'GroundingUnavailableAlarm', {
      topic,
      metric: groundingUnavailable,
      threshold: STOP_EVERY_QUESTION_ALARM_THRESHOLD,
      alarmDescription:
        'grounding/backend-unavailable: the grounding check fails (guardrail missing or misprovisioned, or ApplyGuardrail errors); no answer goes out',
    });
  }
}

const graph = (title: string, left: IMetric[]): GraphWidget => {
  return new GraphWidget({ title, left, width: 8 });
};

// Model cost per day and per answered question, and guardrail text units per day. Model cost comes
// from Bedrock's token metrics per application profile. Guardrail units stay counts: the
// per-guardrail metric has no policy split, and the policies have different prices.
const costWidgets = (
  answered: IMetric,
  modelCosts: readonly ModelCost[],
  guardrails: ReadonlyArray<{ readonly arn: string; readonly version: string }>,
): GraphWidget[] => {
  const day = Duration.days(1);
  const widgets: GraphWidget[] = [];
  if (modelCosts.length > 0) {
    const tokens: Record<string, IMetric> = {};
    const terms = modelCosts.map((m, i) => {
      const metric = (metricName: string) =>
        new Metric({
          namespace: 'AWS/Bedrock',
          metricName,
          dimensionsMap: { ModelId: m.profileId },
          statistic: 'Sum',
          period: day,
        });
      tokens[`in${i}`] = metric('InputTokenCount');
      tokens[`out${i}`] = metric('OutputTokenCount');
      return `FILL(in${i},0)*${m.inputUsdPerMillion}+FILL(out${i},0)*${m.outputUsdPerMillion}`;
    });
    const cost = `(${terms.join('+')})/1000000`;
    widgets.push(
      graph('Model cost per day (USD)', [
        new MathExpression({
          expression: cost,
          usingMetrics: tokens,
          period: day,
          label: 'Model cost per day (USD)',
        }),
      ]),
      graph('Model cost per answered question (USD)', [
        new MathExpression({
          expression: `IF(FILL(a,0) > 0, ${cost}/FILL(a,0), 0)`,
          usingMetrics: { ...tokens, a: answered },
          period: day,
          label: 'Model cost per answered question (USD)',
        }),
      ]),
    );
  }
  if (guardrails.length > 0) {
    widgets.push(
      graph(
        'Guardrail text units per day (count, not USD)',
        guardrails.map(
          (g) =>
            new Metric({
              namespace: 'AWS/Bedrock/Guardrails',
              metricName: 'TextUnitCount',
              dimensionsMap: { GuardrailArn: g.arn, GuardrailVersion: g.version },
              statistic: 'Sum',
              period: day,
            }),
        ),
      ),
    );
  }
  return widgets;
};
