// RetrievalStack: owns the judgment - the /query REST API, the query Lambda, the guardrails and
// Answer policy grounding, the cost guard, Spend stop and the Budget watcher, and the audit log.
// Dependency in one direction on IngestionStack: only the props below.
import { Annotations, App, Stack, RemovalPolicy, type StackProps } from 'aws-cdk-lib';
import { createHash } from 'node:crypto';
import { CfnApplicationInferenceProfile } from 'aws-cdk-lib/aws-bedrock';
import { Table, AttributeType, BillingMode, StreamViewType } from 'aws-cdk-lib/aws-dynamodb';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import type { Construct } from 'constructs';
import { DocsSiteConstruct, DOCS_SITE_PATH } from './constructs/docs-site-construct.js';
import { QueryApiConstruct } from './constructs/query-api-construct.js';
import { CostControlConstruct } from './constructs/cost-control-construct.js';
import {
  ObservabilityConstruct,
  parseRefusalAlarmSetting,
  type ModelCost,
} from './constructs/observability-construct.js';
import { EvaluationScheduleConstruct } from './constructs/evaluation-schedule-construct.js';
import { InvocationLoggingConstruct } from './constructs/invocation-logging-construct.js';
import { FeedbackNotifyConstruct } from './constructs/feedback-notify-construct.js';
import {
  ENV,
  COST_TAG_KEY,
  COST_TAG_VALUE,
  assertEuModelArn,
  parseRerankerModelArn,
  priceKeyOf,
  unitPrices,
  parseBoolean,
  parseOnOff,
  parseOptionalPositiveInteger,
} from './config.js';
import { parseQueryContext } from '../contracts/query-settings.js';
import { assertEuWest1 } from './region.js';
import { scopedName } from './deployment-name.js';
import type { IngestionStack } from './ingestion-stack.js';

export interface RetrievalStackProps extends StackProps {
  // Cross-stack inputs from IngestionStack.
  readonly systemStateTable: ITable;
  readonly freshnessSources: readonly string[];
  // Hybrid search: the S3 Vectors index and the embedding model the KB uses.
  readonly vectorIndexArn: string;
  readonly embeddingModelArn: string;
  // The shared ops-alerts topic: every alarm in this stack publishes here.
  readonly opsTopic: ITopic;
  readonly removalPolicy: RemovalPolicy;
}

