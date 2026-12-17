# System diagrams

In order to show how the system is built, we draw it from the code: the 2 application stacks, `RagIngestionStack` and `RagRetrievalStack`, and the optional docs stack. To read the same design in words, with the code cited, read the [architecture reference](architecture.md).

The deployment diagrams show what the CDK code declares, and the sequence diagrams show what the code does at run time.

---

## The system on AWS

The picture below shows both paths across the AWS services: the question path and the sync path.

<div role="region" aria-label="The question and sync paths across AWS services. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/architecture-full.png"><img src="../assets/slides/architecture-full.png" alt="The question and sync paths across AWS services" style="width: 1200px; max-width: none;"></a>
</div>

In order to keep data in the EU, both stacks run in eu-west-1. A Bedrock inference profile (the AWS routing name for a model) can send a model call to another EU Region, and the optional Rerank model (it reorders search results) runs in eu-central-1.

To see every Lambda of the sync and what each one does, read [Deployment](#2-deployment). To see the alarms, the cost controls and the feedback email, read [Operations and optional resources](#operations-and-optional-resources).

### A question (`RagRetrievalStack`)

In order to answer a question, the query Lambda searches the vector index and then calls the model through the Bedrock Converse API. The search is a hybrid search, which combines vector search with keyword search.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 40, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    BS["Backstage - frontend plugin and backend plugin<br/>outside AWS"]
    subgraph ret["RagRetrievalStack"]
        APIGW["API Gateway REST, REGIONAL<br/>POST /query, POST /feedback<br/>no authorizer, apiProtection none by default"]
        QFN["Lambda QueryFn<br/>Node 24, reserved concurrency"]
        BR["Bedrock - Converse with the application inference profile,<br/>a CDK copy of modelArn tagged project,<br/>Non-answer check"]
        GRIO["Bedrock InputOutputGuardrail, in the Converse call -<br/>prompt attack and content filters on the question,<br/>PII mask on the answer: 6 types,<br/>not names, emails, phones or usernames"]
        GR["Bedrock grounding Guardrail -<br/>contextual grounding only, ApplyGuardrail"]
        SEC["Secrets Manager ProxySecret<br/>secret-header mode only"]
        CONV[("DynamoDB ConversationTable<br/>last turns, logical expiry")]
        FB[("DynamoDB FeedbackTable")]
        AUD["CloudWatch Logs<br/>/rag/audit-retrieval"]
    end
    subgraph ing["RagIngestionStack"]
        VI["S3 Vectors index<br/>vector plus full-text search"]
        EMB["Bedrock embedding model<br/>the Knowledge Base's own, EMBEDDING_MODEL_ARN"]
        STATE[("DynamoDB SystemStateTable<br/>source records,<br/>Spend stop, question counters")]
    end
    RRK["Bedrock Rerank, eu-central-1<br/>optional, rerankerModelArn"]

    BS -->|"POST /query, POST /feedback<br/>(shared secret header in mode secret-header)"| APIGW --> QFN
    QFN -->|"QueryVectors, hybrid"| VI
    QFN -->|"embed the question"| EMB
    QFN -->|"Converse"| BR
    QFN -->|"in the Converse call"| GRIO
    QFN -->|"ApplyGuardrail"| GR
    QFN -.->|"read once per<br/>cold start"| SEC
    QFN -.->|"optional"| RRK
    QFN -->|"GetItem, PutItem -<br/>follow-up turns"| CONV
    QFN -->|"read source records<br/>and Spend stop, update count"| STATE
    QFN -->|"PutItem verdicts"| FB
    QFN -->|"1 audit record"| AUD
```

### The sync (`RagIngestionStack`)

The sync machines and the queue exist only when at least one source is configured. In order to keep the index in line with the pages, each source is imported on a schedule and then indexed. Each source has its own schedule, which starts the ImportSource step function (it imports the changed documents), and neither source waits for the other. When every project or space has been imported without a call that may still write, ImportSource sends an index request to an SQS queue (SQS is the AWS queue service) that both sources share, and a consumer Lambda starts a run of the IndexSource step function (it indexes the imported documents) for each request.

The source lock is a record in the DynamoDB system state table that locks the source, so that only one sync of that source runs at a time. A scheduled import skips while a running import or an active indexing job of its source holds the source lock.

For each source, an ImportSource execution imports and stores the documents and sends an index request, and an IndexSource execution then indexes them. ImportSource keeps the source lock in DynamoDB for IndexSource when it sends the request, and IndexSource takes the lock over. Failures show as an email for each failed run and as the freshness alarm for each source.

<div role="region" aria-label="The sync on AWS: 1 ImportSource execution and 1 IndexSource run per source, 1 shared queue, 1 Knowledge Base. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/diagrams/sync-architecture.svg"><img src="../assets/diagrams/sync-architecture.svg" alt="The sync on AWS: 1 ImportSource execution and 1 IndexSource run per source, 1 shared queue, 1 Knowledge Base. Each row runs from left to right: import, store, index request, indexing. Dashed boxes are executions. The DynamoDB box below the rows holds the source lock. The orange band marks where failures show: an email for each failed run and the freshness alarm for each source." style="width: 1900px; max-width: none;"></a>
</div>

To see every state of the 2 sync machines, read [Sync machines, state by state](#6-sync-machines-state-by-state).

---

## 1. How the code depends on itself

We keep the core (`core/`) in the middle, the interfaces (the types in `src/modules/interfaces`) around it and the implementations (the code in `src/implementations`) outside, and every arrow reads as "depends on". No production file in `modules/` imports from `implementations/`, only `implementations/` touch AWS, and one wiring file, `compose.ts`, names the implementations. To see the rules behind these dependencies, read [The shape of the code](architecture.md#the-shape-of-the-code) in the architecture reference.

### Who depends on whom: the API entry, the wiring file and the application

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph edge["API entry - src/implementations/serving"]
        ENTRY["entry.ts - Lambda handler"]
        LH["lambda-handler.ts - shared secret, origin, content type, JSON decode, auditRejected"]
    end

    subgraph compose["Wiring file"]
        CMP["compose.ts - createProductionApp"]
        ENVC["contracts/query-settings.ts - every setting, readQuerySettings"]
    end

    subgraph modules["Application - src/modules, no AWS"]
        SRV["serving/query-handler.ts - checks the body, toResponse, toAuditRecord"]
        FBH["serving/feedback-handler.ts - /feedback, checks the body"]
        SB["serving/session-binding.ts - binds a session to x-rag-user"]
        RTR["answer-path/answer-path.ts - answer path, QueryOutcome"]
        POL["answering/answer-policy.ts - finalise"]
        CNV["conversation/conversation.ts - open, record after the Answer policy"]
    end

    ENTRY --> CMP
    ENTRY --> LH
    LH --> SRV
    LH --> FBH
    SRV --> SB
    CMP --> ENVC
    CMP --> RTR
    CMP --> POL
    SRV --> RTR
    RTR --> POL
    CMP --> CNV
    RTR --> CNV
```

### The application calls the interfaces, and everything depends on `core/`

The application calls 8 of the query Lambda's 9 interfaces directly. The 9th, `Retriever`, is called by `ConverseGeneration`, not by the application. The answer path opens the Conversation before generation and records the question and its answer after the Answer policy.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    subgraph edge["API entry - src/implementations/serving"]
        LH["lambda-handler.ts - shared secret, origin, content type, JSON decode, auditRejected"]
    end

    subgraph modules["Application - src/modules, no AWS"]
        SRV["serving/query-handler.ts - checks the body, toResponse, toAuditRecord"]
        FBH["serving/feedback-handler.ts - /feedback, checks the body"]
        RTR["answer-path/answer-path.ts - answer path, QueryOutcome"]
        POL["answering/answer-policy.ts - finalise"]
        CNV["conversation/conversation.ts - open, record after the Answer policy"]
    end

    subgraph interfaces["Interfaces - src/modules/interfaces, no AWS"]
        PR["AnswerGeneration - generate returns Draft"]
        PFG["FreshnessCheck"]
        PC["CostGuard"]
        PG["Grounding"]
        PA["NonAnswerCheck"]
        PAU["AuditLog"]
        PF["Feedback"]
        PCS2["ConversationStore"]
    end

    CORE["core/ - Result, entities, errors"]

    LH --> PAU
    FBH --> PF
    SRV --> PAU
    RTR --> PFG
    RTR --> PC
    RTR --> PR
    RTR --> CNV
    CNV --> PCS2
    POL --> PG
    POL --> PA

    modules --> CORE
    interfaces --> CORE
```

### Implementations implement the interfaces

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    subgraph interfaces["Interfaces - src/modules/interfaces, no AWS"]
        PR["AnswerGeneration - generate returns Draft"]
        PFG["FreshnessCheck"]
        PC["CostGuard"]
        PG["Grounding"]
        PA["NonAnswerCheck"]
        PAU["AuditLog"]
        PF["Feedback"]
        PCS["ConversationStore"]
    end

    subgraph implementations["Implementations - src/implementations, AWS confined here"]
        A0["bedrock/converse-generation.ts - the answer path - retriever, optional Rerank, Converse with the guardrail"]
        AH["s3vectors/hybrid-retrieval.ts - hybridRetriever, embedding and QueryVectors, toPassage, implements Retriever"]
        ACS["dynamo/dynamo-conversation-store.ts - GetItem and PutItem"]
        AFG["dynamo/dynamo-freshness-check.ts"]
        A4["dynamo/dynamo-cost-guard.ts"]
        A5["bedrock/guardrails-grounding.ts - ApplyGuardrail"]
        A6["bedrock/bedrock-non-answer-check.ts"]
        A8["cloudwatch/cloudwatch-audit-log.ts"]
        A9["dynamo/dynamo-feedback.ts"]
        AF["fake/ - test doubles"]
    end

    CORE["core/ - Result, entities, errors"]

    A0 -.implements.-> PR
    A0 -->|"retriever, hybrid"| AH
    ACS -.implements.-> PCS
    AFG -.implements.-> PFG
    A4 -.implements.-> PC
    A5 -.implements.-> PG
    A6 -.implements.-> PA
    A8 -.implements.-> PAU
    A9 -.implements.-> PF
    AF -.implement.-> interfaces

    implementations --> CORE
```

### The query Lambda's wiring file names the implementations

In tests, a separate file, `tests/support/fake-answer-path.ts`, builds the answer path from 5 fake implementations, including the Conversation store, so no AWS call is made.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    CMP["compose.ts - createProductionApp"]
    CFK["tests/support/fake-answer-path.ts - tests only"]

    subgraph fakes["Fakes - src/implementations/fake, no AWS"]
        F1["fake-answer-generation.ts"]
        F2["fake-cost-guard.ts"]
        F3["fake-grounding.ts"]
        F4["fake-freshness-check.ts"]
        F5["fake-conversation-store.ts"]
    end

    subgraph implementations["Implementations - src/implementations, AWS confined here"]
        A0["bedrock/converse-generation.ts - the answer path - retriever, optional Rerank, Converse with the guardrail"]
        AFG["dynamo/dynamo-freshness-check.ts"]
        A4["dynamo/dynamo-cost-guard.ts"]
        A5["bedrock/guardrails-grounding.ts - ApplyGuardrail"]
        A6["bedrock/bedrock-non-answer-check.ts"]
        A8["cloudwatch/cloudwatch-audit-log.ts"]
        A9["dynamo/dynamo-feedback.ts"]
        AH["s3vectors/hybrid-retrieval.ts - hybridRetriever"]
        ACS["dynamo/dynamo-conversation-store.ts - ConversationTable"]
        ASEC["secrets/extension-secret.ts - secret-header mode only"]
    end

    CMP --> A0
    CMP --> AH
    CMP --> ACS
    CMP --> AFG
    CMP --> A4
    CMP --> A5
    CMP --> A6
    CMP --> A8
    CMP --> A9
    CMP --> ASEC
    CFK --> F1
    CFK --> F2
    CFK --> F3
    CFK --> F4
    CFK --> F5
```

---

## 2. Deployment

We split the deployment into 2 stacks. `RagRetrievalStack` imports 5 values from `RagIngestionStack`, and `RagIngestionStack` imports nothing from it, so the dependency runs in one direction only. To see the 5 imported values, read [Application stacks with a one-way dependency](architecture.md#2-application-stacks-with-a-one-way-dependency) in the architecture reference. A plain `cdk synth` builds the 2 stacks, and a context flag adds the docs stack.

The embedding model (the model that turns text into vectors for search) has no default in the code. The dev configuration sets Titan Text Embeddings V2, and production sets its own value. A change replaces the Knowledge Base and needs a full re-ingest.

### Sync resources

#### The sync machines and the importers

Each of the 2 sources has its own schedule, ImportSource execution, importer and cleanup Lambda, whereas the queue, the acceptance Lambda, IndexSource and the Knowledge Base are shared. The importers, the cleanup Lambdas and the Knowledge Base always exist, while the sync machines and their schedules exist only when a GitLab project or a Confluence space is configured. Each importer has its own reserved concurrency (a fixed number of runs that AWS keeps for that Lambda), set per source.

Each source has a schedule that starts ImportSource. The schedules are `DISABLED` until the Deployer sets the context setting `syncSchedulesEnabled=true`. When a schedule cannot start ImportSource, it puts the event on the schedule dead-letter queue, a queue that keeps events that failed to start.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph lg["Source gitlab"]
        SCHG["EventBridge Scheduler - Schedule-gitlab, 03:00 and 12:00 UTC"]
        SFG["Step Functions ImportSource - execution for gitlab, 1 child per project, timeout"]
        LGL["Lambdas - GitLab importer and GitLab cleanup, 15 min each"]
    end
    subgraph lc["Source confluence"]
        SCHC["EventBridge Scheduler - Schedule-confluence, 03:00 and 12:00 UTC"]
        SFC["Step Functions ImportSource - execution for confluence, 1 child per space, timeout"]
        LCF["Lambdas - Confluence importer and Confluence cleanup, 15 min each"]
    end
    ACC["Lambda - acceptance, actions acquireImport and acceptIndexRequest, 30 s"]
    Q["SQS index request queue - SendIndexRequest of each ImportSource, DLQ after 5 receives"]
    CONS["Lambda consumer - batch 1, starts IndexSource run source-import id"]
    SFI["Step Functions IndexSource - 1 run per index request, timeout"]
    FIN["Lambda FinaliseResult - commit or release, 30 s"]
    KB["Bedrock Knowledge Base - 1 data source per prefix"]

    SCHG -->|"start"| SFG
    SCHC -->|"start"| SFC
    SFG -->|"ImportBatch,<br/>cleanup"| LGL
    SFC -->|"ImportBatch,<br/>cleanup"| LCF
    SFG -->|"AcquireImport"| ACC
    SFC --> ACC
    SFG --> Q
    SFC --> Q
    Q --> CONS -->|"start run"| SFI
    SFI -->|"AcceptIndexRequest"| ACC
    SFI -->|"StartIngestionJob,<br/>poll"| KB
    SFI -->|"FinaliseResult"| FIN
```

#### What the importers and the Knowledge Base use

The 2 importer Lambdas write the corpus and the state files to S3, and each call checks the source lock at its start and before every state write, which includes the write that precedes a batch of corpus writes. A batch already in flight finishes. The Knowledge Base reads the 2 indexed prefixes and writes the vectors.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    subgraph ing["RagIngestionStack - owns the Corpus"]
        direction LR
        BUCK["S3 corpus bucket - gitlab/, confluence/ indexed, ingestion-state/ 1 state file per project or space, not indexed - versioned, old versions expire"]
        FRESH["DynamoDB SystemStateTable - Source lock and source records, Spend stop, counters"]
        VB["S3 vector bucket and index - float32, 1024 dims, cosine, full-text search on AMAZON_BEDROCK_TEXT"]
        TSC["AwsCustomResource TextSearchConfig - UpdateMetadataConfiguration"]
        KB["Bedrock Knowledge Base - VECTOR on S3_VECTORS, one data source per prefix, embedding model from embeddingModelArn"]
        LGL["Lambda - GitLab importer and cleanup, scope run plus GitLab adapter, 15 min"]
        LCF["Lambda - Confluence importer and cleanup, scope run plus Confluence adapter, 15 min"]
        GLT["Secrets Manager GitlabToken - read_api token, filled by hand"]
        CFT["Secrets Manager ConfluenceToken - email and token JSON, filled by hand"]
    end

    TSC -->|"turns on<br/>full-text search"| VB
    LGL -->|"changed bodies, metadata files,<br/>1 state file per project"| BUCK
    LCF -->|"1 state file per space"| BUCK
    LGL -.->|"reads the Source lock"| FRESH
    LCF -.-> FRESH
    KB --> VB
    KB --> BUCK
    LGL -.->|"read token"| GLT
    LCF -.->|"read token"| CFT
```

#### Alarms of the ingestion stack

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 220, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    subgraph ing["RagIngestionStack - owns the Corpus"]
        direction LR
        LGL["Lambda - GitLab importer, scope run plus GitLab adapter, 15 min"]
        LCF["Lambda - Confluence importer, scope run plus Confluence adapter, 15 min"]
        SFN["Step Functions ImportSource - 1 execution per source, 12 hour timeout"]
        SFI["Step Functions IndexSource - 1 run per request, 24 hour timeout"]
        DLQ["SQS ScheduleDlq - a schedule that could not start ImportSource"]
        QDLQ["SQS IndexSourceDlq - a request the consumer could not start"]
        KB["Bedrock Knowledge Base - VECTOR on S3_VECTORS, one data source per prefix, embedding model from embeddingModelArn"]
        OPS["SNS OpsAlerts"]
    end

    LGL -.->|"errors,<br/>duration,<br/>held-back documents,<br/>unreadable project or space"| OPS
    LCF -.-> OPS
    SFN -.->|"failed import email,<br/>timed out, aborted"| OPS
    SFI -.->|"failed index email, timed<br/>out, aborted, stale<br/>freshness, queue age"| OPS
    DLQ -.-> OPS
    QDLQ -.-> OPS
    KB -.->|"documents failed<br/>in an ingestion<br/>job"| OPS
```

### Answering resources

To see what the query Lambda calls (the models, the guardrails, the vector index, the optional Rerank model, the shared secret and the tables), see [A question](#a-question-ragretrievalstack) above. In order to show how a request reaches the query Lambda, we draw the API and the settings that the Lambda reads from its environment.

#### The API and the environment contract

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph ret["RagRetrievalStack - answers"]
        APIGW["API Gateway REST, REGIONAL - public, stage throttle best effort, X-Ray"]
        ENVC["contracts/query-settings.ts - the only source of QueryFn env vars"]
        QFN["Lambda QueryFn - answer path, Node 24, reserved concurrency"]
    end

    APIGW --> QFN
    ENVC -->|"toQueryLambdaEnv<br/>writes env at synth"| QFN
```

#### The query Lambda reads the vector index, the embedding model, Rerank and the secret

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    subgraph ing["RagIngestionStack - owns the Corpus"]
        VB["S3 vector index - hybrid search"]
        EMB["Bedrock embedding model - the Knowledge Base's own, EMBEDDING_MODEL_ARN"]
    end

    subgraph ret["RagRetrievalStack - answers"]
        QFN["Lambda QueryFn - answer path, Node 24, reserved concurrency"]
        SEC["Secrets Manager ProxySecret - secret-header mode only"]
    end

    subgraph central["eu-central-1"]
        RRK["Bedrock Rerank - only with rerankerModelArn"]
    end

    QFN -->|"embed the<br/>question"| EMB
    QFN -->|"QueryVectors -<br/>hybrid"| VB
    QFN -.->|"Rerank,<br/>optional"| RRK
    QFN -.->|"read once per<br/>cold start"| SEC
```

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

---

## 3. Sequence: document ingestion

In order to follow a sync in detail, the diagrams below take one scheduled run for one source, GitLab or Confluence. Each schedule starts an ImportSource execution, and its input names the source. A Distributed Map (a Step Functions state that runs many child executions) runs a child execution for each project or space, and each child execution calls the importer Lambda, which reads one project or space and writes the changed documents to S3 in one scope run, the shared import routine for one project or space. When every project or space has been imported without a call that may still write, ImportSource sends an index request to the shared SQS queue, and the consumer Lambda starts a run of the IndexSource step function for each request.

The source lock names its owner, either the import run or the index run, and it expires a fixed time after the import start. When IndexSource starts, its first step, `AcceptIndexRequest`, moves the source lock to the index run, and the expiry moves to a fixed time after the IndexSource start. A scheduled import that finds the source locked skips it and sends no email. To see the full design, including the Bedrock limit of 1 active ingestion job per Knowledge Base, read [the sync design](sync-design.md), and for the failure cases read [the failure modes](failure-modes.md).

IndexSource retries a refused start of the Bedrock ingestion job 3 times, 300 s apart, and if the start still fails, IndexSource sends an email. It then releases the source lock, unless the outcome is unknown or a job of its own data source is active, in which case it keeps the lock (see [the outcomes of FinaliseResult](#the-outcomes-of-finaliseresult)).

In order to stop citing content that has been withdrawn, the Confluence importer lists the pages that carry the deprecated label in each space, and when a newer version of a stored document is held back, the scope run marks the document as deprecated in its stored metadata file (the small file stored next to each document), so the retrieval filter drops that document from answers.

### ImportSource locks the source or skips

`AcquireImport` has 3 endings: the run
continues, skips with no email, or fails with an email when the acceptance Lambda itself fails.

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 130, "actorMargin": 30, "messageMargin": 25}}}%%
sequenceDiagram
    participant EB as EventBridge Scheduler
    participant EA as ImportSource
    participant AC as Acceptance Lambda
    participant DDB as DynamoDB source lock and source record
    participant SNS as SNS OpsAlerts

    EB->>EA: Schedule-n starts 1 execution - source n
    EA->>EA: SelectSource - the projects or spaces, concurrency and limits are fixed at synth
    EA->>AC: AcquireImport - scheduled lock check
    AC->>DDB: conditional put of lock#n, owner import#run, expiry 45,000 s
    alt previous execution still running, or a source indexing job is active
        EA->>EA: Skipped - no email
    else source lock taken
        Note over EA: the projects or spaces follow in the next diagram
    else the acceptance Lambda fails after 3 retries
        EA->>DDB: Release - only if this run is the owner
        EA->>SNS: NotifyFailure - email RAG sync: import failed, then ImportFailed
    end
```

### ImportProjectsOrSpaces runs a child execution per project or space

Each child execution calls the importer Lambda until it answers complete or failed. If the importer returns an answer the state machine does not recognise, or fails after the throttle retries, the child reports that a call may still write, and the parent execution waits before it releases the source lock.

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 130, "actorMargin": 30, "messageMargin": 25}}}%%
sequenceDiagram
    participant EA as ImportSource
    participant CH as Child execution of 1 project or space
    participant EX as Importer Lambda - scope run plus adapter

    EA->>CH: ImportProjectsOrSpaces - Distributed Map, at most sourceImport.n.concurrency children at once
    loop until the importer returns complete or failed
        CH->>EX: ImportBatch - source, project or space, owner
        EX-->>CH: more, retry, complete or failed
        alt retry
            CH->>CH: WaitForRetryAfter - retryAfterSeconds, then the next call
        else more
            CH->>CH: the next call
        end
    end
    alt complete with partial, or failed with ListingUnavailable or DocumentReadFailed
        CH-->>EA: ReturnImportResult - project or space, status, partial or error
    else an error after the throttle retries, or a result the Choice does not accept
        CH-->>EA: ReturnUnsafeWrites - status unsafe, a call may still write
    end
```

### An importer call works on one project or space

When the importer Lambda starts a call, it first checks the source lock in DynamoDB, then reads the state file of the project or space from S3 and marks itself there as the owner (the owner mark, the entry in the state file that shows which importer call is working on that project or space), and then moves the in-flight documents of a call that died to be fetched again. The call then ends in one of the ways below.

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant EX as Importer Lambda - scope run plus adapter
    participant SRC as GitLab or Confluence API
    participant S3 as S3 corpus and state files
    participant DDB as DynamoDB source lock and source record

    EX->>DDB: read lock#n - LockLost if another owner, expired or draining
    EX->>S3: read ingestion-state/n/project-or-space.json with its ETag - a live owner mark of another call is ScopeOwned
    opt nothing is left to do
        EX-->>EX: return complete with 0 writes
    end
    EX->>S3: with in-flight keys or work - take the owner mark, conditional write, in-flight keys of a dead call move to refetch
    EX->>SRC: list the changes of this project or space only, or resume the saved listing
    opt Confluence -
        EX->>SRC: list the space's content labels, then the pages labelled deprecated
    end
    Note over EX,S3: removals and changed documents are handled in batches, as the next diagram shows
    alt the time margin is reached
        EX->>S3: save the listing, clear the owner mark
        EX-->>EX: return more
    else the source asks for a wait
        EX-->>EX: return retry with retryAfterSeconds
    else the project or space cannot be listed
        EX-->>EX: return failed - ListingUnavailable, the project or space is unreadable
    else a listed document cannot be read
        EX-->>EX: return failed - DocumentReadFailed, the import is incomplete
    else every document is handled
        EX->>S3: move the cursor, drop the listing, clear the owner mark
        EX-->>EX: return complete - partial or not
    end
```

### The scope run handles each batch of up to 25 documents

The owner check comes before each batch, so a call that
lost the source lock writes nothing more. A document that fails a check is held back, not written.

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant EX as Importer Lambda - scope run plus adapter
    participant SRC as GitLab or Confluence API
    participant S3 as S3 corpus and state files
    participant DDB as DynamoDB source lock

    loop each batch of documents
        EX->>SRC: read each document
        alt not UTF-8, or metadata file malformed or over the metadata budget
            EX->>EX: hold the document back, log RAG_INGEST_HELD_BACK
            opt an older version is stored -
                EX->>S3: set deprecated true in its stored metadata file
            end
        end
        EX->>DDB: check the owner of lock#n - LockLost stops the call
        EX->>S3: write the state file with the batch's keys as in-flight
        EX->>S3: put body and metadata file with a condition, only if SHA changed
        EX->>S3: write the state file - new versions, SHA and ETag values, in-flight emptied
    end
```

### ImportSource cleans up, then sends the index request or fails

When every child execution of the Map has ended, the run checks whether any child reported that an importer call may still write. If one did, the run goes to the failure path, waits for the fixed drain period (960 s) so that any call that may still write has ended, and then releases the source lock. Otherwise it cleans up removed content and then picks one of 3 endings. On some failure paths the run waits for the drain period before it releases the source lock; on others it releases the lock at once. To see every ending, read the [ImportSource state diagram](#importsource).

- When no importer call may still write, ImportSource sends an index request, whether the import is complete or incomplete. The request has 5 keys: `source`, `importId`,
  `snapshotCapturedAt`, `importComplete` and `partial`. ImportSource then ends, and IndexSource becomes the owner of the same
  source lock.
- A listed document that cannot be read makes the import incomplete and sends no email. The request carries
  `importComplete=false`, so the Last complete sync does not move.
- Cleanup skips a removed project or space when another call holds a live owner mark, and `deferred` counts those skips. A value over 0 fails the run as `CleanupDeferred` and drains.
- An unreadable project or space keeps its documents, and the import completes with `partial=true`.
- When every project or space is unreadable, the import fails with `ListingUnavailable`.
- If ImportSource cannot send the index request after 3 tries with the same message, it releases the source lock, sends the "import failed" email and ends as failed. If the request did reach the queue, the consumer starts IndexSource, whose `AcceptIndexRequest` step finds the source lock gone and fails with `LockLost`, which sends a second email, "index failed".

### The consumer starts IndexSource, which owns the source lock and runs the ingestion job

When the queue holds an index request, the consumer Lambda starts an IndexSource run, which checks the request, starts the Bedrock ingestion job and polls it every 60 s until it ends.

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant Q as SQS index request queue
    participant CO as Consumer Lambda
    participant IS as IndexSource
    participant AC as Acceptance Lambda
    participant DDB as DynamoDB source lock
    participant KB as Bedrock Knowledge Base

    Q->>CO: 1 message, batch 1 - the index request
    CO->>IS: start run source-import id - a duplicate request starts nothing new
    IS->>AC: AcceptIndexRequest - check the request, move lock#n from import#id to index#name
    Note over IS,AC: LockLost, RequestRejected or a Lambda error after 3 retries - Notify, IndexFailed
    IS->>KB: StartIngestionJob - ClientToken SHA-256 of the run name
    Note over IS,KB: Conflict, ServiceQuotaExceeded or Throttling - native retry 3 times, 300 s apart. Any start error that remains goes to FinaliseResult
    IS->>DDB: RecordIndexJob - save indexJobId on lock#n
    Note over IS,DDB: a failed save - Notify, IndexFailed, the lock is kept
    loop until terminal - no poll limit
        IS->>IS: WaitJob - 60 s
        IS->>KB: GetJob - a transient error waits for the next poll, any other error goes to FinaliseResult
    end
    Note over IS,KB: the job ended - FinaliseResult decides the outcome
```

To see what each ending of the job does to the Last complete sync, the source lock and the email, read [The outcomes of FinaliseResult](#the-outcomes-of-finaliseresult).

---

## 4. Sequence: question to answer

In order to answer a question, we send each request from API Gateway (the AWS service that receives the HTTP call) to the query Lambda. The picture of the answer generation on AWS shows the AWS services that a query Lambda run calls.

<div role="region" aria-label="Answer generation on AWS: API Gateway, the steps of 1 query Lambda run, S3 Vectors, Bedrock and the DynamoDB tables. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/diagrams/answer-generation.svg"><img src="../assets/diagrams/answer-generation.svg" alt="Answer generation on AWS: API Gateway, the steps of 1 query Lambda run, S3 Vectors, Bedrock and the DynamoDB tables" style="width: 1900px; max-width: none;"></a>
</div>

[![A single search and answer compared with an agent loop](../assets/slides/no-agent-loop.png)](../assets/slides/no-agent-loop.png)

[View the steps](../assets/slides/no-agent-loop.gif)

We answer each question with one search and one model call, not with an agent loop (the comparison above). The question path below highlights the query Lambda.

[![The question path, with the query Lambda and its index age read and check of the Spend stop and daily cap highlighted](../assets/slides/access-routes.png)](../assets/slides/access-routes.png)

Every question takes the same steps. Before any model call, the query Lambda reads how old the index is and checks the Spend stop and the daily question cap in `SystemStateTable`. It then opens the conversation, Bedrock generates an answer through the Converse API, the Answer policy checks it, and the Lambda records the question and its answer.

The result is one outcome, a `QueryOutcome`, which holds either the answer or a Refusal, with the index age and the retrieved sources. The query Lambda's serving code (the code in `src/modules/serving` that turns the outcome into an HTTP reply) uses that outcome twice.

First it writes the audit record, and if that write fails, the request is refused. Then it builds the response. To read each step in words, read [The question path end to end](architecture.md#the-question-path-end-to-end) in the architecture reference.

<div role="region" aria-label="The runtime sequence of one question, from the API to the reply. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/question-path.png"><img src="../assets/slides/question-path.png" alt="The runtime sequence of one question, from the API to the reply" style="width: 1200px; max-width: none;"></a>
</div>

[View the steps](../assets/slides/question-path.gif)


<div role="region" aria-label="Each check can end the request with a refusal. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/refusal.png"><img src="../assets/slides/refusal.png" alt="Each check can end the request with a refusal" style="width: 1200px; max-width: none;"></a>
</div>

[View the steps](../assets/slides/refusal.gif)

### The request is checked

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant U as Browser - Backstage chat widget
    participant BP as Backstage backend plugin - router.ts
    participant GW as API Gateway REST - public
    participant L as QueryFn - lambda-handler and handleQuery
    participant A as CloudWatch audit log

    U->>BP: POST /query with text and, for a follow-up, x-rag-session-id
    BP->>BP: check the Backstage sign-in, build new headers with the x-rag-user hash
    alt 1 question already in flight for this user, 18 in flight in total, or no question allowance left (burst 5, refills 10 a minute)
        BP-->>U: 429 with Retry-After
    else admitted
        BP->>GW: POST /query, plus x-rag-shared-secret in secret-header mode
    end
    GW->>L: proxy event
    L->>L: secret-header mode only - check x-rag-shared-secret
    L->>L: check the origin and the content type, decode the JSON body - handleQuery then checks the text
    alt missing or wrong shared secret
        L->>A: auditRejected - best effort
        L-->>U: 403 request/forbidden
    else browser origin not allowed
        L->>A: auditRejected - best effort
        L-->>U: 403 request/disallowed-origin
    else content type is not application/json
        L->>A: auditRejected - best effort
        L-->>U: 415 request/unsupported-media-type
    else body is not JSON, or text is missing, not a string or over the length limit
        L->>A: auditRejected - best effort
        L-->>U: 400 request/malformed
    else valid
        Note over L,A: the request goes to the answer path - next diagram
    end
```

### The index age read and the check of the Spend stop and the daily cap

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant L as QueryFn - lambda-handler and handleQuery
    participant R as AnswerPath.run
    participant DF as DynamoDB SystemStateTable - source records
    participant DC as DynamoDB SystemStateTable - spend-stop and count

    opt secret-header mode and a session token sent -
        L->>L: openSession - a session id signed for another User starts a new Conversation
    end
    L->>R: run with the request deadline
    R->>DF: Index age - strongly consistent read of the last complete syncs
    alt status read fails or has unprocessed keys
        DF-->>R: unknown index age and readError
        Note over R: audit record carries indexReadError, answering continues
    else status read succeeds
        DF-->>R: index updatedAt, stale, partial
    end
    R->>DC: check of the Spend stop and the daily cap - strong read of the Spend stop, then one conditional counter update
    alt over cap or Spend stop
        DC-->>R: blocked
        Note over R: outcome is cost/over-cap or cost/spend-stop with index
    else allowed - one unit used
        Note over R,DC: generation follows in the next diagram
    end
```

### The generation: Converse with hybrid search

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant R as AnswerPath.run - with Conversation and ConverseGeneration
    participant CT as DynamoDB ConversationTable
    participant B as Bedrock - models (embedding in eu-west-1, Converse through the eu. profile)
    participant SV as S3 Vectors index
    participant RR as Bedrock Rerank - eu-central-1

    opt a sessionId was sent
        R->>CT: GetItem - the last turns, an expired ttl or a fault starts a new session
        R->>B: Converse - rewrite the follow-up into a standalone question, for retrieval only
    end
    R->>B: InvokeModel - embed the question with the Knowledge Base's embedding model
    R->>SV: QueryVectors - vector plus keyword on AMAZON_BEDROCK_TEXT, top k numberOfResults, or rerankCandidates when rerankerModelArn is set, deprecated filtered
    SV-->>R: passages fused with RRF - vector-only with hybridFallback while the text field builds
    opt rerankerModelArn set
        R->>RR: Rerank the passages - keeps passagesToModel
    end
    R->>B: Converse - Evidence numbered, input-output guardrail in-call, answer cites markers
    B-->>R: Draft - cited subset, or an empty Draft on an input block or unknown marker
```

### The Answer policy, the audit record and the response

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 112, "actorMargin": 14, "messageMargin": 25}}}%%
sequenceDiagram
    participant U as Browser - Backstage chat widget
    participant L as QueryFn - lambda-handler and handleQuery
    participant R as AnswerPath.run - with AnswerPolicy and Conversation
    participant G as Bedrock grounding Guardrail
    participant B as Bedrock - model (eu. profile)
    participant CT as DynamoDB ConversationTable
    participant A as CloudWatch audit log

    R->>G: Answer policy - the single grounding check, ApplyGuardrail with source, Question and answer
    G-->>R: grounded or intervened - an answer clamped at 5000 characters counts as not grounded -
    opt Non-answer check wired
        R->>B: does the answer answer the Question - on a fault the answer continues, with a step -
    end
    R->>CT: PutItem - record the turn after the Answer policy, a refused turn with an empty answer, a fault sets sessionSaveFailed
    R-->>L: one QueryOutcome - result, index, retrievedSources
    L->>A: toAuditRecord - outcome, status, citedUris, retrievedSources, steps, latencyMs, sessionHash, hybridFallback, sessionSaveFailed
    alt audit write fails
        L->>L: log audit-delivery-failed - ObservabilityAuditDeliveryFailedAlarm -
        L-->>U: 502 - the request is refused
    else audit written
        L-->>U: toResponse - answer or Refusal, citations, index, traceId, sessionId
    end
