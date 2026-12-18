# Architecture

HIBA runs on AWS as 2 application stacks in eu-west-1: the ingestion stack imports and indexes the documents, and the retrieval stack answers questions. Below we show the system on AWS, the RAG pipeline, the AWS services we use and why, the deployment and its checks, and the languages and packages the code depends on. To follow a document into the index, read [Importing and indexing](importing-and-indexing.md); to follow a question to its answer, read [Answering](answering.md); and to see how the code is organised, read [Code](code.md).

In order to show how the system is built, we draw it from the code: the 2 application stacks, `RagIngestionStack` and `RagRetrievalStack`, and the optional docs stack.

The deployment diagrams show what the CDK code declares. The sequence diagrams, which show what the code does at run time, are on [Importing and indexing](importing-and-indexing.md#diagrams-of-the-sync) and [Answering](answering.md#diagrams-of-the-question-path).

## The system on AWS

The picture below shows both paths across the AWS services: the question path and the sync path.

<div role="region" aria-label="The question and sync paths across AWS services. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/architecture-full.png"><img src="../assets/slides/architecture-full.png" alt="The question and sync paths across AWS services" style="width: 1200px; max-width: none;"></a>
</div>

In order to keep data in the EU, both stacks run in eu-west-1. A Bedrock inference profile (the AWS routing name for a model) can send a model call to another EU Region, and the optional Rerank model (it reorders search results) runs in eu-central-1.

To see every Lambda of the sync and what each one does, read [Deployment](#deployment). To see the alarms, the cost controls and the feedback email, read [Operations and optional resources](#operations-and-optional-resources).

<a id="5-runtime-topology-what-runs-where"></a>

## The question and the sync at run time

At run time, every compute unit is a Lambda function, a Step Functions state machine, the Backstage backend plugin (which runs in the host's Node.js backend) or a browser, and there is no container. A laptop deploys dev only, and production deploys only through CI, behind a manual approval that shows the CloudFormation diff. To find every resource with its console name, see [AWS services used](#aws-services-used-and-why), and to see each path drawn, read [Importing and indexing](importing-and-indexing.md#diagrams-of-the-sync) and [Answering](answering.md#diagrams-of-the-question-path).

<a id="4-the-rag-pipeline-stage-by-stage"></a>

## The RAG pipeline

The RAG pipeline (retrieval-augmented generation) is what turns a source document into a checked answer, and a document passes 8 stages between its source and an answer. Bedrock manages 3 of them, chunking, embedding and vector storage, and the repository owns the others. The query Lambda runs retrieval and generation itself (stages 5 to 7), which means one embedding call, one S3 Vectors `QueryVectors` call and then `Converse`, and the application owns the Answer policy (stage 8). There is one answer path, with no exact lookup and no `related` link.

Stages 1 to 4 are described in [Importing and indexing](importing-and-indexing.md#stages-1-to-4-of-the-rag-pipeline), and stages 5 to 8 in [Answering](answering.md#stages-5-to-8-of-the-rag-pipeline).

## AWS services used and why

In order to show where each resource is built and what each name in the AWS console is, we list the AWS services, models and outside services that the system uses, with the resources the CDK stacks declare and the file that declares each one. We read the resources from the CDK code, not from a deployed account.

The regional stacks deploy to Ireland (eu-west-1). Model calls can leave that Region for other EU Regions through EU inference profiles, and the optional reranker runs in Frankfurt (eu-central-1). CloudFront and AWS Budgets are global services that the stacks use. To see what each stack owns, read the [system map](system-map.md#the-cloudformation-stacks).

ImportSource and IndexSource are the 2 state machines that import a source and index it; the [Step Functions section](#aws-step-functions) describes them.

### Amazon Bedrock Knowledge Bases

The system has 1 classic `VECTOR` Bedrock Knowledge Base, which builds the vector index in Amazon S3 Vectors, the AWS vector store, and we declare every part of it as a native CloudFormation resource. We use 1 data source for each indexed prefix, the S3 folder such as `gitlab/` that the data source reads, because a classic S3 data source accepts at most 1 inclusion prefix. Chunking is the splitting of each document into passages, and we use semantic chunking. It cannot change after we create a data source, so a chunking change also changes the data source name suffix (to see the chunking stage, read [stage 2](importing-and-indexing.md#stage-2-chunking)). The embedding model cannot change in place either: a change replaces the Knowledge Base.

| Logical ID | Resource | Detail |
|---|---|---|
| `VectorBucket` | `AWS::S3Vectors::VectorBucket` (`CfnVectorBucket`) | The S3 Vectors bucket that holds the index. Deletes only when empty |
| `VectorIndex` | `AWS::S3Vectors::Index` (`CfnIndex`) | `dataType: float32`, `dimension: 1024`, `distanceMetric: cosine`; `nonFilterableMetadataKeys: ['AMAZON_BEDROCK_TEXT','AMAZON_BEDROCK_METADATA','url','title','commit']`; full-text (BM25) search on `AMAZON_BEDROCK_TEXT`, set by `TextSearchConfig` |
| `TextSearchConfig` | `AwsCustomResource` (CDK-provided Lambda, `installLatestAwsSdk: true`, log group `TextSearchConfigLogs`) | Calls S3 Vectors `UpdateMetadataConfiguration` to add the full-text field on the index. Its role may call only that action, on this index. The CloudFormation handler for this field fails in eu-west-1 |
| `KnowledgeBase` | `AWS::Bedrock::KnowledgeBase` | Name `rag-s3v-kb`, `type: VECTOR`, `storageConfiguration.type: S3_VECTORS`; embedding model from context `embeddingModelArn` |
| `KbRole` | IAM role assumed by `bedrock.amazonaws.com` | `s3vectors:` Get, List, Put, Query and DeleteVectors plus GetVectorBucket and GetIndex on this bucket and index; `bedrock:InvokeModel` on the embedding model; S3 read on the indexed prefixes only |
| `CorpusDataSource-gitlab` | `AWS::Bedrock::DataSource` | Name `rag-s3v-kb-s3-gitlab-sem`, inclusion prefix `gitlab/` |
| `CorpusDataSource-confluence` | `AWS::Bedrock::DataSource` | Name `rag-s3v-kb-s3-confluence-sem`, inclusion prefix `confluence/` |
| Both data sources | | `dataDeletionPolicy: DELETE`; `SEMANTIC` chunking with the settings of [ADR-0021](../adr/0021-both-knowledge-base-data-sources-use-semantic-chunking.md) |

All of these are in `infra/constructs/s3-vectors-kb-construct.ts`.

<a id="2-amazon-bedrock-guardrails"></a>

### Amazon Bedrock Guardrails

A guardrail is a Bedrock filter that checks text. We use 2: a grounding guardrail on the finished answer and an input-output guardrail inside the answer call.

The grounding guardrail checks the finished answer against the retrieved sources and blocks it when the grounding score is too low. The system uses it only after the answer, through `ApplyGuardrail`, once per answer. It uses the Standard tier through the EU guardrail profile. CloudFormation cannot set the grounding tier, so a custom resource creates the guardrail, updates it with the full policy every time, and deletes it.

The input-output guardrail checks the question for prompt attacks and harmful content, and it masks personal data in the answer. On the question, it applies the filters in the table below.

| Filter on the question | Strength | Action |
|---|---|---|
| Prompt attack | HIGH | BLOCK |
| Sexual | HIGH | BLOCK |
| Hate | HIGH | BLOCK |
| Violence | MEDIUM | BLOCK |
| Insults | MEDIUM | BLOCK |
| Misconduct | MEDIUM | BLOCK |

On the answer, it masks 6 types of personal data with the action ANONYMIZE. It does not mask names, emails, phones or usernames, because team names are also first names and the corpus holds only employee-readable pages. It has no grounding filter. The query Lambda sends it with each answer `Converse` call, with only the question as guard content.

A setting chooses the tier of the input-output guardrail, `classic` or `standard`, which adds the EU guardrail profile; the default is set in the [configuration reference](../deploy/configuration-reference.md). The grounding guardrail always uses that profile, so the query role can always apply it in each EU destination Region.

Each version description names the tier and a fingerprint of its policy, so a policy change creates a new version.

| Name | Resources | Detail |
|---|---|---|
| Grounding guardrail | `GroundingGuardrail` (an `AwsCustomResource`, name `rag-grounding-guardrail`) and `GuardrailVersion` (`CfnGuardrailVersion`) | 1 `contextualGroundingPolicyConfig` filter `{ type: 'GROUNDING', threshold, action: 'BLOCK', enabled: true }`; threshold from context `groundingThreshold`; called from `src/implementations/bedrock/guardrails-grounding.ts` |
| Input-output guardrail | `InputOutputGuardrail` (name `rag-input-output-guardrail`) and `InputOutputGuardrailVersion` | Masked types in `OUTPUT_PII_ENTITIES` ([D-118](../decision-log.md#d-118), [D-125](../decision-log.md#d-125)); `ConverseGeneration` passes `IO_GUARDRAIL_ID` and `IO_GUARDRAIL_VERSION` |
| Tier setting | Context `guardrailTier` | `crossRegionConfig` with `eu.guardrail.v1:0` |

Both guardrails live in `infra/constructs/query-guardrails.ts`.

### Amazon Bedrock runtime APIs

The query Lambda and the sync machines call a small set of Bedrock APIs. We do not call `RetrieveAndGenerate` or the Knowledge Base `Retrieve` API; retrieval is the hybrid `QueryVectors` call of S3 Vectors. `Rerank` runs only with a reranker model, through a client pinned to eu-central-1. To see when each call runs, read [stages 5 to 8](answering.md#stage-5-retrieval) for the question and [the ingestion path](importing-and-indexing.md#the-ingestion-path-end-to-end) for the sync.

| API | Purpose | Where it is called |
|---|---|---|
| `InvokeModel` | Embed the question with the Knowledge Base embedding model (`EMBEDDING_MODEL_ARN`) | `src/implementations/s3vectors/hybrid-retrieval.ts` |
| `Converse` | The answer, the follow-up rewrite and the Non-answer check | `src/implementations/bedrock/converse-generation.ts`, `bedrock-non-answer-check.ts` |
| `Rerank` | Optional reranking; Region `RERANK_REGION` in `contracts/runtime-constants.ts` | `src/implementations/bedrock/converse-generation.ts` |
| `ApplyGuardrail` | The guardrail grounding check | `src/implementations/bedrock/guardrails-grounding.ts` |
| `StartIngestionJob`, `GetIngestionJob` | Start and poll the ingestion job; start retries in `INDEX_CAPACITY_RETRY` (`infra/constructs/sync-timing.ts`) | `infra/constructs/index-machine.ts` (IndexSource) |
| `GetIngestionJob`, `ListIngestionJobs` (filter `STATUS`) | Inspect a recorded job or the active jobs before a recovery or a release | `ingestion/aws/inspection.ts`, from the acceptance Lambda and `FinaliseResult` |

### Amazon S3

We keep the documents, the state files and the docs site in S3.

| Logical ID | Stack and file | Purpose |
|---|---|---|
| `CorpusBucket` | `RagIngestionStack` (`infra/ingestion-stack.ts`) | The Corpus bucket. `gitlab/` and `confluence/` hold the indexed documents, and `ingestion-state/` holds the state files (`<source>/<project or space>.json`). `S3_MANAGED` encryption, `BLOCK_ALL`, `enforceSSL`. Versioned; old versions expire after 30 days. Auto-delete in dev only |
| `SeedCorpus` | `RagIngestionStack`, conditional | `BucketDeployment` of `sample-corpus/` to `gitlab/meridian/handbook`, in dev only and only while no GitLab project is configured |
| `Site/Bucket` | `RagDocsStack` (`infra/constructs/static-site-construct.ts`) | Private origin bucket for the docs site |

### Amazon S3 Vectors

S3 Vectors is the vector database of the system, and the Knowledge Base section lists its resources. The query Lambda calls `QueryVectors` on the index directly, with the question vector and a full-text search together, and S3 Vectors fuses the 2 result lists. Before a production deploy, the deploy review reads the index mode and refuses an index that is not `ENHANCED`.

| Item | Where |
|---|---|
| `CfnVectorBucket`, `CfnIndex` | `infra/constructs/s3-vectors-kb-construct.ts` |
| `QueryVectors` on `AMAZON_BEDROCK_TEXT` | `src/implementations/s3vectors/hybrid-retrieval.ts` |
| `GetIndex` and `indexModeVerdict` | `scripts/deploy-production.ts` (`pnpm run deploy:review`) |

### Amazon DynamoDB

We use 3 tables, all `PAY_PER_REQUEST`. Each has the partition key `pk` (string), except `ConversationTable`, which uses `sessionId`.

| Logical ID | Stack | Purpose |
|---|---|---|
| `FreshnessTable` (SystemStateTable) | `RagIngestionStack`, imported by `RagRetrievalStack` | 1 item per key: `lock#<source>`, `source#<source>`, `spend-stop`, `count#<date>`. Only counters get a `ttl` (2 days). Production has point-in-time recovery ([ADR-0024](../adr/0024-the-application-keeps-its-data-in-3-dynamodb-tables.md)) |
| `FeedbackTable` | `RagRetrievalStack` | 1 item per answer (`pk = traceId`) for `/feedback` verdicts, harvested into the Evaluation set. A thumbs-down can hold an optional `category`. `ttl` expires it. A `NEW_AND_OLD_IMAGES` stream feeds the Pipe `FeedbackNotify`. Code: `src/implementations/dynamo/dynamo-feedback.ts` |
| `ConversationTable` | `RagRetrievalStack` | Follow-ups: 1 item per session, the last questions and answers (setting `conversationWindowTurns`), with a `ttl`. No point-in-time recovery. Code: `src/implementations/dynamo/dynamo-conversation-store.ts` |

To see how long each item stays, read [Personal data and retention](data-flow-inventory.md).

### AWS Lambda

We run the query API, the importers, the sync helpers and a few opt-in, dev-only or CDK-provided functions on Lambda. The names in the first column are the CloudFormation logical IDs. The ingestion Lambdas, their log groups and their alarms use `Import` and `Index` in them.

| Logical ID | Runtime and limits | File | Purpose |
|---|---|---|---|
| `QueryApi/QueryFn` | `NODEJS_24_X`, `queryTimeout`, 512 MB, `QUERY_RESERVED_CONCURRENCY` | `infra/constructs/query-api-construct.ts` → `src/implementations/serving/entry.ts` | `/query` and `/feedback`; its application deadline keeps 4 seconds for the audit write |
| `CostControl/BudgetWatcher` | `NODEJS_24_X`, 30 s | `infra/constructs/cost-control-construct.ts` → `infra/lambdas/budget-watcher/index.ts` | Reads a validated Budgets notification and writes the Spend stop item |
| `GitLabImport/Fn` | `NODEJS_24_X`, 15 min, 512 MB, reserved concurrency from `sourceImport.gitlab.concurrency` (default 1) | `infra/constructs/importer-lambda.ts` (`ImporterLambda`) → `ingestion/handlers/gitlab-import.ts` | GitLab importer, called for each project by `ImportBatch`, the state machine that ImportSource starts |
| `ConfluenceImport/Fn` | `NODEJS_24_X`, 15 min, 512 MB, reserved concurrency from `sourceImport.confluence.concurrency` (default 1) | `infra/constructs/importer-lambda.ts` → `ingestion/handlers/confluence-import.ts` | Confluence importer, called the same way when spaces are configured |
| `GitLabImport/Cleanup/Fn`, `ConfluenceImport/Cleanup/Fn` | `NODEJS_24_X`, 15 min, 512 MB | `infra/constructs/cleanup-lambda.ts` → `ingestion/handlers/cleanup-removed-content.ts` | `CleanupRemovedContent`: removes the documents and the state file of projects and spaces that are not configured |
| `IndexSource/Consumer` | `NODEJS_24_X`, 30 s | `infra/constructs/index-machine.ts` → `ingestion/handlers/index-consumer.ts` | Reads 1 index request from SQS and starts the IndexSource run |
| `IndexSource/AcceptFn` | `NODEJS_24_X`, 30 s | `infra/constructs/index-machine.ts` → `ingestion/handlers/accept-index-request.ts` | The acceptance Lambda: for ImportSource it locks the source, so that only 1 sync of that source runs at a time (`acquireImport`), and for IndexSource it accepts the index request (`acceptIndexRequest`) |
| `IndexSource/FinaliseFn` | `NODEJS_24_X`, 30 s | `infra/constructs/index-machine.ts` → `ingestion/handlers/finalise-index.ts` | `FinaliseResult`: records the final outcome of every index run |
| `EvaluationSchedule/Runner` | `NODEJS_24_X`, 15 min | `infra/constructs/evaluation-schedule-construct.ts` → `infra/lambdas/eval-runner/index.ts` | Opt-in (context `evalSchedule`): runs the Evaluation set through `/query` and reads the audit records |
| `SourceMock/Fn` | `NODEJS_24_X`, 25 s | `infra/constructs/source-mock-construct.ts` → `infra/lambdas/source-mock` | Dev only (context `sourceMock=true`): fake GitLab and Confluence APIs behind 1 HTTP API, for a sync test |
| `SeedCorpus` and `Site/Deploy` handlers | CDK-provided | `aws-s3-deployment` | Asset uploads |
| `AwsCustomResource` provider | CDK-provided | `infra/constructs/invocation-logging-construct.ts` | Opt-in (context `invocationLogging=on`): calls `PutModelInvocationLoggingConfiguration` |
| `AwsCustomResource` provider (`TextSearchConfig`) | CDK-provided | `infra/constructs/s3-vectors-kb-construct.ts` | Always: turns on full-text search on the index |
| `AwsCustomResource` provider (`GroundingGuardrail`) | CDK-provided | `infra/constructs/query-guardrails.ts` | Always: writes the grounding guardrail with its Standard tier |

### Amazon API Gateway

The query Lambda sits behind 1 REST API with 2 routes, `POST /query` and `POST /feedback`, and no `GET` method. The stage throttle allows a steady rate and a burst that stay below the reserved Lambda slots. To see the values, read [Limits on the question path](answering.md#limits-on-the-question-path). The dev source mock adds a separate HTTP API in dev only.

CORS is off by default. When `allowedOrigins` lists exact HTTP(S) origins, API Gateway exposes a CORS OPTIONS route, which allows the session id header, and the Lambda enforces the same origin list on its own. Wildcard origins are rejected. In the default mode `none`, every method has no authorisation, and the API has no resource policy, authoriser or WAF. Mode `secret-header` adds a check in the Lambda, not in API Gateway. To see both modes and the accepted risk, read [API protection modes](answering.md#api-protection-modes).

| Item | Value |
|---|---|
| Construct | `QueryApi/QueryApi` in `infra/constructs/query-api-construct.ts` |
| REST API name and stage | `rag-query-api`, stage `prod` |
| Throttle | `STAGE_THROTTLE_RATE`, `STAGE_THROTTLE_BURST` |
| Authorisation | `AuthorizationType.NONE` |
| Session header allowed on OPTIONS | `x-rag-session-id` |
| Secret header | `x-rag-shared-secret` |
| Source mock API | `SourceMock/Api` (`HttpApi`) |
| Decision | [ADR-0020](../adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) |

### Amazon CloudWatch Logs

Logs hold the audit trail, the operational logs of every Lambda and sync machine, and the Knowledge Base ingestion logs. Every Lambda and both sync machines get an explicit log group with a fixed retention. The Knowledge Base delivers its application logs to a log group, and a metric filter there counts the documents that failed to ingest. Opt-in Bedrock model invocation logging writes to its own log group, which has its own KMS key and a data-protection policy that masks personal data on read, and a Bedrock delivery role writes to it.

| Item | Names and files |
|---|---|
| Audit log | `/rag/audit-retrieval` (`RagRetrievalStack`), written by `src/implementations/cloudwatch/cloudwatch-audit-log.ts` |
| Operational groups | `ONE_MONTH` groups from `opsLogGroup()` in `infra/constructs/log-retention.ts`, in place of the deprecated `logRetention` property |
| Knowledge Base log delivery | `KbLogs` (log group), `KbLogSource` (`CfnDeliverySource`, `logType: APPLICATION_LOGS`, named `<stackName>-kb-logs`), `KbLogDest` (`CfnDeliveryDestination`), `KbLogDelivery` (`CfnDelivery`), in `infra/constructs/s3-vectors-kb-construct.ts` |
| Ingestion failure metric | `KbIngestionFailures` (`MetricFilter` on `$.event.resource_statistics.number_of_resources_failed`), namespace `RagIngestion`, metric `KbDocumentIngestionFailures` |
| Invocation logging | Log group `/rag/bedrock-invocations` (context `invocationLogging=on`), in `infra/constructs/invocation-logging-construct.ts` |
| Retention | To see the retention of each group, read [Personal data and retention](data-flow-inventory.md) |

### Amazon CloudWatch alarms and dashboard

In order to send a notification when a sync stalls or needs attention, when the answer path breaks, or when we have reached the daily question limit or stopped spending for the month, we build each alarm with 1 helper and wire it to the ops topic, the SNS topic that emails the alert address, on both ALARM and OK. No alarm covers a failed ImportSource or IndexSource run, because a failed run sends its own email. To see every alarm by its full id, with its meaning and what to check or do first, read the [runbook](../RUNBOOK.md).

| Item | Names and files |
|---|---|
| Alarm helper | `opsAlarm()`, `logEventAlarm` (`infra/constructs/ops-alarm.ts`) |
| Question path alarms and dashboard | `infra/constructs/observability-construct.ts`, `infra/constructs/query-api-construct.ts` |
| Cost alarms | `infra/constructs/cost-control-construct.ts` |
| Feedback DLQ alarm | `infra/constructs/feedback-notify-construct.ts` |
| Importer alarms | `addImporterLogAlarms` in `infra/constructs/importer-lambda.ts` |
| Machine, queue and freshness alarms | `executionAlarms` (`ops-alarm.ts`), `import-machine.ts`, `index-machine.ts` |
| Knowledge Base alarm | `s3-vectors-kb-construct.ts` |
| Pinned ids | `tests/architecture/alarm-names.architecture.test.ts` |

### Amazon SNS

We use 2 topics. One carries operational alerts for both stacks, and one carries Budgets notifications to the Budget watcher.

| Logical ID | File | Purpose |
|---|---|---|
| `OpsAlerts` | `infra/ingestion-stack.ts` (display name `rag-ops-alerts`) | The ops topic. Context `opsAlertEmail` creates an email subscription, which AWS asks the Owner to confirm. The production value in the repository cannot receive mail. The Pipe `FeedbackNotify` also publishes thumbs-down emails here, 1 per report, with `"report": "thumbs-down"` in the body |
| `CostControl/BudgetAlarmTopic` | `infra/constructs/cost-control-construct.ts` | Budgets to the Budget watcher; its resource policy allows `budgets.amazonaws.com` to publish |

### Amazon SQS

Queues carry index requests between the import and index machines, and hold failed deliveries. The sync machines call the importers synchronously, so the importers have no dead-letter queue (DLQ).

The sources share 1 index request queue: a Standard queue with SSL enforced and batch size 1. A request that fails 5 receives goes to a DLQ. The sync schedules share another DLQ. The feedback email has a DLQ too, which uses SQS-managed encryption and enforces SSL. It gets only the stream position of a record that failed 3 tries or was over 1 hour old, and no item data. To see how long each queue keeps a message, read [Personal data and retention](data-flow-inventory.md).

| Queue | Names and files |
|---|---|
| Index request queue | `IndexSource/Requests`; DLQ `IndexSource/Dlq`; in `infra/constructs/index-machine.ts` |
| Schedule DLQ | `ImportSource/ScheduleDlq`, in `infra/constructs/import-machine.ts` |
| Feedback email DLQ | `FeedbackNotifyDlq` (`FeedbackNotify/Dlq`), in `infra/constructs/feedback-notify-construct.ts` |

### Amazon EventBridge Scheduler and Pipes

Each source has its own schedule, and 1 EventBridge Pipe turns thumbs-down feedback into an email. The sync uses no EventBridge rule, because AWS calls scheduled rules a legacy feature; the opt-in eval schedule uses 1 rule.

Each schedule starts 1 ImportSource execution twice a day in UTC. The flexible window is off, and a failed start retries 2 times within 1 hour and then goes to the DLQ. The `syncSchedulesEnabled` setting turns the schedules on, and the CDK synth step refuses that setting together with `sourceMock=true`. The schedule role is trusted only for this account, and it can start ImportSource and send to the DLQ, nothing else. The schedules exist when at least 1 GitLab project or Confluence space is configured.

The Pipe reads the feedback table's stream from `LATEST`, in batches of 1, with 2 retries and a maximum record age of 3600 s. It passes only records with `NewImage.verdict = down`. An input template copies 4 fields into 1 JSON message and sends it to the ops topic. The Pipe role is trusted only for this account, and it can read that stream, publish to the ops topic and send to the DLQ, nothing else. The Pipe writes errors at level `ERROR`, without the record, to its own log group.

| Item | Names and files |
|---|---|
| Sync schedules | `ImportSource/Schedule-gitlab` and `ImportSource/Schedule-confluence` (`CfnSchedule`); times in [the ingestion path](importing-and-indexing.md#the-ingestion-path-end-to-end) |
| Schedule role | `ImportSource/ScheduleRole` |
| Schedule settings | Context `syncSchedulesEnabled` turns the sync schedules on ([configuration reference](../deploy/configuration-reference.md)); context `sourceMock=true` cannot be combined with it |
| Eval schedule | Context `evalSchedule`, in `infra/constructs/evaluation-schedule-construct.ts` |
| Feedback Pipe | `FeedbackNotify` (`AWS::Pipes::Pipe`, [D-270](../decision-log.md#d-270)); role `FeedbackNotify/PipeRole` |

### AWS Step Functions

In order to import and index a source, the sync runs 2 Step Functions state machines, a state machine being a workflow of steps: ImportSource imports a source, and IndexSource indexes it. We create them only when at least 1 GitLab project or Confluence space is configured, and both machines have these properties:

- Both are Standard machines, because the 5-minute limit of Express is too short to poll an ingestion job.
- Both write execution logs at the error level.
- Each has a timeout as a safety limit.
- Each has a fixed name, the stack name followed by the machine name, so its execution role can trust Step Functions for that 1 machine only.
- The `SyncNoRedrive` managed policy denies redrive for every role, on the executions of both machines and on the `ImportBatch` executions that ImportSource starts for each project or space, because a redrive resets the machine timeout. To rerun, we start a new execution.

To see the whole sync from schedule to finished index, read [The ingestion path, end to end](importing-and-indexing.md#the-ingestion-path-end-to-end). To see every state of both machines, see [Sync machines, state by state](importing-and-indexing.md#sync-machines-state-by-state).

| Item | Names and files |
|---|---|
| ImportSource | `ImportSource/Machine` in `infra/constructs/import-machine.ts`, 15 states; name `RagIngestionStack-import-source` |
| Per-project execution (`ImportBatch`) | 5 states, in `infra/constructs/import-batch-steps.ts` |
| IndexSource | `IndexSource/Machine` in `infra/constructs/index-machine.ts`, 10 states; name `RagIngestionStack-index-source` |
| Fixed names and execution roles | `syncMachineIdentity` in `infra/constructs/sync-steps.ts` |
| Redrive denial | `SyncNoRedrive`, in `infra/ingestion-stack.ts` |
| Execution logs | level `ERROR` |
| Ownership inspection policy | `IndexSourceOwnershipInspection` ([D-265](../decision-log.md#d-265)) |

### AWS Secrets Manager

Secrets Manager holds the source tokens and, in the `secret-header` protection mode, the shared API secret. CDK creates the 2 source token secrets in the ingestion stack with random placeholder values, also for a source with nothing configured, and the deployer fills them after the deploy. A dev deploy with the source mock creates neither, and the importers read the mock's own 2 secrets. Rotation is manual.

The shared secret exists in the retrieval stack only in mode `secret-header`, and CDK generates its value. The query Lambda reads it once per cold start through the Parameters and Secrets Lambda Extension, so after a rotation, warm Lambdas keep the old value until they recycle. The application uses no SSM Parameter Store: the Spend stop lives in DynamoDB.

| Item | Where |
|---|---|
| `GitlabToken`, `ConfluenceToken` | `infra/ingestion-stack.ts`; rotation in [Sources and tokens](../sources-and-tokens.md) |
| `ProxySecret` | `RagRetrievalStack`; read by `src/implementations/secrets/extension-secret.ts` |

### AWS Budgets and Cost Anomaly Detection

We set 2 budgets, one monthly and one daily, to watch the cost, and Cost Anomaly Detection watches for sudden spend. The monthly budget is the last cost limit: at 100 % of actual spend, it sends a notification to the budget topic, the SNS topic that starts the Budget watcher Lambda, which sets the Spend stop (see [Daily question cap, Spend stop and monthly budget](cost.md#daily-question-cap-spend-stop-and-monthly-budget)). The daily budget only alerts, and it never sets the Spend stop.

Both budgets are scoped to this project, not to the account. They carry a cost filter on the project tag, and the CDK app adds the `project=rag-system` tag to every resource in every stack. The filter is fixed in code, and no context key turns it off, because without it the budget would tie the Spend stop to every other project in the account. Two architecture tests check the filter: one on both budgets, and one on the 2 stacks.

The filter needs the `project` cost-allocation tag to be active in the Billing console (Billing, Cost allocation tags, User-defined). Until then the filter matches no spend, the budget never reaches 100 %, and the Budget watcher never sets the Spend stop. Activation applies only to usage recorded after it. A new tag key can take up to 24 hours to appear on the Cost allocation tags page, and Cost Explorer shows the activation after up to 24 more hours. A standalone account activates the tag itself, while in an AWS Organizations account only the management account can, and a member account cannot. Check with a tag-scoped Cost Explorer query before you rely on the Budget watcher.

| Item | Value | Names and files |
|---|---|---|
| Monthly budget | Notices to the ops topic at 50 % and 80 % actual and 100 % forecast; the Spend stop at 100 % actual | `CostControl/MonthlyBudget` (`CfnBudget`), `budgetType: COST`, `timeUnit: MONTHLY`; context `monthlyBudgetUsd`, `DEFAULT_MONTHLY_BUDGET_USD` |
| Daily budget | 1 alert at 100 % actual | `CostControl/DailyBudget`, `timeUnit: DAILY`; context `dailyBudgetUsd`, `DEFAULT_DAILY_BUDGET_USD` |
| Anomaly detection | Each anomaly over the fixed amount goes to the ops topic at once; the monitor watches AWS services, or the project tag in a management account, or reuses an existing monitor | `CostControl/AnomalyMonitor` (`CfnAnomalyMonitor`), context `anomalyMonitorArn`; `CostControl/AnomalySubscription` (`CfnAnomalySubscription`, `IMMEDIATE`) |
| Tag filter | `project=rag-system` | `costFilters: { TagKeyValue: ['user:project$rag-system'] }`, the AWS Budgets form `user:<TagKey>$<TagValue>`, from `COST_TAG_KEY`, `COST_TAG_VALUE` and `COST_TAG_FILTER` in `infra/config.ts` |
| Project tag | | `Tags.of(app).add(COST_TAG_KEY, COST_TAG_VALUE)` in `buildApp()` (`infra/app.ts`) |
| Tests | | `tests/architecture/cost-controls.architecture.test.ts`, `tests/architecture/wiring.architecture.test.ts` |
| Code and decision | | `infra/constructs/cost-control-construct.ts`; [ADR-0007](../adr/0007-3-independent-layers-control-the-cost-of-the-whole-project.md) |

### Amazon CloudFront

CloudFront serves the docs site, and only the docs stack uses it. The distribution reads the private bucket through origin access control, with no public bucket. Viewers are redirected to HTTPS, and the default root object is `index.html`. Each deploy uploads the site and invalidates `/*`, and the distribution domain is a stack output.

| Item | Names and files |
|---|---|
| Distribution | `Site/Distribution` with `S3BucketOrigin.withOriginAccessControl(bucket)`, `REDIRECT_TO_HTTPS`, `defaultRootObject: index.html`, in `infra/constructs/static-site-construct.ts` |
| Upload and invalidation | `Site/Deploy` |
| Output | `Site/Url` |

### AWS IAM

The stacks use roles and inline policies throughout, and the code documents each notable scoping choice in its file. The main scopes are these:

- The Knowledge Base service role trusts Bedrock only for this account and only for Knowledge Base ARNs, which guards against the confused deputy problem.
- Each sync machine's execution role trusts Step Functions only for this account and only for that 1 machine, by its fixed name, for the same reason.
- Only the opt-in invocation logging custom resource may pass a role, and only its own Bedrock delivery role. The default stacks pass no role.
- S3 grants are per prefix. Each importer gets only its own prefix and state files, and only the actions it calls, plus a bucket listing so that a missing key answers 404.
- The API Gateway methods have no Lambda permission for the console's test button, so API Gateway invokes the query Lambda only from the deployed stage.
- The query role may read the source records and the Spend stop, and may update only the question counters. It may get and put items on the conversation table only. It may query and read vectors on the 1 index ARN, never a wildcard.
- The Budget watcher may put only the Spend stop item.
- The Pipe role has no grant on the system state table, so it cannot touch the Spend stop or the question counter.
- The full-text custom resource may update only the metadata configuration of that index.

| Item | Names and files |
|---|---|
| Knowledge Base trust | `aws:SourceAccount`, and `ArnLike aws:SourceArn` on `knowledge-base/*` |
| Sync machine trust | `aws:SourceAccount`, and `ArnLike aws:SourceArn` on `stateMachine:RagIngestionStack-import-source` or `stateMachine:RagIngestionStack-index-source` |
| Pass role | `iam:PassRole` on the delivery role ARN only, in `infra/constructs/invocation-logging-construct.ts`; no `iam:PassedToService` condition |
| S3 prefixes | `gitlab/*`, `confluence/*`; state files `ingestion-state/gitlab/*` and `ingestion-state/confluence/*` (`objectKeyPatterns` in `SOURCE_IMPORTS`, `infra/constructs/importer-lambda.ts`); `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject`, `s3:ListBucket` |
| Query role items | `source#<source>`, `spend-stop`, `count#*`; `dynamodb:GetItem` and `dynamodb:PutItem` on `ConversationTable`; `s3vectors:QueryVectors` and `s3vectors:GetVectors` on the index ARN |
| Budget watcher item | `spend-stop` |
| Full-text custom resource | `s3vectors:UpdateMetadataConfiguration` |

### AWS CloudFormation and CDK

The CDK app builds the stacks, and every Knowledge Base is a native CloudFormation resource. A `cdk bootstrap` of the account is a prerequisite: it creates the bootstrap S3 bucket, the ECR repository and the SSM version parameter in the account. A production deploy keeps its resources and protects its stacks from deletion.

| Item | Where |
|---|---|
| App entry | `cdk.json` runs `pnpm exec tsx infra/app.ts` |
| Production safety | `--context env=prod` sets `RemovalPolicy.RETAIN` and stack `terminationProtection` |
| Bootstrap | [Set up a new dev account](../new-dev-account.md) |
| Knowledge Base rule | AGENTS.md rule 12 |

### AWS STS

The dev deploy script asks STS who the caller is, in order to fail early on credentials that do not resolve. STS is a tool dependency only, not a runtime dependency.

| Item | Where |
|---|---|
| Caller check | `aws sts get-caller-identity` in `scripts/deploy-dev.sh` |

### Amazon Bedrock AgentCore Evaluations

An evaluator can score a run offline on a laptop with the opt-in Eval judge. The script calls 4 built-in judges for each answered case and reads the run's observations document. No stack deploys anything for it, and it is not a runtime dependency.

| Item | Where |
|---|---|
| Command | `pnpm run eval:score --judge agentcore` |
| Judges | `Evaluate`, in `eval/agentcore-judges.ts` |

### Models

The system uses 3 model roles: an embedding model, an optional reranker and a generation model. Every model comes from configuration, and the code holds no model ID. The settings that change accuracy are hybrid search, the `deprecated` metadata filter and `numberOfResults`.

| Role | Identifier | Detail | Where |
|---|---|---|---|
| Embedding | Context `embeddingModelArn`; `amazon.titan-embed-text-v2:0` in dev (`cdk.json`) and in `deployment/production.json` | `EMBEDDING_DIMENSIONS` dimensions. `parseEmbeddingModelArn` accepts only an eu-west-1 foundation-model ARN. A change replaces the Knowledge Base. The query Lambda embeds with the same model (`EMBEDDING_MODEL_ARN`) | `infra/constructs/s3-vectors-kb-construct.ts` |
| Reranker | Context `rerankerModelArn`, no default | Only when set; a foundation-model ARN in eu-central-1 | `src/implementations/bedrock/converse-generation.ts`, `infra/model-region-check.ts` |
| Generation | `eu.anthropic.claude-haiku-4-5-20251001-v1:0`, the dev default `MODEL_PROFILE_ID`; `MODEL_ARN` overrides it | The dev deploy script passes it as `--context modelArn`. `RagRetrievalStack` copies it into a tagged profile, so spend carries `project=rag-system` ([D-107](../decision-log.md#d-107)). It runs `Converse`, the Non-answer check and the rewrite | `scripts/deploy-dev.sh` |

The tests use model strings such as `eu.test` and `eu.test-model` in `src/implementations/bedrock/*.test.ts`, and `eu.x` in `src/compose.test.ts` and `tests/model-config.test.ts`. These are test doubles, not real model identifiers.

### Outside services

The system talks to 2 source systems, to Backstage as the host of the chat, and to Google Fonts at build time.

| Integration | Purpose | Credentials |
|---|---|---|
| GitLab (gitlab.com, or self-managed through `gitlabBaseUrl`) | Twice-daily import of employee-readable Markdown into `gitlab/`. Client on the built-in `fetch` (`ingestion/sources/gitlab-client.ts`) | A group or project access token of a bot user, scope `read_api` (`read_repository` cannot call `/projects` or `/repository/tree`), in the secret `GitlabToken`; the Lambda reads `GITLAB_TOKEN_SECRET_ARN` |
| Atlassian Confluence Cloud | Twice-daily import of the configured spaces: pages as rendered HTML into `confluence/` | Basic auth JSON `{"email","token"}` in the secret `ConfluenceToken`; the Lambda reads `CONFLUENCE_SECRET_ARN` |
| Backstage | Hosts the 2 plugins: the frontend widget and the backend plugin that forwards to the API ([Chat widget](chat-widget.md)) | Host `app-config.yaml`: `rag.apiBaseUrl` (the `QueryApiEndpoint` output, required), `rag.timeoutMs` (optional, 35000), `rag.sharedSecret` (optional, for mode `secret-header`); see the plugin README |
| Google Fonts (build time only) | `scripts/vendor-fonts.mjs` fetches the stylesheet and the font files once and stores them in `docs/stylesheets/fonts/`. The published site makes no runtime request to Google | none |

### CI, deploy and docs hosting

We deploy with scripts, and the docs site is built from `docs/` and hosted in our own account.

- The CI stages, jobs and checks are on the [CI pipeline](../ci-pipeline.md) page.
- A dev deploy resolves the model ARN from Bedrock, shows the diff by default, checks the account read-only with `--checks`, and deploys with `--deploy`.
- A production deploy runs 3 steps, in CI only: validate, review and production deploy.
- A quick check script and an evaluation script call a deployed API; the table names them.
- Zensical builds `docs/` into `site/`, and the docs stack publishes it to a private S3 bucket behind CloudFront. We store Mermaid and the fonts in the repository, so the site works offline and behind a firewall. We use no GitLab Pages, no GitHub Pages and no outside docs service.
- The chat has no hosting of its own: it runs only inside Backstage.

| Item | Names and files |
|---|---|
| CI definition | `.gitlab-ci.yml` |
| Dev deploy | `scripts/deploy-dev.sh` |
| Production deploy | `pnpm run deploy:validate`, `deploy:review` and `deploy:production` (`scripts/deploy-production.ts`) |
| Quick check | `scripts/quick-check.mjs` (`pnpm run quick-check`, needs `RAG_BASE_URL`) |
| Evaluation against a deployed API | `eval/run_live_eval.mjs` (`pnpm run eval:live`) |

### Sharing the AWS account

In order to keep this project apart from `project-agent`, which deploys into the same AWS account and the same Region, every stack name here carries the `Rag` prefix. Without the prefix, CloudFormation would apply this project's ingestion stack template as an update to project-agent's live stack of the same name.

A budget with no cost filter covers the whole account in AWS Budgets. Project-agent's spend would then count against this project's monthly budget, and at 100 % the Budget watcher would set the Spend stop and block every answer. The project tag filter and the project tag on every resource scope the budgets to this project's own resources and prevent this, once the tag is active in the Billing console.

The tag does not touch the account-level quotas below, which no tag can divide. Separate AWS accounts are the only full fix for these.

| Shared item | Why it stays shared | Effect when the other project is busy |
|---|---|---|
| Bedrock throughput quotas (requests and tokens per minute, per model or profile) | Applied per account and Region | `Converse` and the question embedding can be throttled, which shows as retrieval errors or higher latency, not as a budget breach |
| Lambda concurrency (the account's regional pool) | 1 pool per account; the query Lambda's reserved concurrency takes from it and also caps it | The other project's bursts can use up the unreserved pool and throttle the sync helpers and the Budget watcher; each importer reserves its own concurrency |
| Service quotas (stacks, buckets, secrets, topics) | Per account | Quota exhaustion by either project fails the other's deploy |
| IAM | 1 account, 1 set of principals | An over-broad deploy role in either project can reach the other's resources |

### What the system does not use

- No OpenSearch Serverless, Aurora with pgvector, Pinecone, Neptune or RDS vector database: S3 Vectors holds the index, and hybrid search runs on it.
- No reranking model by default: the answer path calls Bedrock Rerank only when a reranker model is set.
- No Cognito or SSO on `/query`, and no IP allowlist ([ADR-0020](../adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md)).
- No WAF.
- No customer-managed KMS key by default: the buckets use S3-managed encryption, and only the opt-in invocation logging creates 1 KMS key for its log group.
- No VPC or PrivateLink.

## Deployment

We split the deployment into 2 stacks. `RagRetrievalStack` imports 5 values from `RagIngestionStack`, and `RagIngestionStack` imports nothing from it, so the dependency runs in one direction only. To see the 5 imported values, read [The ingestion and retrieval stacks](code.md#2-application-stacks-with-a-one-way-dependency) on the Code page. A plain `cdk synth` builds the 2 stacks, and a context flag adds the docs stack.

The embedding model (the model that turns text into vectors for search) has no default in the code. The dev configuration sets Titan Text Embeddings V2, and production sets its own value. A change replaces the Knowledge Base and needs a full re-ingest.

### Operations and optional resources

Both stacks publish to one SNS topic, the ops topic, which the ingestion stack creates and which emails the alert address.

#### Alarms and observability of the retrieval stack

In order to be told when the retrieval stack fails, we set alarms, and the diagram below shows 10 of them. The 2 further groups of alarms (the feedback queue and the 3 cost alarms) are in the next 2 diagrams.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph ing["RagIngestionStack - owns the Corpus"]
        OPS["SNS OpsAlerts"]
    end

    subgraph ret["RagRetrievalStack - answers"]
        APIGW["API Gateway REST"]
        QFN["Lambda QueryFn - answer path, Node 24, reserved concurrency"]
        AUD["CloudWatch Logs /rag/audit-retrieval"]
        OBS["ObservabilityConstruct - metric filters, dashboard, 6 alarms incl. ObservabilityCapReachedAlarm, ObservabilityPermanentFailuresAlarm"]
    end

    AUD -->|"metric filters"| OBS
    OBS -.->|"6 alarms"| OPS
    APIGW -.->|"API 5xx"| OPS
    QFN -.->|"errors, throttles,<br/>p95 duration"| OPS
```

#### The feedback email

In order to tell the team about a negative rating, a Pipe (the AWS service that connects a stream to a target) reads each thumbs-down record from the feedback table and publishes one email to the ops topic. There is no limit on the number of these emails.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph ret["RagRetrievalStack - answers"]
        FB["DynamoDB FeedbackTable - NEW_AND_OLD_IMAGES stream"]
        PIPE["EventBridge Pipe FeedbackNotify - filter verdict = down, batch 1, 2 retries, max age 1 h"]
        FQ["SQS FeedbackNotifyDlq - failed records"]
        ALM["CloudWatch FeedbackNotifyDlqAlarm - 1 message in 5 min"]
    end

    subgraph ing["RagIngestionStack - owns the Corpus"]
        OPS["SNS OpsAlerts"]
    end

    FB -->|"stream, verdict<br/>down only"| PIPE
    PIPE -.->|"a record that<br/>fails 3 times"| FQ
    FQ -.->|"visible messages"| ALM
    PIPE -->|"1 email per report"| OPS
    ALM -.-> OPS
```

#### The Budget watcher

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph ing["RagIngestionStack - owns the Corpus"]
        OPS["SNS OpsAlerts"]
        STATE["DynamoDB SystemStateTable - Spend stop item"]
    end

    subgraph ret["RagRetrievalStack - answers"]
        BRK["Lambda Budget watcher - its log group and errors feed 3 alarms"]
        PROF["application inference profile - CDK copy of modelArn, tagged project=rag-system"]
        BUDG["AWS Budgets monthly - user:project rag-system filter, 100 percent starts the Budget watcher"]
        BSNS["SNS BudgetAlarmTopic - Budget watcher topic"]
        DBUD["AWS Budgets daily - alert only, tag-scoped"]
        ANOM["Cost Anomaly Detection - monitor and subscription, IMMEDIATE"]
    end

    PROF -.->|"model spend"| BUDG
    BUDG --> BSNS --> BRK
    BRK -->|"PutItem spend-stop<br/>only"| STATE
    BRK -.->|"Spend stop set,<br/>unrecognised message,<br/>Budget watcher errors"| OPS
    BUDG -.->|"50 and 80 percent,<br/>forecast 100 percent"| OPS
    DBUD -.->|"100 percent"| OPS
    ANOM -.->|"anomaly"| OPS
```

#### The opt-in parts and the docs stack

In order to score the answers offline, a person can run AgentCore Evaluations (the AWS evaluation service) on a laptop on the output of the eval runner (the script that sends the test questions). It deploys nothing. The invocation logging part, when switched on with the context setting `invocationLogging=on`, logs the Bedrock model calls of the account and Region. The evaluation schedule part, when switched on with the context setting `evalSchedule`, sends scheduled questions through `/query`. The docs stack is added only by the context flag `docsStack=true`, and it serves the Zensical site through CloudFront.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph ret["RagRetrievalStack - answers"]
        APIGW["API Gateway REST, REGIONAL - public, stage throttle best effort, X-Ray"]
        MOD["application inference profile (CDK copy of modelArn), tagged project"]
        ILC["InvocationLoggingConstruct - opt-in, context invocationLogging=on - KMS key, log group /rag/bedrock-invocations, 1 AwsCustomResource"]
        EVS["EvaluationScheduleConstruct - opt-in, context evalSchedule - scheduled run through /query"]
        AUD["CloudWatch Logs /rag/audit-retrieval"]
    end

    subgraph web["RagDocsStack - only by context flag"]
        CFD["CloudFront plus private S3 - Zensical site"]
    end

    subgraph laptop["Laptop - offline, deploys nothing"]
        AGC["pnpm run eval:score --judge agentcore - AgentCore built-in Eval judges, opt-in"]
    end

    ILC -.->|"logs Bedrock<br/>model calls in<br/>the account and<br/>Region"| MOD
    EVS -.->|"scheduled POST<br/>/query"| APIGW
    EVS -.->|"reads audit<br/>records by traceId"| AUD
    AGC -.->|"scores the eval<br/>runner output"| EVS
```

<a id="cloudwatch-alarms"></a>

### Alarms

In order to send a notification when something breaks, CloudWatch alarms publish to the ops topic. For each alarm, the [runbook](../RUNBOOK.md) gives its full id, its count, what it means and what to check or do first, and a test checks that every alarm has a row there.

## Deploy-time checks

We declare the Knowledge Base and the other resources as native CloudFormation resources. Three resources are custom resources, because CloudFormation cannot set them:

- A custom resource, always on, turns on full-text search on the vector index. The native CloudFormation
  property fails in eu-west-1 with a 403.
- A custom resource, always on, owns the guardrail that checks that an answer is grounded in the sources, because the native CloudFormation guardrail resource cannot set the grounding tier, the strictness level of that check.
- With the context setting `invocationLogging=on`, a custom resource sets Bedrock model invocation logging.
  CloudFormation has no resource type for it.

To see what `cdk synth` and the deploy tools check before a deploy, such as the EU-only model rule and the vector index mode, see the diagram below.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    CTX[CDK context: modelArn, nonAnswerCheckModelArn,<br/>apiProtection none or secret-header,<br/>indexWarnAfterHours,<br/>rerankerModelArn,<br/>guardrailTier, embeddingModelArn] --> SYN{cdk synth}
    ENVC[contracts/query-settings.ts<br/>every QueryFn setting] --> SYN
    SYN -->|assertEuModelArn -<br/>eu. only| STACKS[2 stacks: RagIngestionStack,<br/>RagRetrievalStack<br/>+ RagDocsStack only with<br/>docsStack=true]
    SYN -->|unknown apiProtection<br/>or guardrailTier,<br/>env var not in the contract,<br/>sourceImport concurrency over 40,<br/>syncSchedulesEnabled with sourceMock| STOP[synth fails]
    STACKS --> NATIVE[S3 Vectors Knowledge Base, Lambda, API GW, DynamoDB,<br/>Step Functions, InputOutputGuardrail - native CDK]
    PRE[deploy-dev.sh --checks /<br/>pnpm run deploy:review] --> RES{checkModelRegion<br/>GetInferenceProfile destinations}
    RES -->|all in<br/>EU_INFERENCE_REGIONS| DEP[deploy]
    RES -->|any other Region| REF[refuse]
    REV[pnpm run deploy:review -<br/>production] --> IDXM{indexModeVerdict<br/>vector index mode}
    IDXM -->|ENHANCED, or no<br/>index yet - warn| DEP
    IDXM -->|any other mode| REF
```

### How the checks behave

- If we move to a Managed Knowledge Base, we declare it with the native type, not a custom resource.
- An application inference profile has a random ID, so the check that model ARNs start with `eu.` cannot see where it routes. In order to stop a call leaving the EU, the deploy tools read the profile's destinations and refuse any Region outside the allowed EU list.
- In order to keep the query Lambda's settings in one place, they are all declared in the query settings file, `contracts/query-settings.ts`. `cdk synth` fails when the code uses a setting that the file does not list, and the Lambda fails when it starts if a required setting is missing.
- Hybrid search runs only on an `ENHANCED` vector index. The production deploy review reads the index mode with
  the S3 Vectors SDK and refuses any other mode. On a first deploy there is no index yet, so it only warns.

## Languages and dependencies

We list the languages we use, the packages the code depends on directly and the risks of each dependency. We write everything we run in TypeScript, and Python only builds the docs site. The lock files hold the exact resolved versions, so this page names a version only where we hold a package back on purpose.

### The languages

We write the query Lambda that answers questions, the ingestion Lambdas that import and index the pages, the stacks of the AWS CDK (the Cloud Development Kit that defines our infrastructure), the scripts and the 2 plugins for Backstage, the company's documentation website, in TypeScript.

Every Node Lambda runs Node.js 24.

None of our own Lambdas runs Python. The CDK `BucketDeployment` helper Lambda does; it exists only in `RagDocsStack`, the optional stack that publishes this docs site, and runs on `python3.13`, the runtime that the installed `aws-cdk-lib` sets.

| Language | Where | Runtime |
|---|---|---|
| TypeScript | `src/`, `ingestion/` ([ADR-0025](../adr/0025-ingestion-runs-on-nodejs.md)), `infra/`, `scripts/`, `frontend/` | Node.js 24: `engines` in `package.json`, `Runtime.NODEJS_24_X` on every Node Lambda |
| Python | The docs builder (`requirements-docs.txt`) | Python 3.14 (`.python-version`, used by pyenv and the CI image); the docs builder needs 3.11 or newer, and the toolchain check accepts any of those |

#### Why TypeScript

TypeScript lets 1 language hold the contracts, the infrastructure and the layering rules, so the compiler and the tests check them together.

- The API reply, the errors and the interfaces are TypeScript types. An error is a value of a closed union, so the compiler finds every place that must handle a new error kind.
- The infrastructure and the Lambda share 1 settings file: CDK writes the variables and the Lambda reads them.
- A lint rule blocks AWS SDK imports in the core and the modules, and an architecture test blocks the modules from importing implementations. Both checks need the code and the rule in 1 language.
- CDK is TypeScript first. Other languages reach CDK through a translation layer (jsii), and the CDK tests synthesise the stacks in the same run as the Lambda tests.
- Backstage, the company's documentation website, is built with TypeScript and React, so its plugins are TypeScript.

Python stays only because Zensical, which builds this site, is a Python package, so we keep 2 toolchains, and 1 script checks both and prints the fix for each failure.

| What | Where |
|---|---|
| Error union | `src/core/errors/errors.ts`; `ERROR_PRESENTATION` in `src/modules/serving/query-handler.ts` (AGENTS.md rule 4) |
| Settings file | `contracts/query-settings.ts`; `toQueryLambdaEnv`, `readQuerySettings` |
| Layering checks | `no-restricted-imports` in `eslint.config.mjs`; `tests/architecture/no-aws-in-core.architecture.test.ts` (AGENTS.md rule 3) |
| CDK tests | `tests/architecture/` |
| Toolchain check | `./scripts/toolchain-check.sh`, which reads `.nvmrc`, `packageManager` in `package.json`, `.python-version` and `requirements-docs.txt` |

#### The rule for a new dependency

We add a library or framework only when it removes more code than it adds. We do not ban any framework by name, and a new dependency needs the Owner's approval.

| What | Where |
|---|---|
| Rule | AGENTS.md rule 11; [ADR-0014](../adr/0014-a-library-must-remove-more-code-than-it-adds.md) |

### Install roots and toolchain

In order to install the code and its tools, we use pnpm, a package manager, with 2 independent install roots. Each root is a folder with its own `package.json`, its own lock file and an install that fails when the lock file is out of date. The root builds the backend and the CDK app, and `frontend/` builds the 2 Backstage plugins. The setting `minimumReleaseAge` in both `pnpm-workspace.yaml` files sets how old a release must be before we install it (10080 minutes, 7 days), and every dependency is the newest release that passes it, except where the Lambda runtime or the Backstage host decides the major version.

??? example "The pnpm install roots"

    ```mermaid
    flowchart TD
      P["pnpm install roots"] --> R["package.json<br/>backend src/ and CDK infra/"]
      P --> F["frontend/package.json<br/>the 2 Backstage plugins"]
      F --> BF["backstage-plugin-rag<br/>frontend plugin"]
      F --> BB["backstage-plugin-rag-backend<br/>backend plugin"]
    ```

| Root | Manifest and lock file | What it builds |
|---|---|---|
| Backend and infra | `package.json`, `pnpm-lock.yaml` | `src/`, `ingestion/`, `infra/`, `eval/`, `scripts/` |
| Frontend | `frontend/package.json`, `frontend/pnpm-workspace.yaml`, `frontend/pnpm-lock.yaml` | Both Backstage plugins (`packages/*`) |
| Docs | `requirements-docs.txt` (pip, no lock file) | The Zensical docs site |

| Concern | Choice | Declared in |
|---|---|---|
| Release age | `minimumReleaseAge: 10080` (10080 minutes, 7 days) | `pnpm-workspace.yaml`, `frontend/pnpm-workspace.yaml` |
| Package manager | pnpm, pinned by `packageManager`; `pnpm install --frozen-lockfile` in CI | `package.json`, `.gitlab-ci.yml` |
| Node | `node:24` image in CI; `engines.node >= 24` in the frontend; `Runtime.NODEJS_24_X` on every Lambda | `.gitlab-ci.yml`, `frontend/package.json`, the Lambda constructs |
| TypeScript | `target ES2022`, `module` and `moduleResolution` `NodeNext`, `strict`, `noUnusedLocals` and `noUnusedParameters` | `tsconfig.json` |
| Test runner | Vitest; globs `src/**/*.test.ts`, `contracts/**/*.test.ts`, `ingestion/**/*.test.ts`, `eval/**/*.test.ts`, `infra/**/*.test.ts`, `tests/**/*.test.ts` | `vitest.config.ts` |
| Linter | ESLint flat config with `typescript-eslint`. The root config has 1 rule, `no-restricted-imports`, which bans AWS SDK and CDK imports in `src/core/**`, `src/modules/**` and `ingestion/core/**`; the architecture test `tests/architecture/no-aws-in-core.architecture.test.ts` covers the rest of the layering. Root lint excludes `frontend/**`, which has its own config with the `jsx-a11y` and `react-hooks` plugins | `eslint.config.mjs`, `frontend/eslint.config.mjs` |
| Infrastructure | AWS CDK v2; the app runs through `tsx`, with no compile step for synth | `cdk.json` (`pnpm exec tsx infra/app.ts`) |
| Docs generator | Zensical, classic theme, Mermaid through `pymdownx.superfences`, `theme.font: false` | `mkdocs.yml`, `requirements-docs.txt` |
| CI | GitLab CI: 5 `validate` jobs, then the manual review and production deploy | `.gitlab-ci.yml`, [CI pipeline](../ci-pipeline.md) |

### Backend and infrastructure packages

The runtime dependencies are 13 AWS SDK v3 packages and 1 HTML parser. Every Node Lambda bundles its own copy of these packages instead of the runtime's built-in SDK, so the SDK version we pin is the version that runs.

| Package | Why we use it |
|---|---|
| `@aws-sdk/client-bedrock` | `GetGuardrail` in the grounding guardrail check, which reads the guardrail (`scripts/grounding-guardrail-check.ts`) |
| `@aws-sdk/client-bedrock-agentcore` | `Evaluate` for the judges, the Amazon Bedrock AgentCore evaluators that score answers in the evaluation (`eval/agentcore-judges.ts`) |
| `@aws-sdk/client-bedrock-agent` | `GetIngestionJob` and `ListIngestionJobs` (`ingestion/aws/inspection.ts`, `ingestion/aws/clients.ts`) |
| `@aws-sdk/client-bedrock-agent-runtime` | `Rerank` (`src/implementations/bedrock/converse-generation.ts`; the Rerank client in `client.ts`) |
| `@aws-sdk/client-bedrock-runtime` | `ApplyGuardrail`, `Converse` (the answer, the question rewrite and the check that finds non-answers) and `InvokeModel` (the question embedding) (`src/implementations/bedrock/`, `src/implementations/s3vectors/hybrid-retrieval.ts`) |
| `@aws-sdk/client-cloudwatch` | `PutMetricData` for the metric that reports the age of the index (`ingestion/aws/freshness-metric.ts`) |
| `@aws-sdk/client-cloudwatch-logs` | The audit log (`src/implementations/cloudwatch/cloudwatch-audit-log.ts`) |
| `@aws-sdk/client-dynamodb` | Base client for the checks of the daily question limit and the Spend stop, the read of the index age, and the storage of feedback and conversation questions and answers |
| `@aws-sdk/lib-dynamodb` | Document client, so implementations never touch a raw `AttributeValue` (`src/implementations/dynamo/client.ts`) |
| `@aws-sdk/client-s3` | Corpus objects, state files and conditional writes (`ingestion/aws/corpus-store.ts`, `state-store.ts`, `s3-conditional.ts`) |
| `@aws-sdk/client-secrets-manager` | `GetSecretValue` for the source tokens (`ingestion/aws/secrets.ts`) |
| `@aws-sdk/client-sfn` | `DescribeExecution` and `StartExecution` (`ingestion/aws/inspection.ts`, `ingestion/handlers/index-consumer.ts`) |
| `@aws-sdk/client-s3vectors` | `QueryVectors` for hybrid search, which ranks by the meaning of the question and by its exact words (`src/implementations/s3vectors/`); `GetIndex` for the index mode check of the deploy review (`scripts/deploy-production.ts`) |
| `htmlparser2` | HTML parsing in `eval/draft-evaluation-set.ts`, which drafts candidate evaluation questions from the Confluence pages, stored as HTML |

The development dependencies build, test and lint the code.

| Package | Why we use it |
|---|---|
| `aws-cdk-lib`, `constructs` | All infrastructure constructs; to see the AWS services they create, read the [services](#aws-services-used-and-why) page |
| `aws-cdk` | The `cdk` command line (`pnpm run synth`, the deploy scripts) |
| `esbuild` | Bundles each Node Lambda at synth |
| `typescript` | `pnpm run typecheck`. Held at version 6: `typescript-eslint` does not support 7 yet |
| `tsx` | Runs `infra/app.ts` directly as the CDK app |
| `vitest`, `@vitest/coverage-v8` | Unit and architecture tests; coverage of the ingestion tests (`pnpm run test:coverage:ingestion`) |
| `eslint`, `typescript-eslint` | The flat-config lint |
| `jsonata` | Evaluates the JSONata expressions of the sync step functions in the test simulator that runs those step functions locally (`tests/support/asl-simulator.ts`). Held at version 1: version 2 makes `evaluate` async, which needs a rewrite of the simulator |
| `@types/node` | Matches the Node 24 Lambda runtime (`types: ["node"]` in `tsconfig.json`) |

### Frontend packages

The frontend workspace holds the 2 Backstage plugins, and its root adds TypeScript, Vitest, ESLint and its React plugins for lint and tests. To see what each plugin does, read the [chat widget](chat-widget.md) page.

| Package | Plugin | Why we use it |
|---|---|---|
| `@backstage/core-plugin-api` | frontend | Plugin and API registration |
| `@material-ui/core`, `@material-ui/icons` | frontend | The Material UI v4 components and icons that the Backstage host uses |
| `react-markdown` (exact pin) | frontend | Renders the model's Markdown answer |
| `react`, `react-dom`, `react-router-dom` (peers) | frontend | Provided by the host |
| `@testing-library/react`, `@testing-library/jest-dom`, `@testing-library/user-event` (dev) | frontend | Component tests |
| `jsdom` (dev) | frontend | Vitest DOM environment. Held at version 25: version 31 reports CSS support for `field-sizing`, so 1 chat test needs a new setup |
| `@backstage/backend-plugin-api` | backend | Backend plugin registration and the sign-in check |
| `express` (exact pin) | backend | The Backstage backend router |

### Python package

The Python docs builder is a pip requirements file with no lock file; it pins each package with `==`.

| Package | Pin | Why we use it |
|---|---|---|
| `zensical` | `==0.1.4` | Builds `docs/` into `site/`, with the classic theme and the Markdown extensions. CI installs it from `requirements-docs.txt` in the `documentation` job |

### Code we store in the repository

We store 2 third-party assets in the repository, because the docs must render offline and behind a firewall. No package manager tracks them, so `pnpm audit` cannot see them, and a refresh is a manual copy.

| Asset | Version | Detail |
|---|---|---|
| `docs/javascripts/mermaid.min.js` (3,565,102 bytes) | Mermaid 11.16.0, the version string in the bundle | It loads before the theme's own loader, which stops the theme from fetching Mermaid from unpkg at view time |
| `docs/stylesheets/fonts/*.woff2` and `fonts.css` | Inter, Newsreader and IBM Plex Mono, latin and latin-ext subsets | Downloaded from Google Fonts by `scripts/vendor-fonts.mjs`, run by hand to refresh |

### Risks

We rate each risk. High means a change can lose data or break production, medium means a version mismatch can break a build, and low means upkeep only.

#### S3 Vectors has only raw CloudFormation resources (high)

Amazon S3 Vectors, the AWS service that stores the vector index, holds the production index. CDK has no higher-level construct for it, so we use the raw resources for the vector bucket (the container that holds the index) and the index (the searchable store of document vectors), and CDK makes no checks on them. Chunking, the way the Knowledge Base splits each document into pieces for the index, cannot change after the data source exists, and a change to the non-filterable metadata keys replaces the index. Root `AGENTS.md` lists the settings that cannot change in place.

| What | Where |
|---|---|
| Resources | `CfnVectorBucket`, `CfnIndex`, `nonFilterableMetadataKeys` in `infra/constructs/s3-vectors-kb-construct.ts` |

#### The answer's XSS safety is a dependency default (high)

The chat renders the model's answer with `react-markdown`, a package that turns Markdown into page elements, and the answer comes from employee-written documents. `react-markdown` escapes raw HTML unless a plugin such as `rehype-raw` turns it back on, and the frontend source has no `rehype-raw`, no `dangerouslySetInnerHTML` and no `skipHtml` override. Adding `rehype-raw` would turn a malicious corpus document into script in a colleague's browser, a stored cross-site scripting (XSS) attack, where a page runs an attacker's script in the reader's browser, from a one-line dependency change. No test covers this, so a reviewer must reject `rehype-raw`, `dangerouslySetInnerHTML` and `skipHtml={false}` in the chat code.

#### Material UI v4 in the Backstage plugin (medium)

The plugin uses the legacy v4 line of Material UI, because the targeted Backstage version forces it, so that part of the frontend uses an unmaintained UI toolkit. We replace it when the Backstage host moves to its new UI library.

#### Node 24 for build and run (low)

CI builds on Node 24, the frontend requires Node 24 or newer, and every Node Lambda runs Node 24, while bundling runs on the CI or laptop Node. A Node API that the Lambda runtime lacks fails when the Lambda starts a new instance (a cold start), not in `pnpm run check`, so we keep the same major version everywhere.

#### Held-back upgrades (low)

We hold back TypeScript 7 because `typescript-eslint` does not support it yet, `jsonata` 2 because `evaluate` becomes async and the simulator needs a rewrite, and `jsdom` 31 because it reports CSS support for `field-sizing`, which breaks 1 chat test.

#### Security audit of dependencies (low)

In order to find known vulnerabilities, CI runs `pnpm audit --prod --audit-level=high`, which checks the production dependencies for advisories of high severity or above, in both install roots. This is an accepted risk for 1 react-router advisory in the frontend, because every Backstage release still requires react-router 6.

| What | Where |
|---|---|
| Accepted advisory | `auditConfig.ignoreGhsas` in `frontend/pnpm-workspace.yaml` |

#### Every Node Lambda bundles its own AWS SDK (low)

The query Lambda that answers questions, the Budget watcher Lambda that sets the Spend stop, the eval runner that scores the evaluation set, and the 7 ingestion Lambdas bundle the pinned AWS SDK clients. The artefacts are larger, and an AWS SDK security fix needs a redeploy of every function, not only a runtime update. We accept this, because the functions then run the pinned SDK version.

The 7 ingestion Lambdas are:

- 2 importer Lambdas that copy pages into the Corpus bucket.
- 2 cleanup Lambdas that remove the stored content of a source by prefix (its state files, Corpus objects and source lock).
- 3 Lambdas that accept, finalise and consume an index request, the queue message that an import sends after its last write.

| What | Where |
|---|---|
| Setting | `bundling: { externalModules: [] }` on each function; `ingestionFunction` for the ingestion Lambdas |

## Where the exact names live

| Section | Exact names |
|---|---|
| The system on AWS | Stacks in `infra/app.ts`, `infra/ingestion-stack.ts` and `infra/retrieval-stack.ts`. Sources set by context `gitlabProjects` or `confluenceSpaces` (source names `gitlab` and `confluence`, `n` in the lock and input). `docs/assets/diagrams/build_sync_architecture.py` builds the sync image. |
| Deployment | The schedules are `DISABLED` until `syncSchedulesEnabled=true`, and `ScheduleDlq` is the schedule dead-letter queue. The ops topic is `OpsAlerts`, and it emails the address in context `opsAlertEmail`. The state table is `SystemStateTable`. The docs stack is `RagDocsStack`, added by `--context docsStack=true`. `contracts/query-settings.ts` holds `parseQueryContext` and `toQueryLambdaEnv`. The embedding model is context `embeddingModelArn` (read D-22 before you change it). Sync resources are in `infra/ingestion-stack.ts`, and each importer's reserved concurrency is `sourceImport.<source>.concurrency`. The feedback email has no daily cap (D-270). The feedback endpoint is `/feedback`, and `FeedbackNotifyDlqAlarm` watches the dead-letter queue of the feedback-email Pipe. |
| Deploy-time checks | AGENTS.md rules 1 and 2. The 3 exceptions are `AwsCustomResource`. The full-text one is `TextSearchConfig` (`UpdateMetadataConfiguration`, `infra/constructs/s3-vectors-kb-construct.ts`). The logging resource is in `infra/constructs/invocation-logging-construct.ts`, and `GroundingGuardrail` is in `infra/constructs/query-guardrails.ts`. The managed type is `Type: MANAGED` (ADR-0028). The review command is `pnpm run deploy:review`, with `indexModeVerdict` in `scripts/deploy-production.ts`. The dev checks run with `scripts/deploy-dev.sh --checks`. |
| Mermaid check | `pnpm run lint:mermaid` (`scripts/lint-mermaid.mjs`) checks every diagram on this page. |
