# Services

This page lists every cloud service, model and SaaS integration the system uses, with the resources the CDK
stacks declare and the file that declares each one. A developer reads it to find where a resource is built.
An owner on call reads it to find what a name in the AWS console is.

The regional stacks deploy to **`eu-west-1`** (AGENTS.md rule 1). EU inference profiles can route model
calls to other EU Regions, and the optional reranker runs in `eu-central-1`. CloudFront and AWS Budgets are
global services that the regional stacks use.

> **Current-state boundary.** This inventory is read from the current CDK/runtime source. It does
> not prove that any named resource exists in an AWS account. What runs in dev now is in
> [Where it runs](system-map.md#where-it-runs).

## Stacks

| Stack (CFN name) | Built by | Role |
|---|---|---|
| `RagIngestionStack` | `infra/ingestion-stack.ts` | Ingestion - corpus, importers, **S3 Vectors Knowledge Base**, the 2 sync machine definitions (ImportSource, IndexSource), their schedules and the index request queue, shared ops SNS |
| `RagRetrievalStack` | `infra/retrieval-stack.ts` | Answering - `/query` + `/feedback`, cost guard, guardrails, audit, the conversation table, the feedback email |
| `RagDocsStack` | `infra/web-stack.ts` | Published Zensical site (added only by `--context docsStack=true`; needs `site/`) |

---

## AWS services

The services below are numbered so that other pages can point at them. We group them by the task they support:

- **Ingest and index:** Bedrock Knowledge Bases, S3, S3 Vectors, Lambda, Step Functions and Scheduler.
- **Answer questions:** API Gateway, Lambda, DynamoDB, Bedrock Runtime and Guardrails.
- **Operate and protect:** CloudWatch, SNS, SQS, Secrets Manager, Budgets and IAM.
- **Deploy and host:** CloudFormation, STS, CloudFront and the docs stack.

### 1. Amazon Bedrock — Knowledge Bases (the Index)

The system has a classic `VECTOR` Bedrock Knowledge Base backed by Amazon S3 Vectors. We declare every part of it as a native CloudFormation resource, in `infra/constructs/s3-vectors-kb-construct.ts`.

| Logical ID | Resource | Detail |
|---|---|---|
| `VectorBucket` | `AWS::S3Vectors::VectorBucket` (`CfnVectorBucket`) | The S3 Vectors bucket that holds the Index. Deletes only when empty |
| `VectorIndex` | `AWS::S3Vectors::Index` (`CfnIndex`) | `dataType: float32`, `dimension: 1024`, `distanceMetric: cosine`; `nonFilterableMetadataKeys: ['AMAZON_BEDROCK_TEXT','AMAZON_BEDROCK_METADATA','url','title','commit']`. Full-text (BM25) search on `AMAZON_BEDROCK_TEXT`, set by `TextSearchConfig` |
| `TextSearchConfig` | `AwsCustomResource` (CDK-provided Lambda, `installLatestAwsSdk: true`, log group `TextSearchConfigLogs`) | Calls S3 Vectors `UpdateMetadataConfiguration` to add the full-text field on the index. Its role may call only that action, on this index. The CloudFormation handler for this field fails in eu-west-1 |
| `KnowledgeBase` | `AWS::Bedrock::KnowledgeBase` | name **`rag-s3v-kb`**, `type: VECTOR`, `storageConfiguration.type: S3_VECTORS`; embedding model from context `embeddingModelArn`, default Titan Text Embeddings V2 (it cannot change in place: a change replaces the Knowledge Base) |
| `KbRole` | IAM role assumed by `bedrock.amazonaws.com` (scoped by `aws:SourceAccount` and `ArnLike aws:SourceArn` on `knowledge-base/*`) | `s3vectors:` Get/List/Put/Query/DeleteVectors + GetVectorBucket/GetIndex on this bucket+index; `bedrock:InvokeModel` on the embedding model; S3 read on the indexed prefixes only |
| `CorpusDataSource-gitlab` | `AWS::Bedrock::DataSource` | name `rag-s3v-kb-s3-gitlab-sem`, inclusion prefix `gitlab/` |
| `CorpusDataSource-confluence` | `AWS::Bedrock::DataSource` | name `rag-s3v-kb-s3-confluence-sem`, inclusion prefix `confluence/` |

We use 1 data source per prefix, because the classic S3 data source accepts at most 1 inclusion prefix. Both data sources are configured with `dataDeletionPolicy: DELETE` and use `SEMANTIC` chunking (`maxTokens: 512`, `bufferSize: 1`, `breakpointPercentileThreshold: 95`). Chunking cannot change in place after we create a data source. A chunking change must also change the `-sem` name suffix. [ADR-0021](../adr/0021-semantic-chunking-on-both-kb-data-sources.md) holds the reasons.

The system has **no OpenSearch Serverless collection, no Aurora/pgvector and no Pinecone**. S3 Vectors holds the Index, and a deploy needs no OpenSearch and no reranker credential. Hybrid search (keyword plus vector) runs on the S3 Vectors index itself, through `QueryVectors`. The optional Rerank step is a Bedrock API call under the query role, not a separate store or credential. `docs/13_connecting_data_sources.md` states the same.

### 2. Amazon Bedrock — Guardrails

A guardrail is a Bedrock filter that checks text. We use 2 of them, and each does a different job.

The grounding guardrail checks the finished answer against the retrieved sources. It has 1 contextual grounding filter that blocks an answer when its grounding score falls below a threshold of 0.6 in production (the code default is 0.7, and a setting overrides it). It uses the Standard tier through the EU guardrail profile. CloudFormation cannot set the grounding tier, so a custom resource creates the guardrail, updates it with the full policy every time, and deletes it. The system uses this guardrail only after the answer, through `ApplyGuardrail`, and runs 1 grounding check per answer. No retrieval call attaches it in the same call.

The input-output guardrail checks the question and masks personal data in the answer. On the question, it checks for prompt attacks at HIGH strength and for 5 kinds of harmful content with the action BLOCK. Sexual and hate content use HIGH, and violence, insults and misconduct use MEDIUM. On the answer, it masks 6 types of personal data with the action ANONYMIZE. It does not mask names, emails, phones or usernames. It has no grounding filter. The answer generation step sends it in each answer `Converse` call, with only the question as guard content.

A setting chooses the tier of the input-output guardrail: `classic` (the default) or `standard`. The `standard` tier adds the EU guardrail profile to it. The grounding guardrail always uses that profile, so the query role always has `bedrock:ApplyGuardrail` on it in each EU destination Region. Each version description names the tier and a fingerprint of its policy, so a policy change cuts a new version.

| Name | Resources | Detail |
|---|---|---|
| Grounding guardrail | `GroundingGuardrail` (an `AwsCustomResource`, name `rag-grounding-guardrail`) and `GuardrailVersion` (`CfnGuardrailVersion`) | 1 `contextualGroundingPolicyConfig` filter `{ type: 'GROUNDING', threshold: 0.6 in production, 0.7 code default (overridable), action: 'BLOCK', enabled: true }`. Called from `src/implementations/bedrock/guardrails-grounding.ts` |
| Input-output guardrail | `InputOutputGuardrail` (name `rag-input-output-guardrail-s3-vectors`) and `InputOutputGuardrailVersion` | Masking uses `OUTPUT_PII_ENTITIES`. `ConverseGeneration` passes `IO_GUARDRAIL_ID` and `IO_GUARDRAIL_VERSION`. [D-118](../decision-log.md#d-118) and [D-125](../decision-log.md#d-125) give the reasons for the masked types |
| Tier setting | Context `guardrailTier` | `crossRegionConfig` with `eu.guardrail.v1:0` |

Both guardrails live in `infra/constructs/query-guardrails.ts`.

### 3. Amazon Bedrock — Agent Runtime & Runtime APIs

The query Lambda and the sync machines call a small set of Bedrock runtime APIs.

We do not call `RetrieveAndGenerate`, and we do not call the Knowledge Base `Retrieve` API either. Retrieval is the hybrid `QueryVectors` call, which keeps a `$ne` filter on `deprecated` for freshness.

`src/implementations/bedrock/converse-generation.ts` is the only answer path. It calls `Converse` and `Rerank`, and `Converse` carries the input-output guardrail. A follow-up question adds 1 more `Converse` call that rewrites the question, using `NON_ANSWER_CHECK_MODEL_ARN` and otherwise `MODEL_ARN`. `Rerank` runs only when `rerankerModelArn` is set. It uses a client pinned to eu-central-1, because eu-west-1 has no Rerank. The action `bedrock:Rerank` has no resource type, so the query role gets it on `*`, and only when a reranker is set. Each request also makes 1 `InvokeModel` call to embed the question with the Knowledge Base embedding model.

Indexing uses the ingestion job APIs. Bedrock allows 1 active ingestion job across the Knowledge Base. When `StartIngestionJob` fails with a `ConflictException`, a `ServiceQuotaExceededException` or a `ThrottlingException`, we retry it 3 times, 300 s apart. If the start still fails, the `FinaliseResult` step decides the outcome. Before a recovery or a release, the acceptance Lambda and `FinaliseResult` each run 1 complete inspection of the active jobs with `ListIngestionJobs` and the filter `STATUS`. There is no job search by description. When the lock record names a job (`indexJobId`), the acceptance Lambda reads that job with `GetIngestionJob` instead.

| API | Where it is called |
|---|---|
| `ApplyGuardrail`, `Converse` | `src/implementations/bedrock/{guardrails-grounding,bedrock-non-answer-check}.ts` |
| `Converse` and `Rerank` | `src/implementations/bedrock/converse-generation.ts`; `Rerank` region is `RERANK_REGION` in `contracts/runtime-constants.ts` |
| `QueryVectors` (retrieval; D-235) | `src/implementations/s3vectors/hybrid-retrieval.ts` |
| `InvokeModel` (embedding, `EMBEDDING_MODEL_ARN`) | `src/implementations/s3vectors/hybrid-retrieval.ts` |
| `StartIngestionJob`, `GetIngestionJob` | `infra/constructs/index-source-construct.ts` (IndexSource); the retry setting is `INDEX_CAPACITY_RETRY` in `infra/constructs/sync-timing.ts` |
| `ListIngestionJobs` | the acceptance Lambda and `FinaliseResult` (`ingestion/aws/inspection.ts`) |

### 4. Amazon S3

We keep the documents, the state files and the docs site in S3.

| Logical ID | Stack / file | Purpose |
|---|---|---|
| `CorpusBucket` | `RagIngestionStack` (`infra/ingestion-stack.ts`) | The Corpus bucket. `gitlab/` and `confluence/` hold the indexed documents. `ingestion-state/` holds the state files (`<source>/<project or space>.json`). `S3_MANAGED` encryption, `BLOCK_ALL`, `enforceSSL`. Versioned; old versions expire after 30 days. Auto-delete is dev only |
| `SeedCorpus` | RagIngestionStack, conditional | `BucketDeployment` of `sample-corpus/` to `gitlab/meridian/handbook` - dev only, and only while no real GitLab projects are configured |
| `Site/Bucket` | `RagDocsStack` (`infra/constructs/static-site-construct.ts`) | Private origin bucket for the docs site |

### 5. Amazon S3 Vectors

S3 Vectors is the vector database of the system, and §1 lists its resources. The query Lambda calls `QueryVectors` on the index directly. Each call sends the question vector together with a full-text search on the text field, and S3 Vectors fuses the 2 result lists with RRF. The call filters out `deprecated` pages. While the full-text field is `BUILDING`, the call runs with vectors only, and the audit record says `hybridFallback: true`.

Before a production deploy, `deploy:review` reads the index mode with the SDK (`GetIndex`). It refuses a production index that is not `ENHANCED`.

| Item | Where |
|---|---|
| `CfnVectorBucket` and `CfnIndex` | `infra/constructs/s3-vectors-kb-construct.ts` |
| `QueryVectors` on `AMAZON_BEDROCK_TEXT` | `src/implementations/s3vectors/hybrid-retrieval.ts` |
| `indexModeVerdict` | `scripts/deploy-production.ts` |

### 6. Amazon DynamoDB

We use 3 tables, all `PAY_PER_REQUEST`. Each has the partition key `pk` (string), except `ConversationTable`, which uses `sessionId`.

| Logical ID | Stack / file | Purpose |
|---|---|---|
| `FreshnessTable` (SystemStateTable) | `RagIngestionStack`, imported by `RagRetrievalStack` | 1 item per key: `lock#<source>`, `source#<source>`, `content-pause`, `spend-stop`, `count#<date>`. Only counters get a `ttl` (2 days). Production has point-in-time recovery ([ADR-0024](../adr/0024-three-dynamodb-tables.md)) |
| `FeedbackTable` | `RagRetrievalStack` only | One item per answer (`pk = traceId`) for `/feedback` verdicts, harvested into the Evaluation set. An item can hold an optional `category` on a thumbs-down. `ttl` expires it ([retention](data-flow-inventory.md), `src/implementations/dynamo/dynamo-feedback.ts`). A `NEW_AND_OLD_IMAGES` stream feeds the Pipe `FeedbackNotify` |
| `ConversationTable` | `RagRetrievalStack` only | Follow-ups: 1 item per session (`sessionId`), the last 6 turns (setting `conversationWindowTurns`), with a `ttl` ([retention](data-flow-inventory.md), `src/implementations/dynamo/dynamo-conversation-store.ts`). The query role has only `GetItem` and `PutItem` on it. No point-in-time recovery |

### 7. AWS Lambda

We run the query API, the importers, the sync helpers and a few opt-in or CDK-provided functions on Lambda. The 2 importers are 2 `SourceImportConstruct`s with the ids `GitLabImport` and `ConfluenceImport`, and each builds its Lambda with `addImportLambda` (`infra/constructs/import-lambda.ts`). The construct ids, and so the logical IDs, of the Lambdas, log groups and alarms carry the `Import` and `Index` names.

| Logical ID | Runtime | File | Purpose |
|---|---|---|---|
| `QueryApi/QueryFn` | `NODEJS_24_X`, 25 s, 512 MB, reserved concurrency 20 | `infra/constructs/query-api-construct.ts` → `src/implementations/serving/entry.ts` | The composed app: `/query` + `/feedback`; its application deadline reserves 4 seconds for auditing. |
| `CostControl/BudgetWatcher` | `NODEJS_24_X`, 30 s | `infra/constructs/cost-control-construct.ts` → `infra/lambdas/budget-watcher/index.ts` | Validated Budgets notification → writes the Spend stop item |
| `GitLabImport/Fn` | `NODEJS_24_X`, 15 min (`SYNC_TIMING.importerLambdaTimeout`), 512 MB, reserved concurrency from `sourceImport.gitlab.concurrency` (default 1) | `infra/constructs/source-import-construct.ts` (`SourceImportConstruct`, source `gitlab`) → `ingestion/handlers/gitlab-import.ts` | GitLab importer (the construct id is `Fn`), invoked by each project child of ImportSource (`ImportBatch`, `ingestion/core/scope-worker.ts`). Saves the state file after every batch of 25 documents and returns `more`, `retry`, `complete` or `failed` |
| `ConfluenceImport/Fn` | `NODEJS_24_X`, 15 min, 512 MB, reserved concurrency from `sourceImport.confluence.concurrency` (default 1) | `infra/constructs/source-import-construct.ts` (source `confluence`) → `ingestion/handlers/confluence-import.ts` | Confluence page importer, invoked the same way when spaces are configured |
| `GitLabImport/Cleanup/Fn`, `ConfluenceImport/Cleanup/Fn` | `NODEJS_24_X`, 15 min, 512 MB | `infra/constructs/cleanup-source-construct.ts` → `ingestion/handlers/cleanup-removed-content.ts` | `CleanupRemovedContent`: removes the documents and the state file of projects and spaces that are not configured for import, by prefix. Returns `done` or `more`, and `deferred`: the number of removed scopes skipped because another call holds a live owner mark. No round cap |
| `IndexSource/Consumer` | `NODEJS_24_X`, 30 s | `infra/constructs/index-source-construct.ts` → `ingestion/handlers/index-consumer.ts` | Reads 1 index request from SQS (batch 1) and starts the IndexSource run `<source>-<import id>` |
| `IndexSource/AcceptFn`, `IndexSource/FinaliseFn` | `NODEJS_24_X`, 30 s | `infra/constructs/index-source-construct.ts` → `ingestion/handlers/accept-index-request.ts`, `ingestion/handlers/finalise-index.ts` | `AcceptFn` (acceptance Lambda): `acquireImport` takes the source lock for ImportSource; `acceptIndexRequest` checks the 5-key request and moves the lock to `index#<name>`. `FinaliseFn` (`FinaliseResult`): every final index outcome, and the commit with the lock delete in 1 transaction |
| `EvaluationSchedule/Runner` | `NODEJS_24_X`, 15 min | `infra/constructs/evaluation-schedule-construct.ts` → `infra/lambdas/eval-runner/index.ts` | Opt-in (context `evalSchedule`): runs the Evaluation set through `/query` and reads the audit records |
| `SeedCorpus` / `Site/Deploy` handlers | CDK-provided | `aws-s3-deployment` | Asset uploads |
| `AwsCustomResource` provider | CDK-provided | `infra/constructs/invocation-logging-construct.ts` (`aws-cdk-lib/custom-resources`) | Opt-in (context `invocationLogging=on`): calls `PutModelInvocationLoggingConfiguration` |
| `AwsCustomResource` provider (`TextSearchConfig`) | CDK-provided | `infra/constructs/s3-vectors-kb-construct.ts` | Always: calls S3 Vectors `UpdateMetadataConfiguration` to turn on full-text search on the index |
| `AwsCustomResource` provider (`GroundingGuardrail`) | CDK-provided | `infra/constructs/query-guardrails.ts` | Always: writes the grounding guardrail with its Standard tier, because CloudFormation cannot set the tier |

### 8. Amazon API Gateway (REST)

The query Lambda sits behind 1 `RestApi` with 2 routes, `POST /query` and `POST /feedback`. There is no `GET` method. Throttling allows 3 requests per second steady and 10 in a burst, which stays below the 20 Lambda slots.

CORS is off by default. When `allowedOrigins` contains exact HTTP(S) origins, API Gateway exposes a CORS OPTIONS route, and the Lambda independently enforces the same origin list. The OPTIONS route allows the header that carries the session id for follow-up questions, and wildcard origins are rejected.

In the default mode `none`, the API has no access control. This is an owner-accepted risk. There is no resource policy, no IP allowlist, no Cognito, no authorizer and no WAF, and every method uses `AuthorizationType.NONE`. Backstage is the intended route, not an enforced boundary. The optional `apiProtection` mode `secret-header` adds a check in the Lambda, not in API Gateway. A request without the right shared-secret header gets 403 `request/forbidden`.

| Item | Value |
|---|---|
| Construct | `QueryApi/QueryApi` in `infra/constructs/query-api-construct.ts` |
| REST API name and stage | `rag-query-api-s3-vectors`, stage `prod` |
| Session header allowed on OPTIONS | `x-rag-session-id` |
| Secret header | `x-rag-shared-secret` |
| Access decisions | [ADR-0019](../adr/0019-public-unauthenticated-query-api-no-ip-allowlist.md), [ADR-0020](../adr/0020-api-protection-modes-none-and-secret-header.md) |

### 9. Amazon CloudWatch Logs

Logs hold the audit trail, the operational logs of every Lambda and sync machine, and the Knowledge Base ingestion logs.

`RagRetrievalStack` owns the audit sink. Every Lambda and both sync machines get an explicit log group with 1 month of retention. The Knowledge Base delivers its application logs to a log group, and a metric filter on that group counts the documents that failed to ingest. Opt-in Bedrock model invocation logging writes to its own log group, which has its own KMS key and a data-protection policy that masks personal data on read. A Bedrock delivery role writes to that group. [Retention](data-flow-inventory.md) of the audit and operational logs is on the data-flow inventory page.

| Item | Names and files |
|---|---|
| Audit sink | `/rag/audit-retrieval`, written by `src/implementations/cloudwatch/cloudwatch-audit-log.ts` |
| Operational groups | `ONE_MONTH` groups from `opsLogGroup()` in `infra/constructs/log-retention.ts`, in place of the deprecated `logRetention` property |
| Knowledge Base log delivery (vended) | `KbLogs` (log group), `KbLogSource` (`CfnDeliverySource`, `logType: APPLICATION_LOGS`, named `<stackName>-kb-logs`), `KbLogDest` (`CfnDeliveryDestination`) and `KbLogDelivery` (`CfnDelivery`), in `infra/constructs/s3-vectors-kb-construct.ts` |
| Ingestion failure metric | `KbIngestionFailures` (`MetricFilter` on `$.event.resource_statistics.number_of_resources_failed`), namespace `RagIngestion`, metric `KbDocumentIngestionFailures` |
| Invocation logging (context `invocationLogging=on`) | log group `/rag/bedrock-invocations`, in `infra/constructs/invocation-logging-construct.ts` |

### 10. Amazon CloudWatch (alarms)

Alarms tell the Owner when a sync, an answer path or the cost guard needs attention. We build each alarm with `opsAlarm()` (`infra/constructs/ops-alarm.ts`) and wire it to the ops SNS topic on both ALARM and OK. The ids below are the logical ids that `tests/architecture/alarm-names.architecture.test.ts` pins.

- `RagIngestionStack` (18): `S3VectorsKbKbIngestionFailureAlarm`; per importer, `GitLabImportErrorsAlarm`,
  `GitLabImportDurationAlarm`, `GitLabImportHeldBackAlarm`, `GitLabImportStaleProjectAlarm` and the 4
  `ConfluenceImport...` twins; per sync machine, `ImportSource` and `IndexSource` with
  `TimedOutExecutionsAlarm` (for ImportSource: the 12 h timeout) and `AbortedExecutionsAlarm`;
  `ImportSourceScheduleDlqAlarm`; `IndexSourceDlqAlarm`, `IndexSourceQueueAgeAlarm`;
  `IndexSourceSourceFreshnessAlarmgitlab` and `IndexSourceSourceFreshnessAlarmconfluence`.
- `RagRetrievalStack` (14): `QueryApiApi5xxAlarm`, `QueryApiQueryFnErrorsAlarm`, `QueryApiQueryFnThrottlesAlarm`,
  `QueryApiQueryFnDurationAlarm` (p95 > 80 % of the 25 s timeout), `ObservabilityBedrockThrottlesAlarm`,
  `ObservabilityRefusalRateAlarm`, `ObservabilityAuditDeliveryFailedAlarm`, `CostControlBudgetWatcherErrorsAlarm`,
  `CostControlSpendStopSetAlarm`, `FeedbackNotifyDlqAlarm` (`FeedbackNotifyDlq` visible messages >= 1 in 5 min,
  `infra/constructs/feedback-notify-construct.ts`) and the 4 alarms below.

No alarm covers a failed ImportSource or IndexSource run. A failed run sends its own email.

These alarms fire on the first event:

- `ObservabilityCapReachedAlarm`, `ObservabilityPermanentRetrievalErrorsAlarm` and `ObservabilityGroundingUnavailableAlarm`
  (`infra/constructs/observability-construct.ts`): metric filters on `/rag/audit-retrieval` for `errorKind`
  `cost/over-cap`, `retrieval/permanent` and `grounding/backend-unavailable`, Sum >= 1 in 5 min.
- `CostControlBudgetWatcherUnrecognisedAlarm` (`infra/constructs/cost-control-construct.ts`): the Budget watcher got a
  delivery it cannot read as a Budgets message (`RAG_BUDGET_WATCHER_UNRECOGNISED`).

- Each importer has alarms on log events (`addLogEventAlarms` in `infra/constructs/import-lambda.ts`, through `logEventAlarm` in
`ops-alarm.ts`). One covers an excluded document (`RAG_INGEST_HELD_BACK`) and one covers an unreadable project or space
(`RAG_INGEST_PROJECT_STALE`). From `addImportLambda`, `GitLabImportDurationAlarm` and `ConfluenceImportDurationAlarm` watch the `Duration` Maximum at 840 s, which is above the worker stop point at
780 s and below the 900 s timeout.

### 11. Amazon SNS

We use 2 topics. One carries operational alerts, and one carries Budgets notifications to the Budget watcher.

| Logical ID | File | Purpose |
|---|---|---|
| `OpsAlerts` | `infra/ingestion-stack.ts` (display name `rag-ops-alerts`) | One ops topic for both stacks. Context `opsAlertEmail` creates an email subscription; AWS email confirmation is still required. The checked-in production value is non-routable. The Pipe `FeedbackNotify` also publishes thumbs-down emails here (1 per report; the body has `"report": "thumbs-down"`). |
| `CostControl/BudgetAlarmTopic` | `infra/constructs/cost-control-construct.ts` | Budgets → Budget watcher; resource policy allows `budgets.amazonaws.com` to publish |

### 12. Amazon SQS

Queues carry index requests between the import and index machines. The sync machines invoke the importers synchronously, so the importers have no dead-letter queue (DLQ).

The sources share 1 index request queue. It is a Standard queue with 14 days of retention, SSL enforced and batch size 1. A request that fails 5 receives goes to a DLQ that keeps messages for 14 days. An alarm fires on that DLQ, and another fires when the oldest request waits over 1 h.

The sync schedules share a DLQ with its own alarm. The feedback email has a DLQ too. It keeps messages 14 days, uses SQS-managed encryption and enforces SSL. It gets only the stream position of a record that failed 3 tries or was over 1 hour old, and no item data.

| Queue | Names and files |
|---|---|
| Index request queue | `IndexSource/Requests`; DLQ `IndexSource/Dlq` with `IndexSourceDlqAlarm`; `IndexSourceQueueAgeAlarm`; all in `infra/constructs/index-source-construct.ts` |
| Schedule DLQ | `ImportSource/ScheduleDlq` with `ImportSourceScheduleDlqAlarm`, in `infra/constructs/import-source-construct.ts` |
| Feedback email DLQ | `FeedbackNotifyDlq` (`FeedbackNotify/Dlq`), in `infra/constructs/feedback-notify-construct.ts` |

### 13. Amazon EventBridge Scheduler

Each source has its own schedule, and 1 EventBridge Pipe turns thumbs-down feedback into an email.

Each schedule starts 1 ImportSource execution twice a day in UTC, with the input `{"source":"<name>"}`. The flexible window is off. A failed start retries 2 times within 1 h and then goes to the DLQ. The schedules stay off until the setting `syncSchedulesEnabled` is `true`, and with `sourceMock=true` that setting fails synth. The schedule role is trusted only for this account. It can start ImportSource and send to the DLQ, and nothing else. It exists when at least 1 GitLab project or Confluence space is configured. The sync uses no EventBridge rule, because AWS calls scheduled rules a legacy feature. The opt-in eval schedule uses 1 EventBridge `Rule`.

The Pipe reads the `FeedbackTable` stream from `LATEST`, in batches of 1, with 2 retries and a maximum record age of 3600 s. It passes only records with `NewImage.verdict = down`. An input template copies 4 fields into 1 JSON message and sends it to `OpsAlerts`. The Pipe role is trusted only for this account. It can read that stream, publish to `OpsAlerts` and send to the DLQ, and nothing else. The Pipe writes errors at level `ERROR`, without the record, to its own log group.

| Item | Names and files |
|---|---|
| Sync schedules | `ImportSource/Schedule-gitlab` and `ImportSource/Schedule-confluence` (`CfnSchedule`); times are in [the ingestion path](architecture.md#the-ingestion-path-end-to-end) |
| Schedule role | `ImportSource/ScheduleRole` |
| Eval schedule | context `evalSchedule`, in `infra/constructs/evaluation-schedule-construct.ts` |
| Feedback Pipe | `FeedbackNotify` (`AWS::Pipes::Pipe`, D-270); role `FeedbackNotify/PipeRole` |

### 14. AWS Step Functions

Two reusable **Standard** state machine definitions run the sync, ImportSource and IndexSource. We chose Standard because the 5-minute cap of Express is too short for ingestion-job polling. Both write `ERROR`-level execution logs. The CDK construct ids and the AWS state machine names are `ImportSource` and `IndexSource`, and we create them only when at least 1 GitLab project or Confluence space is configured. [ADR-0022](../adr/0022-queue-driven-ingestion-after-each-source-export.md) holds the design.

ImportSource runs each source as its own execution, with no barrier between sources. The machine acquires ownership of the source (`AcquireImport`), imports every project or space as its own Standard child in a Distributed Map, removes content of projects and spaces that are not configured, and then sends 1 index request to SQS. Its timeout is 12 h, which is a safety limit.

An import is unsafe in 4 cases: a child call may still write, cleanup had to skip a removed project or space, a Map Run failed, or cleanup returned an error. After an unsafe import, the machine marks the record as draining and waits 960 s. Then it releases the lock, sends the failure email and ends in the Fail state `ImportFailed`. Any other failure goes to `Release` at once. If marking the record as draining fails, the run keeps ownership and sends the email.

IndexSource runs once per index request, started by the consumer Lambda. The machine accepts the request, starts the ingestion job with a deterministic `ClientToken`, and records the job id on the source lock with a native DynamoDB update. Then it polls the job every 60 s, with no renewal. The `FinaliseResult` state invokes the finalise Lambda. That Lambda writes the last complete sync and removes the source lock in 1 transaction, and then publishes the freshness metric on a best-effort basis. The machine ends in `Done`, or in `Notify` and the Fail state `Failed` with the error `IndexFailed`. Its timeout is 24 h, which is a safety limit. The job record is the only DynamoDB write of IndexSource, and ImportSource writes in `MarkDraining` and `Release`.

A redrive resets the machine timeout. A managed policy therefore denies `states:RedriveExecution` on both machines' executions and on the Map children, and the deployer attaches it to the Owner's roles.

We added 1 IAM policy resource that goes beyond "no new infrastructure": it allows `states:DescribeExecution` only on the 2 machines' executions, for the acceptance Lambda. The owner accepted this deviation. It runs in dev on the source mock, and its live acceptance checks passed in dev ([where it runs](system-map.md#where-it-runs)).

| Item | Names and files |
|---|---|
| ImportSource | `ImportSource/Machine` in `infra/constructs/import-source-construct.ts`, 15 states: `SelectSource` → `AcquireImport` → `Acquired?` (or `Skipped`) → `ImportProjectsOrSpaces` → `CleanupRemovedContent` → `ImportResult?` → `SendIndexRequest` → `RequestSent` |
| ImportSource, unsafe path | `MarkDraining` → `DrainBeforeRelease` → `Release` and `NotifyFailure` → `ImportFailed` |
| ImportSource child | 5 states, in `infra/constructs/import-batch-steps.ts` |
| IndexSource | `IndexSource/Machine` in `infra/constructs/index-source-construct.ts`, 10 states: `AcceptIndexRequest` → `StartIngestionJob` → `RecordIndexJob` → `WaitJob` / `GetJob` → `Finished?` → `FinaliseResult` → `Done`, or `Notify` and `Failed` |
| Redrive deny policy | `SyncNoRedrive`, in `infra/ingestion-stack.ts` |
| Ownership inspection policy | `IndexSourceOwnershipInspection` (D-265) |

### 15. AWS Secrets Manager

Secrets Manager holds the source tokens and, in one access mode, the shared API secret. CDK creates `GitlabToken` and `ConfluenceToken` in `RagIngestionStack` with random placeholder values, and an operator fills them with `put-secret-value` after the deploy. Rotation is manual.

`ProxySecret` exists in `RagRetrievalStack` only in `apiProtection` mode `secret-header`, and CDK generates its value. The query Lambda reads it once per cold start through the Parameters and Secrets Lambda Extension. After a rotation, warm Lambdas keep the old value until they recycle.

| Item | Where |
|---|---|
| `GitlabToken`, `ConfluenceToken` | `infra/ingestion-stack.ts`; rotation in `docs/13_connecting_data_sources.md` |
| `ProxySecret` reader | `src/implementations/secrets/extension-secret.ts` |

### 16. AWS Budgets

Two budgets watch the monthly and the daily cost, and Cost Anomaly Detection watches for sudden spend. The monthly budget is the money backstop: when actual spend passes 100 % of its limit, the notification goes to the budget SNS topic, then to the Budget watcher Lambda, which writes the Spend stop item in DynamoDB. The default limit is **84 USD**. The actual spend above 50 % and 80 % and the forecasted spend above 100 % go to OpsAlerts.

The daily budget has a default limit of **20 USD**. When actual spend passes 100 % of it, the alert goes to OpsAlerts only. It alerts and never sets the Spend stop.

For Cost Anomaly Detection, the monitor watches AWS services, or the project tag in a management account. A setting can reuse an existing monitor instead. The subscription sends each anomaly of 10 USD or more to OpsAlerts at once.

Both budgets are scoped to this project, not to the account. They carry a cost filter on the tag `project=rag-system`, and the stamp that applies the tag covers every resource in every stack. The filter is fixed in code, and no context key turns it off. Without it, the budget would tie the Spend stop to every other project in the account. Two architecture tests assert the filter: one on both budgets, and one on the 2 stacks.

> **The filter depends on a manual Billing-console step, and it fails *silently*.** You must
> **activate `project` as a cost-allocation tag** (**Billing → Cost allocation tags → User-defined**). Until you
> do, the filter matches **no spend at all**. As a result the budget never reaches 100 %, the Budget
> watcher never fires, and the money backstop is **inert rather than wrong-but-loud**. Activation
> applies only to usage recorded *after* you switch it on. It does not backfill. It can take up
> to **48 h** to take effect (24 h to appear, then 24 h to activate). Verify with a tag-scoped Cost Explorer query before relying on the
> Budget watcher.

| Item | Names and files |
|---|---|
| Monthly budget | `CostControl/MonthlyBudget` (`CfnBudget`), `budgetType: COST`, `timeUnit: MONTHLY`, context `monthlyBudgetUsd`, `DEFAULT_MONTHLY_BUDGET_USD`; production value in `DEPLOYER.md`, "The file, filled" |
| Daily budget | `CostControl/DailyBudget`, `timeUnit: DAILY`, context `dailyBudgetUsd` |
| Anomaly detection | `CostControl/AnomalyMonitor` (`CfnAnomalyMonitor`), context `anomalyMonitorArn`; `CostControl/AnomalySubscription` (`CfnAnomalySubscription`, `IMMEDIATE`) |
| Notification | `ACTUAL > 100 %` |
| Tag filter | `costFilters: { TagKeyValue: ['user:project$rag-system'] }`, the AWS Budgets grammar `user:<TagKey>$<TagValue>`, built from `COST_TAG_KEY`, `COST_TAG_VALUE` and `COST_TAG_FILTER` in `infra/config.ts` |
| Tag stamp | `Tags.of(app).add(COST_TAG_KEY, COST_TAG_VALUE)` in `buildApp()` (`infra/app.ts`) |
| Tests | `tests/architecture/cost-controls.architecture.test.ts`, `tests/architecture/wiring.architecture.test.ts` |
| Source and procedure | `infra/constructs/cost-control-construct.ts`; [ADR-0018](../adr/0018-scope-the-daily-budget-to-this-projects-cost-allocation-tag.md); `docs/deploy-dev-from-a-laptop.md` Step 14 |

### 17. Amazon CloudFront + AWS Certificate-free default domain

CloudFront serves the docs site, and only `RagDocsStack` uses it. The distribution reads the private bucket through origin access control (OAC), with no public bucket and no OAI. Viewers are redirected to HTTPS, and the default root object is `index.html`. Each deploy uploads the site and invalidates `/*`, and the distribution domain is a stack output.

| Item | Names and files |
|---|---|
| Distribution | `Site/Distribution` with `S3BucketOrigin.withOriginAccessControl(bucket)`, `REDIRECT_TO_HTTPS`, `defaultRootObject: index.html`, in `infra/constructs/static-site-construct.ts` |
| Upload and invalidation | `Site/Deploy` |
| Output | `Site/Url` |

### 18. AWS IAM

The stacks use roles and inline policies throughout. The code documents the notable scoping decisions in-file.

- The Knowledge Base service role trust has a condition on the source account and a condition on the Knowledge Base ARN pattern, a guard against the confused deputy problem.
- `iam:PassRole` has a condition that the role is passed only to `bedrock.amazonaws.com`.
- S3 grants are per prefix. Each importer gets only its own state files.
- The query role may read the content pause, the source records and the Spend stop, and may update only the question counters.
- The Budget watcher may put only the Spend stop item.
- The Pipe role has no grant on the system state table, so it cannot touch the Spend stop or the question counter.
- The query role has `dynamodb:GetItem` and `dynamodb:PutItem` on `ConversationTable` only.
- The query role has `s3vectors:QueryVectors` and `s3vectors:GetVectors` on the 1 index ARN, never a wildcard, and only when hybrid search runs.
- The `TextSearchConfig` custom resource may call only `s3vectors:UpdateMetadataConfiguration`, on that index.

| Item | Names and files |
|---|---|
| Knowledge Base trust | `aws:SourceAccount`, and `ArnLike aws:SourceArn` on `knowledge-base/*` |
| Pass role | `iam:PassedToService = bedrock.amazonaws.com` |
| S3 prefixes | `gitlab/*`, `confluence/*`; state files `ingestion-state/gitlab/*` and `ingestion-state/confluence/*` (`objectKeyPatterns` in `SOURCE_IMPORTS`, `infra/constructs/source-import-construct.ts`) |
| Query role items | `content-pause`, `source#<source>`, `spend-stop`, `count#*` |
| Budget watcher item | `spend-stop` |
| Conversation table | `ConversationTable` |

### 19. AWS CloudFormation / CDK

`cdk.json` runs `pnpm exec tsx infra/app.ts`. A `cdk bootstrap` of the account is a documented prerequisite: it creates the bootstrap S3 bucket, the ECR repository and the SSM version parameter in the account. No custom resource declares a Knowledge Base. Production safety comes from `--context env=prod`, which sets `RemovalPolicy.RETAIN` and stack `terminationProtection`.

| Item | Where |
|---|---|
| Bootstrap | `docs/deploy-dev-from-a-laptop.md` Step 8 |
| Knowledge Base rule | AGENTS.md rule 12 |

### 20. AWS STS (tooling only)

`scripts/deploy-dev.sh` calls `aws sts get-caller-identity` to fail early on unresolvable credentials. STS is not a runtime dependency.

### 21. Amazon Bedrock AgentCore Evaluations (offline, opt-in)

An evaluator can score a run offline on a laptop with `pnpm run eval:score --judge agentcore`. The script calls `Evaluate` with 4 built-in Eval judges for each answered case, and it reads the run's observations document. The built-in judges are in `eval/agentcore-judges.ts`. No stack deploys anything for it, and it is not a runtime dependency.

### 22. Amazon Bedrock AgentCore Gateway (dev only, opt-in)

In dev, a test MCP gateway lets an AI coding tool ask questions. It sits in front of the question endpoint, offers 1 tool, and lets every caller in without sign-in. Only dev builds it on request; a production build with it fails, and the company's own gateway replaces it.

| What | Exact name |
|---|---|
| Construct | `McpGatewayConstruct` in `infra/constructs/mcp-gateway-construct.ts` |
| Turn it on | `--context mcpGateway=true` |
| Tool | `ask_the_docs`, an API Gateway target for `POST /query` |
| Stack output | `GatewayUrl`, the MCP endpoint |
| Decision | [D-207](../decision-log.md#d-207) |

---

## Models

The system uses 3 model roles: an embedding model, an optional reranker and a generation model. The table lists the exact identifiers.

| Identifier (exact string as found) | Role | Where |
|---|---|---|
| `amazon.titan-embed-text-v2:0` | **Embedding** for the S3 Vectors Knowledge Base, the default. Context `embeddingModelArn` replaces it (`parseEmbeddingModelArn` accepts only an eu-west-1 foundation-model ARN) and replaces the Knowledge Base. Dimension 1024. The query Lambda embeds with the same model (`EMBEDDING_MODEL_ARN`) | `infra/constructs/s3-vectors-kb-construct.ts` |
| *(context `rerankerModelArn`, no default)* | **Reranker**, only when set. A foundation-model ARN in eu-central-1 | `src/implementations/bedrock/converse-generation.ts`, `infra/model-region-check.ts` |
| `eu.anthropic.claude-haiku-4-5-20251001-v1:0` | **Generation.** The dev default `MODEL_PROFILE_ID`; `MODEL_ARN` overrides it (AGENTS.md rule 2). The deploy helper passes it as `--context modelArn`. `RagRetrievalStack` copies it into a tagged profile, so spend carries `project=rag-system` ([D-107](../decision-log.md#d-107)). It runs `Converse`, the Non-answer check and the rewrite | `scripts/deploy-dev.sh` |

No reranking model is used unless `rerankerModelArn` is set. The accuracy levers in code are hybrid search, the `deprecated` metadata filter and `numberOfResults`. Hybrid search is the only retriever (D-235).

> Strings such as `arn:aws:bedrock:eu-west-1::inference-profile/eu.anthropic.claude-haiku`,
> `eu.test`, `eu.x` and `eu.test-model` appear in `src/implementations/bedrock/*.test.ts`. These are **test
> doubles**, not real model identifiers - do not treat them as configuration.

---

## Third-party / SaaS integrations

The system talks to 2 source systems, to Backstage as the host of the chat, and to Google Fonts at build time. The table lists the credentials each one needs.

| Integration | Purpose | Credentials |
|---|---|---|
| **GitLab** (gitlab.com or self-managed via `gitlabBaseUrl`) | Twice-daily import of employee-readable Markdown into `gitlab/`, SHA-gated idempotent writes. When a document leaves the source, the importer deletes its object and its metadata file. Client on the built-in `fetch` (`ingestion/sources/gitlab-client.ts`) | Group or project access token (bot user), scope `read_api` (`read_repository` cannot call `/projects` or `/repository/tree`), in the Secrets Manager secret `GitlabToken`; the Lambda reads `GITLAB_TOKEN_SECRET_ARN` |
| **Atlassian Confluence Cloud** | Twice-daily import of allowlisted spaces: pages as rendered HTML → `confluence/` (indexed) | Basic auth JSON `{"email","token"}` in the Secrets Manager secret `ConfluenceToken`; the Lambda reads `CONFLUENCE_SECRET_ARN` |
| **Backstage** | Hosts 2 plugins. `@internal/plugin-rag` (frontend): the "Ask the docs" widget. `@internal/plugin-rag-backend` (backend): needs a Backstage sign-in, then forwards to the RAG API with a hashed `x-rag-user` and, for a follow-up, `x-rag-session-id`. The API does not enforce this route | Host `app-config.yaml`: `rag.apiBaseUrl` (the `QueryApiEndpoint` output, required), `rag.timeoutMs` (optional, 35000), `rag.sharedSecret` (optional, a Backstage secret; sent as `x-rag-shared-secret` for the API's secret-header mode). See the plugin README |
| **Google Fonts** (build time only) | `scripts/vendor-fonts.mjs` fetches the css2 stylesheet and the woff2 files once and vendors them into `docs/stylesheets/fonts/`. The published site makes **no** runtime request to Google | none |

---

## CI/CD and docs hosting

We deploy with scripts, and the CI pipeline for production is defined but has not run. The docs site is built from `docs/` and hosted in our own account.

- **CI:** GitLab CI is defined but has not run. The stages, jobs and checks are in [`ci-pipeline.md`](../ci-pipeline.md).
- **Deploy to dev:** the script resolves the model ARN live from Bedrock, diffs by default, checks the account read-only with `--checks`, and deploys with `--deploy`.
- **Deploy to production:** 3 steps run in CI only: validate, review and production deploy.
- **Quick check and Evaluation:** a quick check script needs `RAG_BASE_URL`, and a live evaluation script runs the Evaluation set.
- **Docs hosting:** Zensical builds `docs/` into `site/`, and `RagDocsStack` publishes it to a private S3 bucket behind CloudFront OAC. We vendor Mermaid and the fonts, so the site works offline and behind a firewall. We use no GitLab Pages, no GitHub Pages and no external docs SaaS.
- **App hosting:** none. The chat runs only inside Backstage.

| Item | Names and files |
|---|---|
| CI definition | `.gitlab-ci.yml` |
| Dev deploy | `scripts/deploy-dev.sh` |
| Production deploy | `pnpm run deploy:validate`, `deploy:review` and `deploy:production` (`scripts/deploy-production.ts`) |
| Quick check | `scripts/quick-check.mjs` (`pnpm run quick-check`) |
| Live evaluation | `eval/run_live_eval.mjs` (`pnpm run eval:live`) |

---

## Secrets & configuration

This section lists names only. We reproduce no values, tokens, ARNs or account identifiers here, and none belong in this repo. Tokens go **only** into Secrets Manager, and deploy-time context is for non-secret configuration (`docs/13_connecting_data_sources.md`).

**Secrets Manager (logical IDs; source tokens are populated post-deploy)**
`GitlabToken`, `ConfluenceToken` - one pair, in `RagIngestionStack`.
`ProxySecret` (`RagRetrievalStack`, mode `secret-header` only) - generated by CDK, not empty.

**SSM Parameter Store** - not used by the application. The Spend stop item lives in DynamoDB, not SSM
(ADR-0007, noted in `infra/lambdas/budget-watcher/index.ts`). CDK bootstrap creates its own
version parameter, which is infrastructure, not app config.

**CDK context keys** (`--context k=v`, re-supplied on every deploy; parsed in `infra/config.ts`)
`env`, `modelArn`, `nonAnswerCheckModelArn`, `dailyCap`, `groundingThreshold`, `gitlabProjects`,
`gitlabBaseUrl`, `confluenceSpaces`, `confluenceBaseUrl`, `numberOfResults`, `suppressDeprecated`,
`generationMaxTokens`, `generationTemperature`,
`allowedOrigins`, `indexWarnAfterHours`, `opsAlertEmail`, `apiProtection` (`none` or `secret-header`),
`nonAnswerCheck`, `rerankerModelArn`, `guardrailTier`, `embeddingModelArn`,
`monthlyBudgetUsd`, `dailyBudgetUsd`, `organizationManagementAccount`, `anomalyMonitorArn`,
`evalSchedule`, `invocationLogging` (`on` or `off`), `docsStack`, `sourceImport`, `syncSchedulesEnabled`,
`mcpGateway` (dev only), and the dev mock keys `sourceMock`, `sourceMockLatencyMs`, `sourceMockRetryAfterSeconds`,
`sourceMockSlowGitlab`, and the query keys `conversationWindowTurns`, `rerankCandidates` and `passagesToModel`. The query keys are the `context` fields in `contracts/query-settings.ts`; the others are `grep -rn tryGetContext infra`.

**Query Lambda environment**: the full list, with defaults, readers and context keys, is
`contracts/query-settings.ts` ([D-104](../decision-log.md#d-104)). `infra/retrieval-stack.ts` parses the context with it,
`infra/constructs/query-api-construct.ts` writes the variables with it, and `src/compose.ts` reads them with it.

| Required at cold start | Optional |
|---|---|
| `SYSTEM_STATE_TABLE_NAME`, `DAILY_CAP`, `INDEX_WARN_AFTER_HOURS`, `CONVERSATION_WINDOW_TURNS`, `GUARDRAIL_ID`, `GUARDRAIL_VERSION`, `IO_GUARDRAIL_ID`, `IO_GUARDRAIL_VERSION`, `AUDIT_LOG_GROUP`, `AUDIT_LOG_STREAM`, `FEEDBACK_TABLE_NAME`, `CONVERSATION_TABLE_NAME`, `VECTOR_INDEX_ARN`, `EMBEDDING_MODEL_ARN`, `MODEL_ARN` (`required-at-cold-start`: synth runs without it, a cold start fails) | `FRESHNESS_REQUIRED_SOURCES` (empty = no source, D-206), `TRUSTED_ORIGINS`, `NUMBER_OF_RESULTS`, `SUPPRESS_DEPRECATED`, `RERANK_CANDIDATES`, `PASSAGES_TO_MODEL`, `GENERATION_TEMPERATURE`, `GENERATION_MAX_TOKENS`, `RERANKER_MODEL_ARN`, `NON_ANSWER_CHECK_MODEL_ARN`, `NON_ANSWER_CHECK`, `API_PROTECTION` (`none` default), `API_PROTECTION_SECRET_ARN` (required when `secret-header`) |

**Budget watcher Lambda**: `SYSTEM_STATE_TABLE_NAME`, `BUDGET_TOPIC_ARN`, `EXPECTED_ACCOUNT_ID`.

**GitLab importer Lambda** (`gitlabConfig` in `ingestion/handlers/config.ts`; the 2 rate settings are read in `ingestion/handlers/run-import.ts`)
`S3_BUCKET`, `GITLAB_BASE_URL`,
`GITLAB_TOKEN_SECRET_ARN`, `SOURCE_NAME`, `SYSTEM_STATE_TABLE_NAME`,
`REQUESTS_PER_MINUTE`, `CONCURRENCY` (from context `sourceImport.<source>`; only these 2 keys), `AWS_REGION`.
The importer has no path-prefix setting. Every `.md` path in a configured project is imported.
The project allowlist is not an env var. It is the bundled file `allowed-projects.json`. Lambda env vars hold 4 KB in total.

**Confluence importer Lambda** (`confluenceConfig` in `ingestion/handlers/config.ts`)
`S3_BUCKET`, `CONFLUENCE_BASE_URL`, `CONFLUENCE_SECRET_ARN`, `SOURCE_NAME`, `SYSTEM_STATE_TABLE_NAME`,
`REQUESTS_PER_MINUTE`, `CONCURRENCY`, `AWS_REGION`.
The space allowlist is the bundled file `allowed-spaces.json`.

**Owner / script environment**: `AWS_PROFILE`, `AWS_REGION`, `AWS_DEFAULT_REGION`, `REGION`,
`MODEL_ARN`, `MODEL_PROFILE_ID`, `EXPECTED_ACCOUNT_ID`, `OPS_ALERT_EMAIL` (`scripts/deploy-dev.sh`),
`RAG_BASE_URL`, `RAG_QUICK_CHECK_GROUNDED_Q`, `RAG_QUICK_CHECK_OUT_OF_CORPUS_Q` (`scripts/quick-check.mjs`).

**Account-level toggles that no IaC can create** (`docs/deploy-dev-from-a-laptop.md` Steps 6 and 14) are 3 items:

1. Bedrock **model access** in eu-west-1 for the embedding model (Titan Text Embeddings V2 unless `embeddingModelArn`
   names another) and for at least one Claude model via its `eu.` inference profile.
2. `cdk bootstrap` for the account and region.
3. **Activation of the `project` cost-allocation tag** in the Billing console. Without it, the tag-scoped budgets (§16) match
   no spend and never fire.

---

## Cross-project coupling (shared AWS account)

`rag-system` is **not alone in its AWS account**. The `project-agent` project deploys into the
**same account and the same region**. That is why every stack here carries the `Rag*` prefix:
`RagIngestionStack`, `RagRetrievalStack` and `RagDocsStack`. Without the prefix, CloudFormation would apply rag-system's
`IngestionStack` template as an **update to project-agent's live `IngestionStack`**.

**What the cost tag fixes.** A `CfnBudget` with **no `costFilters`** is *account-wide* in AWS
Budgets, so project-agent's spend would count against this project's monthly budget ceiling (§16).
At 100 % the notification drives the Budget watcher Lambda to write the Spend stop item, and
`DynamoCostGuard` then blocks every cost-incurring path. So **project-agent's bill could take
rag-system's `/query` offline**. The `user:project$rag-system` tag filter and the app-wide
`Tags.of(app)` stamp scope the budget to this project's own resources and close that path. The filter works only after you activate the tag in the Billing console (§16).

The tag filter does not touch the couplings below. They are account-level quotas, and
no tag can partition them.

| Shared thing | Why it stays shared | Effect if the co-tenant is busy |
|---|---|---|
| **Bedrock throughput quotas** (model/inference-profile requests-per-minute and tokens-per-minute) | Applied **per account + region**, not per stack or per tag | `Converse` and the question embedding can be **throttled** by project-agent's Bedrock traffic - seen as retrieval errors / raised latency, not as a budget breach |
| **Lambda concurrency** (the account's regional concurrent-execution pool) | A single per-account pool; `QueryFn`'s reserved concurrency of 20 *takes from* it and also *caps* it | Co-tenant bursts can exhaust the unreserved pool and throttle the sync machines' other tasks and the Budget watcher itself; each importer reserves `sourceImport.<source>.concurrency` instances (default 1, maximum 40) |
| **Service quotas generally** (CloudFormation stacks, S3 buckets, Secrets Manager secrets, SNS topics…) | Per account | Quota exhaustion by either project fails the other's deploy |
| **IAM** | One account, one set of principals | An over-broad deploy role in either project can reach the other's resources |

Separate AWS accounts are the only real fix for these. We scope the tag filter deliberately to the
**money backstop** only.

---

## Explicitly *not* used

This list records what the system does not use, so nobody adds it by assumption.
The system has **no OpenSearch Serverless**, **no Aurora/pgvector**, **no
Pinecone/Neptune/RDS vector database** and **no reranking model by default** (the answer
path calls Bedrock Rerank only when `rerankerModelArn` is set). It has **no Cognito or SSO on `/query`** and no IP
allowlist (ADR-0019). It has **no WAF** and **no KMS CMK by default**
(S3-managed encryption; a CMK for the audit log is planned). The opt-in invocation logging
(context `invocationLogging=on`) creates 1 KMS key for its log group. **No
VPC/PrivateLink**.