```

---

## 5. Data flow: a document becomes a retrievable chunk

In order to make a GitLab Markdown file searchable, the importer reads the file when its content has changed and writes it, with its metadata file, to S3. The Knowledge Base then splits the text into chunks and turns each chunk into a vector. When a newer version of a stored document is held back, the scope run marks the document `deprecated: true` in its metadata file, and at question time the retrieval filter drops that document. To see each stage, read [The RAG pipeline, stage by stage](architecture.md#the-rag-pipeline-stage-by-stage) in the architecture reference. To follow one sample page through these stages, read [From a sample document to a cited answer](code-tour.md#from-a-sample-document-to-a-cited-answer) in the code tour. To see where personal data flows, read [Personal data and retention](data-flow-inventory.md).

---

## 6. Sync machines, state by state

In order to show every state of the 2 sync step functions, ImportSource and IndexSource, each box in the 2 flowcharts uses the name of a state in the synthesised definition, which is the name the AWS console shows. The CDK construct ids are `ImportSource` and `IndexSource`.

- ImportSource runs an execution for each source. Its input names the source, and it has a timeout. It has 15 top-level states, and its child execution has 5 states.
- IndexSource runs a run for each index request, with a timeout. It has 10 states.

<div role="region" aria-label="The import phase on AWS: 1 ImportSource execution per source, 1 child per project or space, the S3 corpus and the 3 endings. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/diagrams/sync-import.svg"><img src="../assets/diagrams/sync-import.svg" alt="The import phase on AWS: 1 ImportSource execution per source, 1 child per project or space, the S3 corpus and the 3 endings" style="width: 1900px; max-width: none;"></a>
</div>

### ImportSource

Solid arrows are the normal path; dotted arrows are caught errors. The machine has 3 endings: `Skipped` and `RequestSent` succeed, and `ImportFailed` follows a failure and an email.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 40, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  SS["SelectSource"] --> AI["AcquireImport<br/>acceptance Lambda"]
  AI --> AQ{"Acquired?"}
  AQ -->|no| SK(["Skipped<br/>no email"])
  AQ -->|yes| MAP["ImportProjectsOrSpaces<br/>Distributed Map, 1 child per project or space"]
  MAP --> IS{"ImportSafe?"}
  IS -->|a child unsafe| MD["MarkDraining<br/>draining and drainUntil on lock#n"]
  IS -->|no child unsafe| CL["CleanupRemovedContent<br/>cleanup Lambda, no round cap"]
  CL --> IR{"ImportResult?"}
  IR -->|cleanup more| CL
  IR -->|cleanup done,<br/>a removed scope deferred| MD
  IR -->|safe| SR["SendIndexRequest<br/>SQS"]
  IR -->|every project or space unreadable,<br/>or invalid result| RL["Release<br/>delete lock#n if owner"]
  SR --> RS(["RequestSent<br/>lock kept for IndexSource"])
  MD --> DR["DrainBeforeRelease<br/>wait for the drain"] --> RL
  RL --> NF["NotifyFailure<br/>RAG sync: import failed"] --> IF(["ImportFailed"])
  AI -.error.-> RL
  MAP -.Map Run failed.-> MD
  CL -.error.-> MD
  SR -.send failed after 3 retries.-> RL
  MD -.error - no wait, no release,<br/>lock kept to expiry plus the drain.-> NF
```

