// QueryApiConstruct: the /query edge - 2 Bedrock guardrails (built by query-guardrails.ts), the query
// Lambda (the composed app), and an API Gateway REST API. In the default mode `none` the API has no authentication: Backstage is the
// intended route, not an enforced boundary. Built once, by RagRetrievalStack.
import { Duration, Stack } from 'aws-cdk-lib';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { Runtime, Tracing, ParamsAndSecretsLayerVersion, ParamsAndSecretsVersions } from 'aws-cdk-lib/aws-lambda';
import { RestApi, CfnRestApi, JsonSchemaType, Model,EndpointType, LambdaIntegration, AuthorizationType, Cors, AccessLogFormat, LogGroupLogDestination, ResponseType } from 'aws-cdk-lib/aws-apigateway';
import { PolicyStatement, Effect } from 'aws-cdk-lib/aws-iam';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import type { ILogGroup } from 'aws-cdk-lib/aws-logs';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Construct } from 'constructs';
import { fileURLToPath } from 'node:url';
import { SPEND_STOP_KEY } from '../../contracts/runtime-constants.js';
import { SESSION_HEADER } from '../../contracts/http-headers.js';
import { dirname, join } from 'node:path';
import { opsLogGroup } from './log-retention.js';
import { opsAlarm } from './ops-alarm.js';
import { apiProtection } from '../api-protection.js';
import { EU_INFERENCE_REGIONS } from '../config.js';
import { createQueryGuardrails } from './query-guardrails.js';
import { toQueryLambdaEnv, type QueryContext } from '../../contracts/query-settings.js';

const ENTRY = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'implementations', 'serving', 'entry.ts');

// Query Lambda memory. Sized for cold-start CPU (the whole SDK is bundled), not for throughput.
const QUERY_MEMORY_MB = 512;
// Reserved concurrency: bounds what it affects, downstream load and runaway cost.
const QUERY_RESERVED_CONCURRENCY = 20;
// API Gateway stage throttle, sized to the reserved concurrency. Rate = 20 slots /
// about 6 s per answer = 3 req/s. Burst = half the 20 slots. AWS applies throttles best effort: in dev,
// 40 parallel requests passed a burst of 10, so the Lambda throttled and API Gateway returned 500. The
// Backstage backend's limit of 18 in flight and its 1 retry of that 500 are what stop a burst.
// [VERIFY: needs real use] the p95 of QueryFn Duration, then set rate = 20 / p95 (live dev, 2026-12-03:
// 81 test invocations in 30 days, p95 4.37 s, p50 1.38 s; not real traffic). Raise rate and burst
// together with QUERY_RESERVED_CONCURRENCY.
const STAGE_THROTTLE_RATE = 3;
const STAGE_THROTTLE_BURST = 10;
// Error kinds API Gateway itself puts in `body.kind`: the Lambda never sees these requests. With the
// Lambda's kinds they make up `errorKinds` in contracts/query-response.contract.json
// (tests/architecture/query-response-contract.architecture.test.ts).
export const GATEWAY_ERROR_KINDS = ['request/rate-limited'] as const;
// Errors per 5-minute period before the API 5xx and Lambda-errors alarms page. Not calibrated:
// [VERIFY] against the first weeks of real traffic.
const ERROR_ALARM_THRESHOLD = 5;
// The p95 duration alarm fires at this share of the query timeout.
const DURATION_ALARM_SHARE_OF_TIMEOUT = 0.8;