export class RetrievalStack extends Stack {
  constructor(scope: Construct, id: string, props: RetrievalStackProps) {
    super(scope, id, props);
    assertEuWest1(this);
    const removalPolicy = props.removalPolicy;
    // Every query setting, parsed once (contracts/query-settings.ts); a bad value fails synth here.
    const settings = parseQueryContext((key) => this.node.tryGetContext(key));
    // The generation source profile (context `modelArn`, rule 2). Optional at synth so the local
    // checkpoint needs no AWS facts; without it the query Lambda fails at cold start.
    // Optional cheaper model for the non-answer check; unset = modelArn.
    const { modelArn, nonAnswerCheckModelArn } = settings;
    if (modelArn) assertEuModelArn(modelArn, 'modelArn');
    if (nonAnswerCheckModelArn) assertEuModelArn(nonAnswerCheckModelArn, 'nonAnswerCheckModelArn');
    if (settings.rerankerModelArn) parseRerankerModelArn(settings.rerankerModelArn);
    // The stack copies each source profile into an application inference profile tagged
    // project=ask-hiba, so the budget sees model spend. The query Lambda calls the copy.
    const generationProfile = modelArn ? taggedProfile(this, 'GenerationProfile', 'generation', modelArn) : undefined;
    const nonAnswerCheckProfile =
      nonAnswerCheckModelArn && nonAnswerCheckModelArn !== modelArn
        ? taggedProfile(this, 'NonAnswerCheckProfile', 'non-answer-check', nonAnswerCheckModelArn)
        : generationProfile && nonAnswerCheckModelArn
          ? generationProfile
          : undefined;

    // Follow-up conversations: 1 item per session (pk sessionId) holding its last
    // turns (context conversationWindowTurns, default 6), deleted by TTL 24 h after its last turn. Read and written by key only (GetItem, PutItem):
    // the query role has no Query or Scan.
    // Turn text is personal data: see docs/system/data-flow-inventory.md. Same removal policy as the
    // other tables; no point-in-time recovery: a lost conversation only restarts.
    const conversationTable = new Table(this, 'ConversationTable', {
      partitionKey: { name: 'sessionId', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttl',
      removalPolicy,
    });

    // Feedback store (the /feedback endpoint): 1 item per answer (pk = traceId), harvested later into
    // the evaluation set. RETAIN in prod so verdicts survive a stack replacement.
    const feedbackTable = new Table(this, 'FeedbackTable', {
      partitionKey: { name: 'pk', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttl', // raw feedback is eligible for deletion after 30 days (implementation writes it)
      // The stream feeds the feedback email Pipe. Do not disable it: that breaks the Pipe for good.
      stream: StreamViewType.NEW_IMAGE,
      // Point-in-time recovery in production only; verdicts cannot be rebuilt.
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: removalPolicy === RemovalPolicy.RETAIN },
      removalPolicy,
    });

    // Audit log of every /query. Renaming it would replace the log group.
    const auditLogGroup = new LogGroup(this, 'AuditLogGroup', {
      logGroupName: scopedName(this, '/ask-hiba/audit-retrieval'),
      retention: RetentionDays.ONE_MONTH,
      removalPolicy,
    });

    const docsSite = parseBoolean(this.node.tryGetContext('docsSite'), false, 'docsSite');
    const queryApi = new QueryApiConstruct(this, 'QueryApi', {
      docsSite,
      settings: {
        ...settings,
        modelArn: generationProfile?.arn ?? modelArn,
        nonAnswerCheckModelArn: nonAnswerCheckProfile?.arn ?? nonAnswerCheckModelArn,
      },
      // The role must invoke the source profiles too (bedrock:InvokeModel on an application
      // profile also checks its source).
      modelSourceArns: [...new Set([generationProfile, nonAnswerCheckProfile].flatMap((p) => (p ? [p.source] : [])))],
      feedbackTable,
      conversationTable,
      systemStateTable: props.systemStateTable,
      freshnessSources: props.freshnessSources,
      auditLogGroup,
      opsTopic: props.opsTopic,
      vectorIndexArn: props.vectorIndexArn,
      embeddingModelArn: props.embeddingModelArn,
    });
    if (docsSite) {
      new DocsSiteConstruct(this, 'DocsSite', { api: queryApi.api, sourcePath: DOCS_SITE_PATH, removalPolicy });
    }

    // Metrics from the audit record, 1 dashboard and its alarms; model cost and guardrail units from
    // Bedrock's own metrics.
    new ObservabilityConstruct(this, 'Observability', {
      auditLogGroup,
      queryFn: queryApi.queryFn,
      api: queryApi.api,
      opsTopic: props.opsTopic,
      modelCosts: modelCosts(this, [
        modelArn ? { sourceArn: modelArn, profile: generationProfile } : undefined,
        nonAnswerCheckModelArn && nonAnswerCheckModelArn !== modelArn
          ? { sourceArn: nonAnswerCheckModelArn, profile: nonAnswerCheckProfile }
          : undefined,
      ]),
      guardrails: queryApi.guardrails,
      refusalAlarm: {
        count: parseRefusalAlarmSetting('refusalAlarmCount', this.node.tryGetContext('refusalAlarmCount')),
        minutes: parseRefusalAlarmSetting('refusalAlarmMinutes', this.node.tryGetContext('refusalAlarmMinutes')),
      },
    });

    // Money backstop: monthly Budgets alarm → Budget watcher → Spend stop item; the daily
    // budget and the anomaly monitor only alert the ops topic.
    new CostControlConstruct(this, 'CostControl', {
      systemStateTable: props.systemStateTable,
      opsTopic: props.opsTopic,
      dailyBudgetUsd: parseOptionalPositiveInteger(this.node.tryGetContext('dailyBudgetUsd'), 'dailyBudgetUsd'),
      monthlyBudgetUsd: parseOptionalPositiveInteger(this.node.tryGetContext('monthlyBudgetUsd'), 'monthlyBudgetUsd'),
      organizationManagementAccount: parseBoolean(
        this.node.tryGetContext('organizationManagementAccount'),
        false,
        'organizationManagementAccount',
      ),
      anomalyMonitorArn: (this.node.tryGetContext('anomalyMonitorArn') as string | undefined) || undefined,
    });

    // 1 email per thumbs-down; no cap.
    new FeedbackNotifyConstruct(this, 'FeedbackNotify', { feedbackTable, opsTopic: props.opsTopic });

    // Bedrock model invocation logging, opt-in: 1 setting per account and Region.
    if (parseOnOff(this.node.tryGetContext('invocationLogging'), 'invocationLogging')) {
      new InvocationLoggingConstruct(this, 'InvocationLogging', { removalPolicy });
    }

    // Scheduled evaluation set run through /query, opt-in: each run spends daily-cap questions.
    const evalSchedule = this.node.tryGetContext('evalSchedule') as string | undefined;
    if (evalSchedule !== undefined) {
      new EvaluationScheduleConstruct(this, 'EvaluationSchedule', {
        scheduleExpression: String(evalSchedule),
        api: queryApi.api,
        auditLogGroup,
      });
    }
  }
}

// One tagged application inference profile copied from `sourceArn`. A source that is
// already an application profile (a deployer made one by hand) passes through unwrapped.
// The name holds a hash of the source: CloudFormation replaces the profile when its source changes,
// and it cannot create the new profile under a name the old one still holds.
const taggedProfile = (
  scope: Stack,
  id: string,
  role: string,
  sourceArn: string,
): { arn: string; id: string; source: string } | undefined => {
  if (sourceArn.includes(':application-inference-profile/')) return undefined;
  const hash = createHash('sha256').update(sourceArn).digest('hex').slice(0, 8);
  const profile = new CfnApplicationInferenceProfile(scope, id, {
    inferenceProfileName: `${scope.stackName}-${role}-${hash}`,
    modelSource: { copyFrom: sourceArn },
    tags: [{ key: COST_TAG_KEY, value: COST_TAG_VALUE }],
  });
  return { arn: profile.attrInferenceProfileArn, id: profile.attrInferenceProfileId, source: sourceArn };
};

// The priced profiles for the cost widgets. Bedrock publishes token metrics per application profile
// id (ModelId dimension). The price comes from deployment/unit-prices.json by source model. One
// unpriced model leaves the widgets out: a partial cost would read as the whole cost.
const modelCosts = (
  scope: Stack,
  models: ReadonlyArray<{ sourceArn: string; profile?: { id: string } } | undefined>,
): ModelCost[] => {
  const present = models.filter((m): m is { sourceArn: string; profile?: { id: string } } => m !== undefined);
  if (present.length === 0) return [];
  const prices = unitPrices().models;
  const costs: ModelCost[] = [];
  for (const m of present) {
    const key = priceKeyOf(m.sourceArn);
    const price = key ? prices[key] : undefined;
    if (!m.profile) {
      Annotations.of(scope).addWarning(
        `Application inference profile supplied directly (${m.sourceArn}): its source model price is unknown; the dashboard has no model cost widgets.`,
      );
      return [];
    }
    if (!price) {
      Annotations.of(scope).addWarning(
        `No unit price for model ${key ?? m.sourceArn} in deployment/unit-prices.json: the dashboard has no model cost widgets.`,
      );
      return [];
    }
    costs.push({ profileId: m.profile.id, ...price });
  }
  return costs;
};

// Kept separate from buildApp() so tests can build the pair cheaply.
export const buildRetrievalStack = (app: App, ingestion: IngestionStack, isProd: boolean): RetrievalStack => {
  // The `AskHiba*` stack name avoids a collision in the shared dev account (see app.ts).
  return new RetrievalStack(app, scopedName(app, 'AskHibaRetrievalStack'), {
    env: ENV,
    terminationProtection: isProd,
    removalPolicy: isProd ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    systemStateTable: ingestion.systemStateTable,
    freshnessSources: ingestion.freshnessSources,
    vectorIndexArn: ingestion.vectorIndexArn,
    embeddingModelArn: ingestion.embeddingModelArn,
    opsTopic: ingestion.opsTopic,
  });
};