### The ImportSource child execution

`ImportProjectsOrSpaces` starts a child execution for each
project or space. Each child execution calls the importer until it gets a final answer. It has 2 endings, and the parent execution drains
when any child ends in `ReturnUnsafeWrites`, because a call may still write.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 40}}}%%
flowchart TD
  IB["ImportBatch<br/>importer Lambda"] --> IC{"ImportComplete?"}
  IC -->|more| IB
  IC -->|retry| WR["WaitForRetryAfter"] --> IB
  IC -->|complete, or failed ListingUnavailable<br/>or DocumentReadFailed| RIR(["ReturnImportResult"])
  IC -->|anything else| RU(["ReturnUnsafeWrites"])
  IB -.error after throttle retries.-> RU
```

<div role="region" aria-label="The index phase on AWS: the index request queue, 1 IndexSource run per request, the Bedrock ingestion job and the FinaliseResult outcomes. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/diagrams/sync-index.svg"><img src="../assets/diagrams/sync-index.svg" alt="The index phase on AWS: the index request queue, 1 IndexSource run per request, the Bedrock ingestion job and the FinaliseResult outcomes" style="width: 1900px; max-width: none;"></a>
</div>

### IndexSource

The consumer Lambda starts a run for each index request. `Finished?` sends an ended job (COMPLETE, FAILED
or STOPPED) to `FinaliseResult`, then reads its outcome. An error before the job exists, or a failed save of the job id, goes straight to `Notify`. A start or status error goes to
`FinaliseResult`, which decides whether the source lock is released or kept.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 40}}}%%
flowchart TD
  AR["AcceptIndexRequest<br/>acceptance Lambda: lock import# to index#"] --> SJ["StartIngestionJob<br/>retry Conflict, Quota, Throttling 3 x 300 s"]
  SJ --> RJ["RecordIndexJob<br/>indexJobId on lock#source"]
  RJ --> WJ["WaitJob 60 s"] --> GJ["GetJob"] --> FN{"Finished?"}
  FN -->|job running| WJ
  FN ---->|job ended| FR["FinaliseResult<br/>FinaliseResult Lambda"]
  SJ -.start error.-> FR
  GJ -.transient error.-> WJ
  GJ -.other error.-> FR
  FR --> FN
  FN -->|indexed, superseded,<br/>import incomplete| DN(["Done"])
  FN -->|any other outcome| NT["Notify<br/>RAG sync: index failed"]
  AR -.error - LockLost, RequestRejected.-> NT
  RJ -.error, lock kept.-> NT
  FR -.Lambda error.-> NT
  NT --> FL(["Failed: IndexFailed"])
```