export interface QueryApiConstructProps {
  // The operator settings, parsed once from context by RagRetrievalStack (contracts/query-settings.ts).
  // `modelArn` and `nonAnswerCheckModelArn` are the ARNs the Lambda calls: the stack's tagged copies.
  // Unset modelArn: MODEL_ARN is omitted and the query Lambda fails at cold start, not at Bedrock.
  readonly settings: QueryContext;
  // The source profiles that modelArn and nonAnswerCheckModelArn were copied from. Invoking an
  // application profile also needs bedrock:InvokeModel on its source.
  readonly modelSourceArns?: readonly string[];
  readonly systemStateTable: ITable;
  readonly freshnessSources?: readonly string[];
  // /feedback verdict store (harvested into the evaluation set).
  readonly feedbackTable: ITable;
  // Converse-path follow-up conversations: GetItem the session, PutItem it back.
  readonly conversationTable: ITable;
  readonly auditLogGroup: ILogGroup;
  // The hybrid retriever's index ARN and the KB's embedding model from IngestionStack ->
  // VECTOR_INDEX_ARN, EMBEDDING_MODEL_ARN. Both are required: synth fails without them.
  readonly vectorIndexArn?: string;
  readonly embeddingModelArn?: string;
  // Alarms on API 5xx and the query Lambda's errors, throttles and p95 duration publish here.
  readonly opsTopic: ITopic;
}

export class QueryApiConstruct extends Construct {
  // Read by ObservabilityConstruct (dashboard and metric filters).
  readonly api: RestApi;
  readonly queryFn: NodejsFunction;
  // Both guardrails with their published versions: the dashboard's text-unit widget.
  readonly guardrails: ReadonlyArray<{ readonly arn: string; readonly version: string }>;

