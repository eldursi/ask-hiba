# AWS resources

HIBA runs on the AWS resources that its CDK code declares in 2 stacks, `AskHibaIngestionStack` and `AskHibaRetrievalStack`. We read the list from the CDK code, not from a deployed account. The [AWS architecture](architecture.md) shows how the services fit together, and the [code path map](repo-explorer.html#code-path-map) in the repo explorer shows the code that runs in them.

The names on this page are the names that the 2 stacks create. A dev branch copy puts its suffix after the base name of every fixed name, for example `AskHibaIngestionStack-<suffix>`, `ask-hiba-docs-<suffix>`, `ask-hiba-query-api-<suffix>` and `/ask-hiba/audit-retrieval-<suffix>`; names that CloudFormation generates already carry the stack name. [One copy per branch](../deploy-dev-from-a-laptop.md#one-copy-per-branch) lists them and the variables that hold them.

## Amazon Bedrock Knowledge Bases

The first column of the tables in this page holds construct IDs. CloudFormation builds the logical ID from the construct path plus a hash, for example `S3VectorsKbVectorBucketF84D2AB0` for `VectorBucket`.

The system has 1 classic `VECTOR` Bedrock Knowledge Base, which reads the Corpus bucket and builds the Index in Amazon S3 Vectors. We declare every part of it as a native CloudFormation resource. We use 1 data source for each indexed prefix, the S3 folder such as `gitlab/` that the data source reads, because a classic S3 data source accepts at most 1 inclusion prefix. Chunking and the embedding model cannot change in place ([stage 2](sync-reference.md#stage-2-chunking)).

| Construct ID | Resource | Detail |
|---|---|---|
| `VectorBucket` | `AWS::S3Vectors::VectorBucket` | The S3 Vectors bucket that holds the index. Deletes only when empty |
| `VectorIndex` | `AWS::S3Vectors::Index` | `dataType: float32`, `dimension: 1024`, `distanceMetric: cosine`; `nonFilterableMetadataKeys: ['AMAZON_BEDROCK_TEXT','AMAZON_BEDROCK_METADATA','url','title','commit']`; full-text (BM25) search on `AMAZON_BEDROCK_TEXT`, set by `TextSearchConfig` |
| `TextSearchConfig` | Custom resource (CDK-provided Lambda, log group `TextSearchConfigLogs`) | Calls S3 Vectors `UpdateMetadataConfiguration` to add the full-text field on the index. Its role can call only that action, on this index. The code comment records that the CloudFormation update handler for this field fails in eu-west-1 with a 403 (measured twice on dev) |
| `KnowledgeBase` | `AWS::Bedrock::KnowledgeBase` | Name `ask-hiba-docs`, `type: VECTOR`, `storageConfiguration.type: S3_VECTORS`; embedding model from context `embeddingModelArn` |
| `KbRole` | IAM role assumed by `bedrock.amazonaws.com` | `s3vectors:` Get, List, Put, Query and DeleteVectors plus GetVectorBucket and GetIndex on this bucket and index; `bedrock:InvokeModel` on the embedding model; `s3:GetObject*` on the indexed prefixes only, plus bucket-level `s3:GetBucket*` and `s3:List*` |
| `CorpusDataSource-gitlab` | `AWS::Bedrock::DataSource` | Name `ask-hiba-docs-gitlab-sem`, inclusion prefix `gitlab/` |
| `CorpusDataSource-confluence` | `AWS::Bedrock::DataSource` | Name `ask-hiba-docs-confluence-sem`, inclusion prefix `confluence/` |
| Both data sources | | `dataDeletionPolicy: DELETE`; `SEMANTIC` chunking with the settings of [the semantic chunking ADR](../adr/0021-both-knowledge-base-data-sources-use-semantic-chunking.md) |

We use custom resources only where CloudFormation lacks a property, as for `TextSearchConfig`.

## Amazon Bedrock Guardrails

A guardrail is a Bedrock filter that checks text. We use 2.

The grounding guardrail checks the finished answer against the retrieved passages and blocks it when the grounding score is too low. The query Lambda calls it through `ApplyGuardrail`, once per answer. It uses the Standard tier through the EU guardrail profile. CloudFormation cannot set the grounding tier, so a custom resource creates the guardrail, updates it with the full policy every time, and deletes it.

The input-output guardrail checks the question for prompt attacks and harmful content, and it masks personal data in the answer. On the question, it applies the filters in the table below.

| Filter on the question | Strength | Action |
|---|---|---|
| Prompt attack | HIGH | BLOCK |
| Sexual | HIGH | BLOCK |
| Hate | HIGH | BLOCK |
| Violence | MEDIUM | BLOCK |
| Insults | MEDIUM | BLOCK |
| Misconduct | MEDIUM | BLOCK |

On the answer, it masks 6 types of personal data (address, password, AWS access key, AWS secret key, card number and UK National Insurance number) with the action ANONYMIZE. It does not mask names, emails, phones or usernames, because team names are also first names and the corpus holds only employee-readable pages. The query Lambda sends it with each answer `Converse` call, with only the question as guard content.

The setting `guardrailTier` chooses the tier of the input-output guardrail, `classic` or `standard`, which adds the EU guardrail profile; the default is in the [configuration reference](../deploy/configuration-reference.md). The grounding guardrail always uses that profile.

Each version description names the tier and a fingerprint of its policy. The fingerprint of each guardrail covers its 2 blocked messages, so a policy or message change creates a new version.

| Name | Resources | Detail |
|---|---|---|
| Grounding guardrail | `GroundingGuardrail` (a custom resource, name `ask-hiba-grounding-guardrail`) and `GuardrailVersion` | 1 `contextualGroundingPolicyConfig` filter `{ type: 'GROUNDING', threshold, action: 'BLOCK', enabled: true }`; threshold from context `groundingThreshold` |
| Input-output guardrail | `InputOutputGuardrail` (name `ask-hiba-input-output-guardrail`) and `InputOutputGuardrailVersion` | The 6 masked types of personal data |
| Tier setting | Context `guardrailTier` | `crossRegionConfig` with `eu.guardrail.v1:0` |

## Amazon Bedrock runtime APIs

We do not call `RetrieveAndGenerate` or the Knowledge Base `Retrieve` API; retrieval is the hybrid `QueryVectors` call of S3 Vectors. [Stages 5 to 8](question-path-reference.md#stage-5-retrieval) show when each call runs for a question, and [Importing and indexing](importing-and-indexing.md#how-the-sync-keeps-the-index-up-to-date) for the sync.

| API | Purpose |
|---|---|
| `InvokeModel` | Embed the question with the Knowledge Base embedding model (`EMBEDDING_MODEL_ARN`) |
| `Converse` | The answer, the follow-up rewrite and the Non-answer check |
| `Rerank` | Reranking, through a client pinned to eu-central-1; the code runs it only when a reranker model is set |
| `ApplyGuardrail` | The Grounding check |
| `StartIngestionJob`, `GetIngestionJob` | Start and poll the ingestion job in the IndexSource machine; the start call has its own retry setting for index capacity |
| `GetIngestionJob`, `ListIngestionJobs` (filter `STATUS`) | Inspect a recorded job or the active jobs before a recovery or a release, from the acceptance Lambda and `FinaliseResult` |

## Amazon S3

| Construct ID | Stack | Purpose |
|---|---|---|
| `CorpusBucket` | `AskHibaIngestionStack` | The Corpus bucket. `gitlab/` and `confluence/` hold the indexed documents, and `ingestion-state/` holds the state files (`<source>/<project or space>.json`). S3-managed encryption, all public access blocked, SSL enforced. Versioned; [Personal data and retention](data-flow-inventory.md#6-s3-retention) gives how long old versions stay. Auto-delete in dev only |
| `SeedCorpus` | `AskHibaIngestionStack`, conditional | A bucket deployment of `sample-corpus/` to `gitlab/meridian/handbook`, in dev only and only while no GitLab project is configured |
| `DocsSite/Bucket` | `AskHibaRetrievalStack` | Private documentation bucket, read by API Gateway with `docsSite=true` |

## Amazon S3 Vectors

The Index resources are in the Knowledge Base section. Before a production deploy, the deploy review (`pnpm run deploy:review`) reads the index mode with `GetIndex` and refuses an index that is not `ENHANCED`.

## Amazon DynamoDB

The 3 tables are all `PAY_PER_REQUEST`. Each has the partition key `pk` (string), except `ConversationTable`, which uses `sessionId`.

| Construct ID | Stack | Purpose |
|---|---|---|
| `FreshnessTable` | `AskHibaIngestionStack`, imported by `AskHibaRetrievalStack` | 1 item per key, as described below the table. Only counters get a `ttl` (2 days). Production has point-in-time recovery |
| `FeedbackTable` | `AskHibaRetrievalStack` | 1 item per answer (`pk = traceId`) for `/feedback` verdicts, harvested into the Evaluation set. A thumbs-down can hold an optional `category`. `ttl` expires it. Production has point-in-time recovery, as for `FreshnessTable`. A `NEW_IMAGE` stream feeds the Pipe `FeedbackNotify`. |
| `ConversationTable` | `AskHibaRetrievalStack` | Follow-ups: 1 item per conversation, the last questions and answers (`conversationWindowTurns`), with a `ttl`. No point-in-time recovery |

`FreshnessTable` has 4 kinds of key:

- `lock#<source>` is the source lock, which makes sure that only 1 sync of a source runs at a time.
- `source#<source>` is the last complete sync of the source: when its snapshot was captured, when it was indexed, the id of the Ingestion job and whether the import left out documents. The query Lambda reads it before it answers.
- `spend-stop` is the Spend stop, which blocks every answer when the monthly budget is used up.
- `count#<date>` is the question counter of that day for the Daily question cap.

To see how long each item stays, read [Personal data and retention](data-flow-inventory.md).

## AWS Lambda

The first column holds the CDK construct paths; the CloudFormation logical IDs derive from them.

| Logical ID | Runtime and limits | Purpose |
|---|---|---|
| `QueryApi/QueryFn` | Node.js 24, `queryTimeout`, 512 MB, reserved concurrency | `/query` and `/feedback`; its application deadline reserves 4 seconds for the audit write |
| `CostControl/BudgetWatcher` | Node.js 24, 30 s, 256 MB | Reads a validated Budgets notification and writes only the Spend stop item |
| `GitLabImport/Fn` | Node.js 24, 15 min, 512 MB, reserved concurrency from `sourceImport.gitlab.concurrency` (default 1) | GitLab importer, called for each project by the `CallImporter` state of ImportSource's per-project child execution |
| `ConfluenceImport/Fn` | Node.js 24, 15 min, 512 MB, reserved concurrency from `sourceImport.confluence.concurrency` (default 1) | Confluence importer, called the same way when spaces are configured |
| `GitLabImport/Cleanup/Fn`, `ConfluenceImport/Cleanup/Fn` | Node.js 24, 15 min, 512 MB | `CleanupRemovedContent`: removes the documents and the state file of projects and spaces that are not configured |
| `IndexSource/Consumer` | Node.js 24, 30 s | Reads 1 index request from SQS and starts the IndexSource run |
| `IndexSource/AcceptFn` | Node.js 24, 30 s | The acceptance Lambda: for ImportSource it locks the source, so that only 1 sync of that source runs at a time, and for IndexSource it accepts the index request |
| `IndexSource/FinaliseFn` | Node.js 24, 30 s | `FinaliseResult`: records the final outcome of every index run |
| `EvaluationSchedule/Runner` | Node.js 24, 15 min | Opt-in (context `evalSchedule`): runs the Evaluation set through `/query` and reads the audit records |
| `SourceMock/Fn` | Node.js 24, 25 s | Dev only (context `sourceMock=true`): fake GitLab and Confluence APIs behind 1 HTTP API (`SourceMock/Api`), for a sync test |
| `SeedCorpus` and `DocsSite/Deploy` handlers | CDK-provided | Asset uploads |
| S3 auto-delete handler | CDK-provided, both stacks | Dev only: empties a bucket when the stack is deleted |
| Custom resource provider (`TextSearchConfig`), ingestion stack | CDK-provided | Always: turns on full-text search on the index |
| Custom resource provider (`GroundingGuardrail`), retrieval stack | CDK-provided, 1 Lambda shared by every custom resource in the stack, logging to `GroundingGuardrailLogs` | Always: writes the grounding guardrail with its Standard tier. With context `invocationLogging=on`, the same Lambda also calls `PutModelInvocationLoggingConfiguration` |

## Amazon API Gateway

The query Lambda sits behind 1 REST API with 2 routes, `POST /query` and `POST /feedback`. With `docsSite=true`, the same API also serves the documentation site on `GET /docs` and `GET /docs/{proxy+}`, which read from S3 without the Lambda (see [Documentation hosting and endpoint parameters](#documentation-hosting-and-endpoint-parameters)). The stage throttle values are in [Limits on the question path](question-path-reference.md#limits-on-the-question-path).

CORS is off by default. When `allowedOrigins` lists exact HTTP(S) origins, API Gateway exposes a CORS OPTIONS route, which allows the session id header, and the Lambda enforces the same origin list on its own. Wildcard origins are rejected. [API access](answering.md#api-access) covers the missing authentication.

| Item | Value |
|---|---|
| Construct | `QueryApi/QueryApi` |
| REST API name and stage | `ask-hiba-query-api`, stage `prod` |
| Session header allowed on OPTIONS | `x-ask-hiba-session-id` |

## Amazon CloudWatch Logs

Every Lambda that we declare and both sync machines get an explicit log group with a fixed retention. The CDK-provided handlers for asset uploads and dev auto-delete have no explicit log group. Opt-in Bedrock model invocation logging writes to its own log group, which has its own KMS key and a data-protection policy that masks personal data on read, and a Bedrock delivery role writes to it.

| Item | Names |
|---|---|
| Audit log | `/ask-hiba/audit-retrieval` (`AskHibaRetrievalStack`) |
| Operational groups | Retention 1 month ([Personal data and retention](data-flow-inventory.md) lists each group) |
| Knowledge Base log delivery | `KbLogs` (log group), `KbLogSource` (`AWS::Logs::DeliverySource`, `logType: APPLICATION_LOGS`, named `<stackName>-kb-logs`), `KbLogDest` (`AWS::Logs::DeliveryDestination`), `KbLogDelivery` (`AWS::Logs::Delivery`) |
| Ingestion failure metric | `KbIngestionFailures` (`AWS::Logs::MetricFilter` on `$.event.resource_statistics.number_of_resources_failed`), namespace `AskHiba/Ingestion`, metric `KbDocumentIngestionFailures` |
| Invocation logging | Log group `/ask-hiba/bedrock-invocations` (context `invocationLogging=on`) |

## Amazon CloudWatch alarms and dashboard

The `Observability` construct declares a dashboard, metric filters on the audit log and a saved Logs Insights query for unanswered questions (`UnansweredQuestionsQuery`). The query Lambda and the API stage have AWS X-Ray tracing on.

Each alarm goes to the ops topic, the SNS topic that emails the alert address, on both ALARM and OK. No alarm covers a failed ImportSource or IndexSource run, because a failed run sends its own email. The [runbook](../RUNBOOK.md) lists every alarm by its full id. The [repo explorer](repo-explorer.html#ops) shows the ops and alarm paths step by step.

## Amazon SNS

| Logical ID | Purpose |
|---|---|
| `OpsAlerts` (display name `ask-hiba-ops-alerts`) | The ops topic. Context `opsAlertEmail` creates an email subscription, which AWS asks the Owner to confirm. The production file in the repository holds a placeholder address that cannot receive mail. The Pipe `FeedbackNotify` also publishes thumbs-down emails here, 1 per report, with `"report": "thumbs-down"` in the body. `AskHibaIngestionStack` owns the topic and its resource policy, which allows CloudWatch alarms, Budgets and Cost Anomaly Detection to publish. The Budgets and Cost Anomaly Detection statements apply to this account only |
| `CostControl/BudgetAlarmTopic` | Budgets to the Budget watcher; its resource policy allows `budgets.amazonaws.com` to publish |

## Amazon SQS

The sync machines call the importers synchronously, so the importers have no dead-letter queue (DLQ).

The sources share 1 index request queue: a Standard queue with SSL enforced and batch size 1. After 5 failed receives, a request goes to a DLQ. The sync schedules and the feedback email each have a DLQ too. All 3 DLQs enforce SSL, and the feedback DLQ also uses SQS-managed encryption. [Personal data and retention](data-flow-inventory.md) gives how long each queue keeps a message.

| Queue | Names |
|---|---|
| Index request queue | `IndexSource/Requests`; DLQ `IndexSource/Dlq` |
| Schedule DLQ | `ImportSource/ScheduleDlq` |
| Feedback email DLQ | `FeedbackNotifyDlq` (`FeedbackNotify/Dlq`) |

## Amazon EventBridge Scheduler and Pipes

The sync uses no EventBridge rule, because AWS calls scheduled rules a legacy feature; the opt-in eval schedule uses 1 rule.

Each schedule starts 1 ImportSource execution twice a day in UTC. The flexible window is off, and a failed start retries 2 times within 1 hour and then goes to the DLQ. The schedule role is trusted only for this account, and it can start ImportSource and send to the DLQ, nothing else. The schedules exist when at least 1 GitLab project or Confluence space is configured.

The Pipe forwards thumbs-down records to the ops topic ([Feedback on an answer](question-path-reference.md#feedback-on-an-answer)). Its role is trusted only for this account and can read that stream, publish to the ops topic, send to the DLQ and write to its log group. It has no grant on `FreshnessTable`. The Pipe logs errors at level `ERROR`, without the record.

| Item | Names |
|---|---|
| Sync schedules | `ImportSource/Schedule-gitlab` and `ImportSource/Schedule-confluence`; times in [the ingestion path](importing-and-indexing.md#how-the-sync-keeps-the-index-up-to-date) |
| Schedule role | `ImportSource/ScheduleRole` |
| Schedule settings | Context `syncSchedulesEnabled` turns the sync schedules on ([configuration reference](../deploy/configuration-reference.md)); context `sourceMock=true` cannot be combined with it |
| Eval schedule | Context `evalSchedule` |
| Feedback Pipe | `FeedbackNotify` (`AWS::Pipes::Pipe`); role `FeedbackNotify/PipeRole` |

## AWS Step Functions

The sync runs 2 Step Functions state machines, a state machine being a workflow of steps: ImportSource imports a source, and IndexSource indexes it. They exist only when at least 1 GitLab project or Confluence space is configured. Both are Standard machines with a timeout as a safety limit, and both write execution logs at the error level.

- Each has a fixed name, the stack name followed by the machine name, so that its execution role trusts Step Functions for that 1 machine only.
- The `SyncNoRedrive` managed policy denies redrive on both machines and on the child executions that ImportSource starts. The stack attaches it to no role, so it applies to the roles that the Owner attaches it to ([Limits and trade-offs](sync-lock-state-and-limits.md#limits-and-trade-offs)).

[Sync machines, state by state](sync-machines.md#sync-machines-state-by-state) lists every state.

| Item | Names |
|---|---|
| ImportSource | `ImportSource/Machine`; name `AskHibaIngestionStack-import-source` |
| Per-project or per-space child execution | Starts at `CallImporter` |
| IndexSource | `IndexSource/Machine`; name `AskHibaIngestionStack-index-source` |
| Redrive denial | `SyncNoRedrive` |
| Ownership inspection policy | `IndexSourceOwnershipInspection` |

## AWS Secrets Manager

CDK creates the 2 source token secrets in the ingestion stack with random placeholder values, even for a source with nothing configured, and the Owner fills them after the deploy. A dev deploy with the source mock creates neither, and the importers read the mock's own 2 secrets. Rotation is manual.

| Item | Where |
|---|---|
| `GitlabToken`, `ConfluenceToken` | Ingestion stack; rotation in [Sources and tokens](../sources-and-tokens.md) |

## AWS Budgets and Cost Anomaly Detection

We declare a monthly budget, a daily budget and Cost Anomaly Detection. The 2 budgets are scoped to this project with the `project=ask-hiba` cost-allocation tag (checked by architecture tests); the anomaly monitor is scoped as the table shows. [Cost](cost.md#daily-question-cap-spend-stop-and-monthly-budget) explains how the budgets interact with the Spend stop and daily question cap, and [Activate the cost tag](../deploy/hand-over.md#activate-the-cost-tag) explains how to activate the tag in Billing before relying on the Budget watcher.

| Item | Value | Names |
|---|---|---|
| Monthly budget | Notices to the ops topic at 50 % and 80 % actual and 100 % forecast; the Spend stop at 100 % actual | `CostControl/MonthlyBudget`, `budgetType: COST`, `timeUnit: MONTHLY`; context `monthlyBudgetUsd` |
| Daily budget | 1 alert at 100 % actual | `CostControl/DailyBudget`, `timeUnit: DAILY`; context `dailyBudgetUsd` |
| Anomaly detection | Each anomaly over the fixed amount goes to the ops topic immediately; the monitor watches AWS services, or the project tag in a management account, or reuses an existing monitor | `CostControl/AnomalyMonitor`, context `anomalyMonitorArn`; `CostControl/AnomalySubscription` (`IMMEDIATE`) |
| Tag filter | `project=ask-hiba` | The AWS Budgets cost filter on the tag, `user:project$ask-hiba`, in the form `user:<TagKey>$<TagValue>` |

## Documentation hosting and endpoint parameters

With documentation enabled, API Gateway reads the private documentation bucket through a role restricted to `s3:GetObject` on that bucket. `GET /docs` redirects to `GET /docs/index.html`, and `GET /docs/{proxy+}` reads the corresponding object key. S3 supplies the Content-Type. S3 403 and 404 responses return 404, other 4xx responses return 400, and server failures return 500.

Each docs method has a throttle target of 50 requests per second and a burst of 100. Query and feedback keep 3 and 10. All methods share account-level API Gateway capacity, and throttles are best effort. Binary responses use `*/*` media matching to cover browser Accept headers. There is no edge cache or Lambda for object reads.

SSM Parameter Store holds the query API URL and the optional docs URL as standard String parameters. The [configuration reference](../deploy/configuration-reference.md#endpoint-discovery) explains how Backstage uses them.

| Item | Value |
|---|---|
| Construct | `DocsSite`, in `AskHibaRetrievalStack`, only with `docsSite=true` |
| Bucket | `DocsSite/Bucket`, private, filled from the built `site/` folder on each deploy |
| Read role | `DocsSite/ReadRole`, trusted by API Gateway, `s3:GetObject` on the bucket only |
| Routes | `GET /docs` (redirect), `GET /docs/{proxy+}` (S3 object) |
| Docs throttle | 50 requests per second, burst 100 |
| Query API URL parameter | `QueryApi/QueryApiUrl`, name `/ask-hiba/query-api-url`, value `https://<id>.execute-api.eu-west-1.amazonaws.com/prod/`, on every deploy |
| Docs URL parameter | `DocsSite/DocsUrl`, name `/ask-hiba/docs-url`, value `<query API URL>docs/index.html` |
| Stack outputs | The output whose key starts with `QueryApiEndpoint`, and `DocsUrl` |
| Decision | [the documentation hosting ADR](../adr/0029-documentation-is-served-from-s3-through-the-query-api.md) |

## AWS IAM

The stacks grant these permissions:

- The Knowledge Base service role trusts Bedrock only for this account (`aws:SourceAccount`) and only for Knowledge Base ARNs (`ArnLike aws:SourceArn` on `knowledge-base/*`), which guards against the confused deputy problem.
- Each sync machine's execution role trusts Step Functions only for this account and only for that 1 machine, by its fixed name (`stateMachine:AskHibaIngestionStack-import-source` or `stateMachine:AskHibaIngestionStack-index-source`), for the same reason.
- S3 grants are per prefix. Each importer gets only its own prefix (`gitlab/*` or `confluence/*`) and state files (`ingestion-state/<source>/*`), and only the actions it calls (`s3:GetObject`, `s3:PutObject`, `s3:DeleteObject`), plus a bucket listing (`s3:ListBucket`) so that a missing key returns 404.
- The query role may read the source records (`source#<source>`) and the Spend stop (`spend-stop`), update only the question counters (`count#*`), and get and put items on the conversation table. It may query and read vectors (`s3vectors:QueryVectors`, `s3vectors:GetVectors`) on the 1 index ARN, never a wildcard.
- Only the opt-in invocation logging custom resource may pass a role (`iam:PassRole` on the delivery role ARN only), and only its own Bedrock delivery role.

## AWS STS

The dev deploy script calls `aws sts get-caller-identity` to fail early on invalid credentials. STS is not a runtime dependency.

## Amazon Bedrock AgentCore Evaluations

The opt-in Eval judge (`pnpm run eval:score --judge agentcore`) scores a run offline on a laptop. No stack deploys anything for it.

To score the answers offline, a person can run AgentCore Evaluations (the AWS evaluation service) on a laptop on the output of the eval runner. Context setting `invocationLogging=on` switches on logging of the Bedrock model calls of the account and Region, `evalSchedule` switches on scheduled questions through `/query`, and `docsSite=true` serves the Zensical site through API Gateway.

??? example "The opt-in parts and the docs site"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
    graph TD
        subgraph ret["AskHibaRetrievalStack - answers"]
            APIGW["API Gateway REST, REGIONAL - public, stage throttle best effort, X-Ray"]
            MOD["application inference profile (CDK copy of modelArn), tagged project"]
            ILC["InvocationLoggingConstruct - opt-in, context invocationLogging=on - KMS key, log group /ask-hiba/bedrock-invocations, 1 AwsCustomResource"]
            EVS["EvaluationScheduleConstruct - opt-in, context evalSchedule - scheduled run through /query"]
            AUD["CloudWatch Logs /ask-hiba/audit-retrieval"]
        end

        subgraph web["AskHibaRetrievalStack - docsSite=true"]
            CFD["API Gateway plus private S3 - Zensical site"]
        end

        subgraph laptop["Laptop - offline, deploys nothing"]
            AGC["pnpm run eval:score --judge agentcore - AgentCore built-in Eval judges, opt-in"]
        end

        ILC -.->|"logs Bedrock<br/>model calls in<br/>the account and<br/>Region"| MOD
        EVS -.->|"scheduled POST<br/>/query"| APIGW
        EVS -.->|"reads audit<br/>records by traceId"| AUD
        AGC -.->|"scores the eval<br/>runner output"| EVS
    ```

## Models

| Role | Identifier | Detail |
|---|---|---|
| Embedding | Context `embeddingModelArn`; `amazon.titan-embed-text-v2:0` in dev (`cdk.json`) and in `deployment/production.json` | 1024 dimensions. Only an eu-west-1 foundation-model ARN is accepted. A change replaces the Knowledge Base. The query Lambda embeds with the same model (`EMBEDDING_MODEL_ARN`) |
| Reranker | Context `rerankerModelArn`; no code default | The code reranks only when set; a foundation-model ARN in eu-central-1. The [configuration reference](../deploy/configuration-reference.md) gives the model that the deploys set |
| Generation | The dev default `MODEL_PROFILE_ID`; `MODEL_ARN` overrides it | The dev deploy script passes it as `--context modelArn`. `AskHibaRetrievalStack` copies it into a tagged profile, so spend carries `project=ask-hiba`. It runs `Converse`, the Non-answer check and the rewrite |

## Outside services

| Integration | Purpose | Credentials |
|---|---|---|
| GitLab (gitlab.com, or self-managed through `gitlabBaseUrl`) | Twice-daily import of employee-readable Markdown into `gitlab/`. The client uses the built-in `fetch` | An access token in the secret `GitlabToken`; the Lambda reads `GITLAB_TOKEN_SECRET_ARN`. Scope and role are in [Sources and tokens](../sources-and-tokens.md) |
| Atlassian Confluence Cloud | Twice-daily import of the configured spaces: pages as rendered HTML into `confluence/` | The secret `ConfluenceToken`; the Lambda reads `CONFLUENCE_SECRET_ARN`. The format is in [Put the tokens into their secrets](../deploy/hand-over.md#put-the-tokens-into-their-secrets) |
| Backstage | Hosts the 2 plugins: the frontend widget and the backend plugin that forwards to the API ([Chat widget](chat-widget.md)) | Host `app-config.yaml`: `askHiba.apiBaseUrl` (the `QueryApiEndpoint` output, required), `askHiba.timeoutMs` (optional, 35000); see the plugin README |

## Sharing the AWS account

The Owner states that another project, `project-agent`, deploys into the same AWS account and Region; nothing in the repository confirms it ([Status and risks](status-and-risks.md#figures-that-the-repository-does-not-record)). Every stack name here carries the `AskHiba` prefix to keep the 2 projects apart. Without the prefix, CloudFormation would apply this project's ingestion stack template as an update to project-agent's live stack named `IngestionStack`.

A budget with no cost filter covers the whole account in AWS Budgets, so project-agent's spend would count against this project's monthly budget, and at 100 % the Budget watcher would set the Spend stop and block every answer. The project tag filter and the project tag on every resource prevent this, once the tag is active in the Billing console.

The tag does not affect the account-level quotas below. Only separate AWS accounts remove this sharing.

| Shared item | Why it stays shared | Effect when the other project is busy |
|---|---|---|
| Bedrock throughput quotas (requests and tokens per minute, per model or profile) | Applied per account and Region | `Converse` and the question embedding can be throttled, which shows as retrieval errors or higher latency, not as a budget breach |
| Lambda concurrency (the account's regional pool) | 1 pool per account; the query Lambda's reserved concurrency takes from it and also caps it | The other project's bursts can use up the unreserved pool and throttle the sync helpers and the Budget watcher; each importer reserves its own concurrency |
| Service quotas (stacks, buckets, secrets, topics) | Per account | Quota exhaustion by either project fails the other's deploy |
| IAM | 1 account, 1 set of principals | An over-broad deploy role in either project can reach the other's resources |

## AWS services the system does not use

- No WAF.
- No customer-managed KMS key by default: the buckets use S3-managed encryption, and only the opt-in invocation logging creates 1 KMS key for its log group.
- No VPC or PrivateLink.