### The outcomes of FinaliseResult

IndexSource sends the job status and the index request to the FinaliseResult Lambda. Only the first row moves the Last complete sync: one `TransactWriteItems` call puts the source item, which holds `snapshotCapturedAt`, `indexedAt`, `jobId` and `partial`, and deletes the lock item if this run is the owner.

After the commit, the Lambda publishes the metric `LastCompleteSyncUpdated`; if the publish fails, the run still succeeds.

When the lock is kept, the next scheduled `AcquireImport` makes one Bedrock read and then takes the source lock back from the earlier run (see [The source lock](#the-source-lock)).

When the FinaliseResult Lambda itself fails after 3 retries, IndexSource sends the email and keeps the lock.

| Input | Outcome | Source lock | Email | Run ends |
|---|---|---|---|---|
| Job COMPLETE, 0 failed documents, import complete | `indexed`: Last complete sync written | deleted | no | `Done` |
| The same, but a newer import is already recorded | `superseded` | released | no | `Done` |
| Job COMPLETE, 0 failed documents, import incomplete | `released`, `importIncomplete` | released | no | `Done` |
| Job FAILED or STOPPED | `released`, `jobFailed` | released | yes | `Failed` |
| Job COMPLETE with failed documents | `released`, `documentsFailed` | released | yes | `Failed` |
| Definitive start error, no active job on this source's data source | `released`, `startRejected` | released | yes | `Failed` |
| Definitive start error, a job is active on this data source | `retained`, `activeJob` | kept | yes | `Failed` |
| Uncertain start error | `retained`, `uncertainStart` | kept | yes | `Failed` |
| Unreadable job status | `retained`, `unreadableStatus` | kept | yes | `Failed` |
| The data source cannot be inspected | `retained`, `inspectionFailed` | kept | yes | `Failed` |

### The source lock

Each source has one source lock, a record in the DynamoDB system state table that names the run that owns it. To see each transition and the expiries, read [The source lock and its recovery](sync-design.md#the-source-lock-and-its-recovery) in the sync design.

```mermaid
stateDiagram-v2
  [*] --> Free
  Free --> Import: AcquireImport
  Import --> Index: AcceptIndexRequest
  Import --> Draining: MarkDraining, an importer call may still run
  Import --> Free: Release at once, invalid or all-unreadable result, or send failed
  Draining --> Free: Release after 960 s
  Index --> Free: FinaliseResult commits or releases
  Index --> Index: outcome unknown, lock kept, 1 email
  Import --> Import: a new run takes over after expiry plus 960 s
  Draining --> Import: a new run takes over after drainUntil
  Index --> Import: a new run takes over, no active job
  Import: Import, owner import#run
  Draining: Draining, draining true and drainUntil set
  Index: Index, owner index#run
```

### Alarms that watch the sync machines

In order to be told when a sync machine fails or stops, we set these alarms. To see the rest of the design in words, read [the ingestion path](sync-design.md#the-ingestion-path-end-to-end).

- `FinaliseResult` publishes a metric of the last complete sync after the commit; if the publish fails, the run still succeeds. The freshness alarm of each source fires when that metric stops. That alarm covers a failed, timed-out, aborted, incomplete or often skipped run, and a schedule that never fired.
- Separate alarms watch each machine's timed-out and aborted runs, the schedule dead-letter queue, the age of the oldest request in the queue and the queue's dead-letter queue. A failed ImportSource run sends its own email, so it has no failed-run alarm. The timed-out ImportSource alarm means the 12 h timeout.

---

## 7. Cost control

In order to limit what the model costs, we set a Daily question cap for all users and a Spend stop. Before each question reaches the model, the query Lambda checks the Spend stop item and then updates the counter in the DynamoDB system state table. A question that passes both uses up one unit of the Daily question cap, and every question counts the same. A question that either one rejects gets HTTP 429 and does not increase the counter. The cap is the context setting `dailyCap`. To see what `dailyCap` means, read the [configuration reference](../deploy/configuration-reference.md); to see its production value, read [Fill the deployment file](../deploy/prepare.md#fill-the-deployment-file).

### The Daily question cap

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TB
    Q[Question] --> GATE[Check of the Spend stop and the daily cap: strong read of the Spend stop<br/>then one conditional counter update]
    KS[(Spend stop item: set)] -.strongly consistent GetItem.-> GATE
    GATE -->|over cap or Spend stop| BLOCK[429 - no model call]
    GATE -->|under cap| GEN[Generate, Answer policy]
    BLOCK -.ObservabilityCapReachedAlarm<br/>when over cap.-> OPS[OpsAlerts]
```

### The monthly budget, the Spend stop and the alarms

In order to stop spending when the monthly budget is used up, we set a monthly AWS budget. When the actual spend reaches 100 % of it, AWS Budgets sends a notification that starts the Budget watcher Lambda, and the Budget watcher sets the Spend stop, an item in DynamoDB. From then on, every question is refused with HTTP 429 until a person clears the Spend stop. To see these limits in one picture, see [The Budget watcher](#the-budget-watcher). To see which model calls the cost tag covers, read [Daily question cap, Spend stop and monthly budget](cost.md#daily-question-cap-spend-stop-and-monthly-budget) on the cost page. To see what each cost alarm means and what to do first, read the [runbook](../RUNBOOK.md).

---

## 8. Deploy-time checks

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

---

## Where the exact names live

| Section | Exact names |
|---|---|
| The system on AWS | Stacks in `infra/app.ts`, `infra/ingestion-stack.ts` and `infra/retrieval-stack.ts`. Sources set by context `gitlabProjects` or `confluenceSpaces` (source names `gitlab` and `confluence`, `n` in the lock and input). `docs/assets/diagrams/build_sync_architecture.py` builds the sync image. |
| 1. How the code depends on itself | `src/modules/interfaces/` holds the 9 interface files. The wiring file is `compose.ts` (AGENTS.md rule 3). It reads its settings only through `readQuerySettings` (`contracts/query-settings.ts`). |
| 2. Deployment | The schedules are `DISABLED` until `syncSchedulesEnabled=true`, and `ScheduleDlq` is the schedule dead-letter queue. The ops topic is `OpsAlerts`, and it emails the address in context `opsAlertEmail`. The state table is `SystemStateTable`. The docs stack is `RagDocsStack`, added by `--context docsStack=true`. `contracts/query-settings.ts` holds `parseQueryContext` and `toQueryLambdaEnv`. The embedding model is context `embeddingModelArn`, and changing it is D-22. Sync resources are in `infra/ingestion-stack.ts`, and each importer's reserved concurrency is `sourceImport.<source>.concurrency`. The feedback email has no daily cap (D-270). The feedback endpoint is `/feedback`, and `FeedbackNotifyDlqAlarm` watches the dead-letter queue of the feedback-email Pipe. |
| 3. Sequence: document ingestion | The ImportSource input is `{"source":"n"}`. The scope run is `ingestion/core/scope-run.ts`. The source lock is `lock#n`, and its owner is `import#<run>` or `index#<run>`. The start call is `StartIngestionJob`. The label is `deprecated`, and the stored metadata is `deprecated: true` in the `.metadata.json` file. An unreadable project or space keeps its documents (D-74). |
| 4. Sequence: question to answer | The outcome of the answer path is `QueryOutcome` (`result`, `index`, `retrievedSources`). The grounding check runs in `AnswerPolicy` and calls `ApplyGuardrail`. Generation calls `Converse`, and the vector query is `QueryVectors`.  The `sessionId` travels in the header `x-rag-session-id`, the table is `ConversationTable`, the rewrite is in `ConverseGeneration`, and the expiry rule is D-268. `x-rag-user` carries a SHA-256 hash of the Backstage user, `signSession` signs the session token that travels in `x-rag-session-id`, and the audit field is `sessionHash`. |
| 6. Sync machines, state by state | Constructs: `infra/constructs/import-machine.ts`, `infra/constructs/import-batch-steps.ts` and `infra/constructs/index-machine.ts`. Metric `LastCompleteSyncUpdated`, log line `RAG_SYNC_METRIC_FAILED`, alarms `IndexSourceSourceFreshnessAlarmgitlab` and `IndexSourceSourceFreshnessAlarmconfluence`. Bedrock reads are `GetIngestionJob` and `ListIngestionJobs`. The index request fails with `LockLost`. The lock moves from `import#<importId>` to `index#<name>`. The consumer run name is `<source>-<import id>`. The redrive denial is `SyncNoRedrive`. The sync design is [D-265](../decision-log.md#d-265). |
| 7. Cost control | The cap is context `dailyCap` (production value: [1. Prepare, "Fill the deployment file"](../deploy/prepare.md#fill-the-deployment-file)). The org-wide decision is ADR-0007. The Spend stop is the item `spend-stop` in SystemStateTable, read with `GetItem` ([D-138](../decision-log.md#d-138)). The profile tag is `project=rag-system` (ADR-0007). Alarms: `ObservabilityCapReachedAlarm`, `CostControlBudgetWatcherUnrecognisedAlarm`, `CostControlBudgetWatcherErrorsAlarm`, `CostControlSpendStopSetAlarm`. The notices are in `infra/constructs/cost-control-construct.ts`. |
| 8. Deploy-time checks | AGENTS.md rules 1 and 2. The 3 exceptions are `AwsCustomResource`. The full-text one is `TextSearchConfig` (`UpdateMetadataConfiguration`, `infra/constructs/s3-vectors-kb-construct.ts`). The logging resource is in `infra/constructs/invocation-logging-construct.ts`, and `GroundingGuardrail` is in `infra/constructs/query-guardrails.ts`. The managed type is `Type: MANAGED` (ADR-0028). The review command is `pnpm run deploy:review`, with `indexModeVerdict` in `scripts/deploy-production.ts`. The dev checks run with `scripts/deploy-dev.sh --checks`. |
| Mermaid check | `pnpm run lint:mermaid` (`scripts/lint-mermaid.mjs`) checks every diagram on this page. |