  constructor(scope: Construct, id: string, props: QueryApiConstructProps) {
    super(scope, id);
    const stack = Stack.of(this);
    // Fail at synth, not at runtime. (Untyped callers and JS bypass the required props, so check the value too.)
    if (!props.systemStateTable) throw new Error('QueryApiConstruct: systemStateTable is required');
    const systemStateTable = props.systemStateTable;
    const freshnessSources = props.freshnessSources ?? [];
    // The hybrid retriever needs the index and the KB's embedding model.
    if (!props.vectorIndexArn || !props.embeddingModelArn) {
      throw new Error('QueryApiConstruct: vectorIndexArn and embeddingModelArn from IngestionStack are required');
    }
    const { vectorIndexArn, embeddingModelArn, settings } = props;

    // Both guardrails, in this construct's scope so their logical IDs stay (infra/constructs/query-guardrails.ts).
    const guardrails = createQueryGuardrails(this, settings);

    // The query Lambda is the composed app (entry.ts → createProductionApp). The @aws-sdk clients are
    // bundled, not external, so the pinned SDK version ships.
    // The timeout stays below API Gateway's integration timeout, so the application times out first
    // and returns its own typed error with a traceId and an audit record. If the integration
    // timed out first, the caller would get an untraceable 504 while the Lambda went on to answer,
    // count the question and write an "answered" audit record.
    // The account's REST integration timeout is 29,000 ms: the default, adjustable only by a quota increase
    // (AWS docs: Integration timeout, https://docs.aws.amazon.com/help-panel/apigateway/latest/console/rest-timeout.html,
    // read 2026-12-03; live dev, 2026-12-03: quota L-E5AE38E3 "Maximum integration timeout in milliseconds" = 29000,
    // and POST /query and POST /feedback have timeoutInMillis 29000). So 25 s stays below it.
    const queryTimeout = Duration.seconds(25);
    // API protection (modes in infra/api-protection.ts). Resolved before the Lambda because
    // `secret-header` adds a secret the Lambda reads at cold start.
    const protection = apiProtection(settings.apiProtection, this);
    const sharedSecret = protection.sharedSecret;
    const queryFn = new NodejsFunction(this, 'QueryFn', {
      runtime: Runtime.NODEJS_24_X,
      tracing: Tracing.ACTIVE,
      entry: ENTRY,
      handler: 'handler',
      timeout: queryTimeout,
      // Not the 128 MB default: at 128 MB the function gets a fraction of a vCPU to load the bundled
      // SDK, and cold-start latency turns into integration timeouts. [VERIFY: needs a cold-start measurement
      // at 128 MB] (live dev, 2026-12-03, at 512 MB: 5 cold starts, Init Duration 410-528 ms, Max Memory Used 118 MB).
      memorySize: QUERY_MEMORY_MB,
      reservedConcurrentExecutions: QUERY_RESERVED_CONCURRENCY,
      bundling: {
        externalModules: [],
      },
      logGroup: opsLogGroup(this, 'QueryFnLogs'), // bounded retention
      // secret-header only: the AWS Parameters and Secrets Lambda Extension serves the secret on
      // localhost, so the bundle needs no Secrets Manager SDK client (src/implementations/secrets).
      ...(sharedSecret ? { paramsAndSecrets: ParamsAndSecretsLayerVersion.fromVersion(ParamsAndSecretsVersions.V1_0_103) } : {}),
      environment: toQueryLambdaEnv(settings, {
        systemStateTableName: systemStateTable.tableName,
        freshnessRequiredSources: freshnessSources,
        feedbackTableName: props.feedbackTable.tableName,
        conversationTableName: props.conversationTable.tableName,
        ...guardrails.env,
        auditLogGroup: props.auditLogGroup.logGroupName,
        auditLogStream: 'query',
        vectorIndexArn,
        embeddingModelArn,
        apiProtectionSecretArn: sharedSecret?.secretArn,
      }),
    });

    // Shared physical storage, independent access patterns and key-restricted actions.
    for (const [actions, keys] of [
      [['dynamodb:BatchGetItem'], freshnessSources.map(source => `source#${source}`)],
      [['dynamodb:GetItem'], [SPEND_STOP_KEY]],
      [['dynamodb:UpdateItem'], ['count#*']],
    ]) {
      if (keys.length === 0) continue;
      queryFn.addToRolePolicy(new PolicyStatement({
        actions, resources: [systemStateTable.tableArn],
        conditions: {
          'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': keys },
          Null: { 'dynamodb:LeadingKeys': 'false' },
        },
      }));
    }
    props.auditLogGroup.grantWrite(queryFn); // CreateLogStream + PutLogEvents on the audit group
    queryFn.addToRolePolicy(new PolicyStatement({ actions: ['dynamodb:PutItem'], resources: [props.feedbackTable.tableArn] }));
    // Only the 2 calls DynamoConversationStore makes (a strongly consistent GetItem, a PutItem).
    queryFn.addToRolePolicy(new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ['dynamodb:GetItem', 'dynamodb:PutItem'],
      resources: [props.conversationTable.tableArn],
    }));
    sharedSecret?.grantRead(queryFn); // GetSecretValue on the shared secret only (secret-header mode)

    // Bedrock grants: ApplyGuardrail (grounding, and the in-call
    // guardrail on Converse), and model invocation (Converse, the query embedding, the judge). The eu.
    // inference profile routes across EU Regions, so the foundation-model grant names the 6 EU Regions
    // (EU_INFERENCE_REGIONS). `bedrock:GetInferenceProfile` was added for the removed
    // rollback answer path (seen live in dev); Converse was proven live with it in place.
    // AWS docs list only bedrock:InvokeModel* for inference on a profile; GetInferenceProfile is a management
    // action (AWS docs: Prerequisites for inference profiles,
    // https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-prereq.html, read 2026-12-03).
    // [VERIFY: needs 1 dev Converse call without it] before removing it.
    // 1 statement for guardrails and models: splitting it would change the deployed role policy.
    queryFn.addToRolePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        actions: [
          'bedrock:ApplyGuardrail',
          'bedrock:InvokeModel',
          'bedrock:InvokeModelWithResponseStream',
          'bedrock:GetInferenceProfile',
        ],
        resources: [
          ...guardrails.applyResources,
          ...EU_INFERENCE_REGIONS.map((region) => `arn:aws:bedrock:${region}::foundation-model/*`),
          ...(settings.modelArn ? [settings.modelArn] : [`arn:aws:bedrock:${stack.region}:${stack.account}:inference-profile/*`]),
          ...(settings.nonAnswerCheckModelArn ? [settings.nonAnswerCheckModelArn] : []),
          ...(props.modelSourceArns ?? []),
        ],
      }),
    );
    // With a reranker only: Rerank is the 1 extra action (the reranker model in
    // eu-central-1 is covered by the EU foundation-model grant above). bedrock:Rerank has no resource
    // type, so '*' is its only possible scope.
    if (settings.rerankerModelArn) {
      queryFn.addToRolePolicy(new PolicyStatement({ effect: Effect.ALLOW, actions: ['bedrock:Rerank'], resources: ['*'] }));
    }
    // The hybrid retriever's QueryVectors (with a filter and returnMetadata, which also need
    // GetVectors) on the 1 index, never a wildcard. The query embedding is
    // InvokeModel on the KB's model in eu-west-1, covered by the EU foundation-model grant above.
    queryFn.addToRolePolicy(
      new PolicyStatement({ effect: Effect.ALLOW, actions: ['s3vectors:QueryVectors', 's3vectors:GetVectors'], resources: [vectorIndexArn] }),
    );

    // REST API, with no authorizer. Cost and abuse are bounded by the stage throttle
    // below, the Lambda reserved concurrency and the daily cost cap. In mode `none` confidentiality is
    // not bounded at all - anyone with the URL can read the indexed corpus through answers and
    // citations. In mode `secret-header` the query Lambda refuses a request without the proxy's
    // header before any paid work. Neither mode sets a resource policy, so API Gateway itself
    // admits every request.
    const api = new RestApi(this, 'QueryApi', {
      ...protection.restApi,
      // CloudWatch keys API metrics on ApiName, so the name stays: a rename changes its metrics.
      restApiName: 'rag-query-api-s3-vectors',
      // REGIONAL ends the caller's TLS in eu-west-1, inside the EU. The security policy is set
      // below on the L1 resource.
      endpointTypes: [EndpointType.REGIONAL],
      // Stage throttle sized to the Lambda slots, before the paid Bedrock calls. X-Ray and access logs
      // are on; access logs need the Region's API Gateway CloudWatch role (AWS::ApiGateway::Account).
      deployOptions: {
        stageName: 'prod',
        throttlingRateLimit: STAGE_THROTTLE_RATE,
        throttlingBurstLimit: STAGE_THROTTLE_BURST,
        tracingEnabled: true,
        accessLogDestination: new LogGroupLogDestination(opsLogGroup(this, 'ApiAccessLogs')),
        accessLogFormat: AccessLogFormat.jsonWithStandardFields(),
      },
      cloudWatchRole: true,
    });
    // `RestApiProps` has no security policy prop in this aws-cdk-lib, so the L1 escape hatch sets it.
    // AWS refuses an update from TLS_1_0 to the legacy TLS_1_2, so the enhanced policy with the same
    // TLS 1.2 and 1.3 ciphers is used; an enhanced policy requires an endpoint access mode.
    const cfnApi = api.node.defaultChild as CfnRestApi;
    cfnApi.securityPolicy = 'SecurityPolicy_TLS13_1_2_2021_06';
    cfnApi.endpointAccessMode = 'BASIC';
    // The deployment hash covers methods and resources, not these API properties. Salt it so the
    // stage gets a new deployment when they change.
    api.latestDeployment?.addToLogicalId({ endpointTypes: ['REGIONAL'], securityPolicy: cfnApi.securityPolicy, endpointAccessMode: cfnApi.endpointAccessMode });
    this.api = api;
    this.queryFn = queryFn;
    this.guardrails = guardrails.versions;
    // A stage-throttle 429 gets a contract body with a `kind`, so the chat client shows "busy, try
    // again", not an unknown error. No CORS headers: the intended caller is the Backstage backend.
    api.addGatewayResponse('Throttled', {
      type: ResponseType.THROTTLED,
      statusCode: '429',
      responseHeaders: { 'Retry-After': "'5'" },
      templates: {
        'application/json': JSON.stringify({
          error: 'Ask the docs is busy. Try again in a few seconds.',
          kind: 'request/rate-limited' satisfies (typeof GATEWAY_ERROR_KINDS)[number],
        }),
      },
    });
    // CORS is a read control only; the Lambda repeats this exact policy before it parses or routes
    // a browser request. No configured origin means no OPTIONS route and no direct browser use.
    const cors = settings.allowedOrigins.length ? {
      allowOrigins: [...settings.allowedOrigins],
      allowMethods: ['POST', 'OPTIONS'],
      // x-rag-session-id: the conversation header.
      allowHeaders: [...Cors.DEFAULT_HEADERS, SESSION_HEADER],
    } : undefined;
    const queryResource = cors
      ? api.root.addResource('query', { defaultCorsPreflightOptions: cors })
      : api.root.addResource('query');
    // The request model only describes the body (an MCP gateway builds its tool input from it). There is
    // no request validator: the Lambda owns validation and the error contract.
    const queryRequestModel = api.addModel('QueryRequestModel', {
      contentType: 'application/json',
      schema: {
        type: JsonSchemaType.OBJECT,
        required: ['text'],
        properties: {
          text: { type: JsonSchemaType.STRING, description: 'The question, in plain language.' },
        },
      },
    });
    queryResource.addMethod('POST', new LambdaIntegration(queryFn), {
      authorizationType: AuthorizationType.NONE, // public by owner decision
      requestModels: { 'application/json': queryRequestModel },
      // Documentation only (Lambda proxy integration): AgentCore needs `responses` in the stage export.
      methodResponses: [{ statusCode: '200', responseModels: { 'application/json': Model.EMPTY_MODEL } }],
    });
    // POST /feedback: same Lambda (entry.ts dispatches by resource path). Records an up or down
    // verdict on an answer (by traceId). A feedback failure cannot affect a query.
    const feedbackResource = cors
      ? api.root.addResource('feedback', { defaultCorsPreflightOptions: cors })
      : api.root.addResource('feedback');
    feedbackResource.addMethod('POST', new LambdaIntegration(queryFn), {
      authorizationType: AuthorizationType.NONE,
      methodResponses: [{ statusCode: '200', responseModels: { 'application/json': Model.EMPTY_MODEL } }], // see /query
    });

    const topic = props.opsTopic;
    // API 5xx: our own failures reaching the caller (Bedrock, implementation and Lambda faults surface here).
    opsAlarm(this, 'Api5xxAlarm', {
      topic,
      metric: api.metricServerError({ period: Duration.minutes(5), statistic: 'Sum' }),
      threshold: ERROR_ALARM_THRESHOLD,
      alarmDescription: '/query API returning 5xx errors',
    });
    opsAlarm(this, 'QueryFnErrorsAlarm', {
      topic,
      metric: queryFn.metricErrors({ period: Duration.minutes(5) }),
      threshold: ERROR_ALARM_THRESHOLD,
      alarmDescription: 'Query Lambda erroring',
    });
    // Lambda throttles: the reserved-concurrency cap is shedding load. Stage-throttle 429s are not
    // here: they count in the API's 4XXError.
    opsAlarm(this, 'QueryFnThrottlesAlarm', {
      topic,
      metric: queryFn.metricThrottles({ period: Duration.minutes(5) }),
      threshold: 1,
      alarmDescription: 'Query Lambda hitting its reserved-concurrency cap (Lambda throttles)',
    });
    // p95 duration near the timeout: answers are about to fail as 504s.
    opsAlarm(this, 'QueryFnDurationAlarm', {
      topic,
      metric: queryFn.metricDuration({ period: Duration.minutes(5), statistic: 'p95' }),
      threshold: queryTimeout.toMilliseconds() * DURATION_ALARM_SHARE_OF_TIMEOUT,
      alarmDescription: 'Query Lambda p95 duration approaching the timeout',
    });
  }
}
