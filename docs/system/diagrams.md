# System diagrams

This page holds all diagrams of the system, drawn from the code. They show the 2 stacks, `RagIngestionStack` and `RagRetrievalStack`. We cite the code by file and symbol in [architecture.md](architecture.md), and the [system map](system-map.md#where-it-runs) lists what runs in the dev account.

**New to the system? Read the diagrams in this order:**

1. [User journeys](journeys.md), the overview.
2. [The system on AWS](#the-system-on-aws), on this page.
3. [System map](system-map.md), the flow.
4. [Journey 1](journey-employee.md) and [Journey 2](journey-content-owner.md).
5. This page, section 4, then section 3.
6. The developer views: sections 1, 2 and 5 to 8 of this page.

**Which view answers which question:**

| Section | The question it answers |
|---|---|
| [The system on AWS](#the-system-on-aws) | Which AWS services run, and what calls what? |
| [1. Components and dependency edges](#1-components-and-dependency-edges) | Which code depends on which, and where does AWS code live? |
| [2. Deployment](#2-deployment) | Which AWS resources are in which stack, with their limits and alarms? |
| [3. Sequence: document ingestion](#3-sequence-document-ingestion) | What happens, step by step, in 1 scheduled sync? |
| [4. Sequence: question to answer](#4-sequence-question-to-answer) | What happens, step by step, to 1 question? |
| [5. Data flow: a document becomes a retrievable chunk](#5-data-flow-a-document-becomes-a-retrievable-chunk) | How does 1 GitLab file become a passage that an answer can cite? |
| [6. Sync machines, state by state](#6-sync-machines-state-by-state) | Which Step Functions states does 1 source pass through? |
| [7. Cost control](#7-cost-control) | How do the Daily question cap, the monthly budget and the Spend stop work? |
| [8. Deploy-time checks](#8-deploy-time-checks) | What do `cdk synth` and the deploy tools check? |

These diagrams show the CDK and runtime design. They do not prove which resources are deployed.

---

## The system on AWS

1 picture shows both paths across the AWS services: the question path and the sync path.

<div role="region" aria-label="The question and sync paths across AWS services. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/architecture-full.png"><img src="../assets/slides/architecture-full.png" alt="The question and sync paths across AWS services" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

The picture has 3 parts. It draws the sync Lambdas as 2 boxes, the importers and the consumer, and leaves out the 2 cleanup Lambdas, the acceptance Lambda and the finalisation Lambda; part 1 of section 2 shows all of them. The regional stacks are in eu-west-1, and EU inference profiles can route model calls to other EU Regions. The optional Rerank call runs in eu-central-1. Section 2 shows the resources in more detail.

**Part 1 of 3 - a question (`RagRetrievalStack`).** The 1 answer path is Converse with hybrid
search.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 40, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    BS["Backstage - frontend plugin and backend plugin<br/>outside AWS"]
    AIT["AI coding tool - Claude Code, Cursor, Kiro<br/>dev only, temporary"]
    subgraph ret["RagRetrievalStack"]
        MCPGW["AgentCore Gateway - test MCP gateway<br/>context mcpGateway=true, no sign-in, dev only"]
        APIGW["API Gateway REST, REGIONAL<br/>POST /query, POST /feedback<br/>no authorizer, apiProtection none by default"]
        QFN["Lambda QueryFn<br/>Node 24, 25 s, reserved concurrency 20"]
        BR["Bedrock - Converse with the tagged eu. model profile,<br/>input-output guardrail in the call,<br/>grounding guardrail ApplyGuardrail, Non-answer check"]
        CONV[("DynamoDB ConversationTable<br/>last 6 turns, logical 24 h expiry")]
        FB[("DynamoDB FeedbackTable")]
        AUD["CloudWatch Logs<br/>/rag/audit-retrieval"]
    end
    subgraph ing["RagIngestionStack"]
        VI["S3 Vectors index<br/>vector plus full-text search"]
        STATE[("DynamoDB SystemStateTable<br/>source records,<br/>Spend stop, question counters")]
    end
    RRK["Bedrock Rerank, eu-central-1<br/>optional, rerankerModelArn"]

    BS -->|"POST /query, POST /feedback<br/>(shared secret header in mode secret-header)"| APIGW --> QFN
    AIT -.->|"MCP, tool ask_the_docs"| MCPGW -.->|"POST /query"| APIGW
    QFN -->|"QueryVectors, hybrid"| VI
    QFN -->|"embed, Converse,<br/>ApplyGuardrail"| BR
    QFN -.->|"optional"| RRK
    QFN -->|"GetItem, PutItem"| CONV
    QFN -->|"read source records<br/>and Spend stop, update count"| STATE
    QFN -->|"verdicts"| FB
    QFN -->|"1 audit record"| AUD
```

**Part 2 of 3 - the sync (`RagIngestionStack`).** The sync machines and the queue exist only when at least 1 source is configured. Each source has its own schedule and its own **ImportSource** execution, and the 2 executions share no step, and neither waits for the other. After a safe import, a source sends 1 index request to 1 shared queue. A consumer Lambda then starts 1 **IndexSource** run, which indexes the source. A scheduled import skips while a running import or an active indexing job of its source holds the source lock.

Each dashed box is 1 execution. Read each row from left to right: import, store, index request, indexing. The DynamoDB box below the rows holds the source lock that passes from ImportSource to IndexSource. The orange band marks where failures show: 1 email per failed run, and the freshness alarm per source.

<div role="region" aria-label="The sync on AWS: 1 ImportSource execution and 1 IndexSource run per source, 1 shared queue, 1 Knowledge Base. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/diagrams/sync-architecture.svg"><img src="../assets/diagrams/sync-architecture.svg" alt="The sync on AWS: 1 ImportSource execution and 1 IndexSource run per source, 1 shared queue, 1 Knowledge Base" style="width: 1900px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram. [Section 6](#6-sync-machines-state-by-state) shows every state.

**Part 3 of 3 - alarms, money and the feedback email.** Both stacks publish to 1 SNS topic, `OpsAlerts`, which the ingestion stack creates.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 40, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    subgraph ret["RagRetrievalStack"]
        FB[("DynamoDB FeedbackTable<br/>stream")]
        FN["EventBridge Pipe FeedbackNotify<br/>thumbs-down only, 1 email per report"]
        BUD["AWS Budgets<br/>monthly trips, daily alerts"]
        BT["SNS BudgetAlarmTopic"]
        CB["Lambda Budget watcher"]
        AN["Cost Anomaly Detection"]
        CWA["CloudWatch alarms<br/>and 1 dashboard"]
    end
    subgraph ing["RagIngestionStack"]
        OPS["SNS OpsAlerts<br/>email from context opsAlertEmail"]
        STATE[("DynamoDB SystemStateTable<br/>spend-stop, count counters")]
    end
    OWNERMAIL["Owner email"]

    FB --> FN --> OPS
    BUD -->|"100 percent of the<br/>monthly budget"| BT --> CB -->|"spend-stop"| STATE
    BUD -.->|"other notices"| OPS
    AN -.-> OPS
    CWA --> OPS
    OPS --> OWNERMAIL
```

---

## 1. Components and dependency edges

This section shows the hexagonal shape of `src/`: the core sits in the middle, interfaces surround it, and implementations lie outside. Read the arrows as "depends on". `modules/` depends on `interfaces/`, on `core/` and on other modules, and no production file in `modules/` imports from `implementations/`. Only `implementations/` touch AWS. 1 wiring file names the implementations (AGENTS.md rule 3), and for the query Lambda that file is `compose.ts` (parts 1 to 4).

The interfaces folder holds 8 interface files, all for the query Lambda. The feedback email has no code in `src/`, because an EventBridge Pipe sends it. `AnswerGeneration` hides the answer engine. Its 1 production implementation, Converse with hybrid retrieval, returns a Draft: the answer text, its Evidence and its steps. A fake returns a canned Draft for tests. The wiring file reads its settings only through 1 function.

**Part 1 of 4 - who depends on whom: the API entry, the wiring file and the application.**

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
        SRV["serving/handler.ts - checks the body, toResponse, toAuditRecord"]
        FBH["serving/feedback-handler.ts - /feedback, checks the body"]
        SB["serving/session-binding.ts - binds a session to x-rag-user"]
        RTR["router/router.ts - answer path, QueryOutcome"]
        POL["answering/answer-policy.ts - finalise"]
        CNV["conversation/conversation.ts - open, record after the gate"]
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

**Part 2 of 4 - the application calls all 8 of the query Lambda's interfaces, and everything points at `core/`.**
The Router opens the Conversation before generation and records the turn after the Answer policy.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    subgraph edge["API entry - src/implementations/serving"]
        LH["lambda-handler.ts - shared secret, origin, content type, JSON decode, auditRejected"]
    end

    subgraph modules["Application - src/modules, no AWS"]
        SRV["serving/handler.ts - checks the body, toResponse, toAuditRecord"]
        FBH["serving/feedback-handler.ts - /feedback, checks the body"]
        RTR["router/router.ts - answer path, QueryOutcome"]
        POL["answering/answer-policy.ts - finalise"]
        CNV["conversation/conversation.ts - open, record after the gate"]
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

**Part 3 of 4 - implementations implement the interfaces.**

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
        A0["bedrock/converse-generation.ts - the 1 answer path - retriever, optional Rerank, Converse with the guardrail"]
        AH["s3vectors/hybrid-retrieval.ts - hybridRetriever, embedding and QueryVectors, toPassage, the Retriever type"]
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

**Part 4 of 4 - the query Lambda's wiring file names the implementations.** Test support builds the fake Router from 5 fakes, including the Conversation store.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    CMP["compose.ts - createProductionApp"]
    CFK["tests/support/fake-router.ts - tests only"]

    subgraph fakes["Fakes - src/implementations/fake, no AWS"]
        F1["fake-answer-generation.ts"]
        F2["fake-cost-guard.ts"]
        F3["fake-grounding.ts"]
        F4["fake-freshness-check.ts"]
        F5["fake-conversation-store.ts"]
    end

    subgraph implementations["Implementations - src/implementations, AWS confined here"]
        A0["bedrock/converse-generation.ts - the 1 answer path - retriever, optional Rerank, Converse with the guardrail"]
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

This section shows the AWS resources and the one-way dependency between the 2 stacks. `RagRetrievalStack` imports 5 values from `RagIngestionStack`: the system state table, which holds the source lock and source records, the Spend stop and the counters; the configured source list; the shared OpsAlerts topic; and, for hybrid search, the vector index ARN and the Knowledge Base's embedding model ARN.

A plain `cdk synth` builds 2 stacks, and a context flag adds the docs stack. The system has no chat-app stack and no console, and every compute unit is Lambda or Step Functions.

The query Lambda's settings come from 1 file. It reads the context and writes the environment variables, and a bad value fails synth and cold start with the same message. The embedding model (the model that turns text into vectors for search) is set in the context, and the default is Titan Text Embeddings V2. A change replaces the Knowledge Base and needs a full re-ingest.

### Sync resources

**Part 1 of 11 - the sync machines and the importers.** The 2 sources run as 2 independent ImportSource executions of 1 reusable machine definition, and IndexSource is 1 reusable definition. The consumer Lambda starts its runs from the queue. Each of the 2 sources has its own schedule, execution, importer and cleanup Lambda, whereas the queue, the acceptance Lambda, IndexSource and the Knowledge Base are shared. The importers, the cleanup Lambdas and the Knowledge Base always exist. The sync (ImportSource and IndexSource), with its schedules, exists only when a GitLab project or a Confluence space is configured. The schedules stay `DISABLED` until context `syncSchedulesEnabled=true`. A schedule that cannot start ImportSource puts the event on `ScheduleDlq` (part 3). Each importer has its own reserved concurrency, set per source.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph lg["Source gitlab"]
        SCHG["EventBridge Scheduler - Schedule-gitlab, 03:00 and 12:00 UTC"]
        SFG["Step Functions ImportSource - execution for gitlab, 1 child per project, 12 h timeout"]
        LGL["Lambdas - GitLab importer and GitLab cleanup, 15 min each"]
    end
    subgraph lc["Source confluence"]
        SCHC["EventBridge Scheduler - Schedule-confluence, 03:00 and 12:00 UTC"]
        SFC["Step Functions ImportSource - execution for confluence, 1 child per space, 12 h timeout"]
        LCF["Lambdas - Confluence importer and Confluence cleanup, 15 min each"]
    end
    ACC["Lambda - acceptance, actions acquireImport and acceptIndexRequest, 30 s"]
    Q["SQS index request queue - SendIndexRequest of each ImportSource, 14 days, DLQ after 5 receives"]
    CONS["Lambda consumer - batch 1, starts IndexSource run source-import id"]
    SFI["Step Functions IndexSource - 1 run per index request, 24 h timeout"]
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

**Part 2 of 11 - what the importers and the Knowledge Base use.** The 2 importer Lambdas write the corpus and the state files to S3, and each call checks the source lock at its start and before every state write, which includes the write that precedes a batch of corpus writes. A batch already in flight finishes. The Knowledge Base reads the 2 indexed prefixes and writes the vectors.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    subgraph ing["RagIngestionStack - owns the Corpus"]
        direction LR
        BUCK["S3 corpus bucket - gitlab/, confluence/ indexed, ingestion-state/ 1 state file per project or space, not indexed - versioned, old versions expire after 30 days"]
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

**Part 3 of 11 - alarms of the ingestion stack.**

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

**Part 4 of 11 - the query Lambda calls the models and the guardrails.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    subgraph ret["RagRetrievalStack - owns the judgment"]
        QFN["Lambda QueryFn - answer path, Node 24, reserved concurrency 20"]
        GR["Bedrock grounding Guardrail - contextual grounding only, used by ApplyGuardrail"]
        GRIO["Bedrock InputOutputGuardrail - prompt attack and content filters on the question, PII mask on the answer - 6 types, not names, emails, phones or usernames"]
        MOD["application inference profile (CDK copy of modelArn), tagged project"]
    end

    QFN -->|"Converse"| MOD
    QFN -->|"in-call on Converse"| GRIO
    QFN -->|"ApplyGuardrail"| GR
```

**Part 5 of 11 - the API and the environment contract.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph ret["RagRetrievalStack - owns the judgment"]
        APIGW["API Gateway REST, REGIONAL - public, throttle 3 per s burst 10 best effort, X-Ray, access logs"]
        ENVC["contracts/query-settings.ts - the only source of QueryFn env vars"]
        QFN["Lambda QueryFn - answer path, Node 24, reserved concurrency 20"]
    end

    APIGW --> QFN
    ENVC -->|"toQueryLambdaEnv<br/>writes env at synth"| QFN
```

**Part 6 of 11 - the query Lambda reads the vector index, the embedding model, Rerank and the secret.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    subgraph ing["RagIngestionStack - owns the Corpus"]
        VB["S3 vector index - hybrid search"]
        EMB["Bedrock embedding model - the Knowledge Base's own, EMBEDDING_MODEL_ARN"]
    end

    subgraph ret["RagRetrievalStack - owns the judgment"]
        QFN["Lambda QueryFn - answer path, Node 24, reserved concurrency 20"]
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

**Part 7 of 11 - the query Lambda and its state.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    subgraph ing["RagIngestionStack - owns the Corpus"]
        FRESH["DynamoDB SystemStateTable - source records, Spend stop, count counters"]
    end

    subgraph ret["RagRetrievalStack - owns the judgment"]
        QFN["Lambda QueryFn - answer path, Node 24, reserved concurrency 20"]
        FB["DynamoDB FeedbackTable"]
        CONV["DynamoDB ConversationTable - last 6 turns per session, logical 24 h expiry"]
        AUD["CloudWatch Logs /rag/audit-retrieval"]
    end

    QFN -->|"read last complete syncs<br/>and Spend stop, update count"| FRESH
    QFN -->|"PutItem verdicts"| FB
    QFN -->|"GetItem and PutItem<br/>- follow-up turns"| CONV
    QFN -->|"audit record"| AUD
```

### Operations and optional resources

**Part 8 of 11 - alarms and observability of the retrieval stack.** The stack has 14 alarms. Part 8 shows 10 of them, part 9 shows the feedback-notify DLQ alarm, and part 10 shows the 3 cost alarms.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph ing["RagIngestionStack - owns the Corpus"]
        OPS["SNS OpsAlerts"]
    end

    subgraph ret["RagRetrievalStack - owns the judgment"]
        APIGW["API Gateway REST"]
        QFN["Lambda QueryFn - answer path, Node 24, reserved concurrency 20"]
        AUD["CloudWatch Logs /rag/audit-retrieval"]
        OBS["ObservabilityConstruct - metric filters, dashboard, 6 alarms incl. CapReached, PermanentRetrievalErrors"]
    end

    AUD -->|"metric filters"| OBS
    OBS -.->|"6 alarms"| OPS
    APIGW -.->|"API 5xx"| OPS
    QFN -.->|"errors, throttles,<br/>p95 duration"| OPS
```

**Part 9 of 11 - the feedback email.** Each thumbs-down write becomes 1 email per report to `OpsAlerts`, with no daily cap. The query Lambda and the feedback endpoint do not send it.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph ret["RagRetrievalStack - owns the judgment"]
        FB["DynamoDB FeedbackTable - NEW_AND_OLD_IMAGES stream"]
        PIPE["EventBridge Pipe FeedbackNotify - filter verdict = down, batch 1, 2 retries, max age 1 h"]
        FQ["SQS FeedbackNotifyDlq - failed records, 14 days"]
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

**Part 10 of 11 - the Budget watcher.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph ing["RagIngestionStack - owns the Corpus"]
        OPS["SNS OpsAlerts"]
        STATE["DynamoDB SystemStateTable - Spend stop item"]
    end

    subgraph ret["RagRetrievalStack - owns the judgment"]
        BRK["Lambda Budget watcher - its log group and errors feed 3 alarms"]
        BUDG["AWS Budgets monthly - 100 percent starts the Budget watcher, tag-scoped"]
        BSNS["SNS BudgetAlarmTopic - Budget watcher topic"]
        DBUD["AWS Budgets daily - alert only, tag-scoped"]
        ANOM["Cost Anomaly Detection - monitor and subscription, 10 USD or more, IMMEDIATE"]
    end

    BUDG --> BSNS --> BRK
    BRK -->|"PutItem spend-stop<br/>only"| STATE
    BRK -.->|"Spend stop set,<br/>unrecognised message,<br/>Budget watcher errors"| OPS
    BUDG -.->|"50 and 80 percent,<br/>forecast 100 percent"| OPS
    DBUD -.->|"100 percent"| OPS
    ANOM -.->|"anomaly"| OPS
```

**Part 11 of 11 - the opt-in parts and the docs stack.** AgentCore Evaluations deploys nothing: a laptop runs it
offline, opt-in, on the eval runner's output.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph ret["RagRetrievalStack - owns the judgment"]
        APIGW["API Gateway REST, REGIONAL - public, throttle 3 per s burst 10 best effort, X-Ray, access logs"]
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

The 7 parts below follow one scheduled run for one source, GitLab or Confluence. Each schedule starts 1 **ImportSource** execution, and its input names the source. A Distributed Map (a Step Functions state that runs many child executions) runs 1 child execution per project or space, and each child calls the importer Lambda, which runs the one scope run. After a safe import, ImportSource sends 1 index request to the shared SQS queue, and a consumer Lambda starts 1 **IndexSource** run.

The source lock names its owner, either the import run or the index run, and it expires 45,000 s after the import start. When IndexSource takes the lock over, the expiry becomes 86,400 s after the IndexSource start. A run that finds the source held skips it and sends no email. [architecture.md](architecture.md) holds the full design, including the Bedrock limit of 1 active ingestion job per Knowledge Base, and [failure-modes.md](failure-modes.md) holds the failure cases.

IndexSource retries a refused start of the ingestion job 3 times, 300 s apart. A start that still fails sends 1 email. The run keeps the source lock while the job of its own data source is active, and releases it otherwise.

Withdrawn content stops being cited. The Confluence implementation lists the pages that carry the deprecated label in each space. When a newer version of a stored document is held back, the scope run marks the document as deprecated in its stored metadata file (the small file stored next to each document), and the retrieval filter drops that document.

**Part 1 of 7 - ImportSource takes the source lock or skips.** `AcquireImport` has 3 endings: the run
continues, skips with no email, or fails with 1 email when the acceptance Lambda itself fails.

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
        Note over EA: the projects or spaces follow in part 2
    else the acceptance Lambda fails after 3 retries
        EA->>DDB: Release - only if this run is the owner
        EA->>SNS: NotifyFailure - email RAG sync: import failed, then ImportFailed
    end
```

**Part 2 of 7 - ImportProjectsOrSpaces runs 1 child execution per project or space.** Each child calls the importer
until it gets a final answer. In the last block, only an accepted result is normal, and anything else is unsafe.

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

**Part 3 of 7 - 1 importer call works on 1 project or space.** The steps run in this order: the lock check, the state file, the owner
mark, the recovery of a dead call, then the ways the call ends.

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
    EX->>S3: take the owner mark - conditional write, in-flight keys of a dead call move to refetch
    EX->>SRC: list the changes of this project or space only, or resume the saved listing
    opt Confluence -
        EX->>SRC: list the space's content labels, then the pages labelled deprecated
    end
    Note over EX,S3: removals and changed documents are handled in batches as shown in part 4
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

**Part 4 of 7 - the scope run handles each batch of up to 25 documents.** The owner check comes before each batch, so a call that
lost the source lock writes nothing more. A document that fails a check is held back, not written.

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant EX as Importer Lambda - scope run plus adapter
    participant SRC as GitLab or Confluence API
    participant S3 as S3 corpus and state files
    participant DDB as DynamoDB source lock

    loop each batch of up to 25 documents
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

**Part 5 of 7 - ImportSource cleans up, then sends the index request or fails.** After the Map,
`ImportSafe?` first sends any `unsafe` child to the failure path. Otherwise `CleanupRemovedContent` runs and `ImportResult?` picks 1 of 3 endings. Some failures wait 960 s (the drain) and others release the source lock at once.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 40}}}%%
flowchart TD
    MAP["ImportProjectsOrSpaces<br/>every child has ended"] --> IS{"ImportSafe?"}
    IS -->|"a child unsafe"| MD["MarkDraining<br/>draining and drainUntil on lock#n"]
    IS -->|"no child unsafe"| CL["CleanupRemovedContent<br/>cleanup Lambda, no round cap"]
    CL --> IR{"ImportResult?"}
    IR -->|"cleanup returns more"| CL
    IR -->|"cleanup done, a removed scope deferred"| MD
    IR -->|"safe import, complete or incomplete"| SR["SendIndexRequest<br/>1 message to SQS"]
    IR -->|"every project or space unreadable,<br/>or an invalid result"| RL["Release<br/>delete lock#n if owner"]
    SR --> RS(["RequestSent<br/>the lock stays for IndexSource"])
    MD --> DR["DrainBeforeRelease<br/>wait 960 s"] --> RL
    RL --> NF["NotifyFailure<br/>email RAG sync: import failed"] --> IF(["ImportFailed"])
    MAP -.->|"Map Run failed"| MD
    CL -.->|"error"| MD
    SR -.->|"send failed after 3 retries"| RL
    MD -.->|"error: no wait, no release,<br/>lock kept to expiry plus 960 s"| NF
```

- A safe import, complete or incomplete, sends 1 index request. It has 5 keys: `source`, `importId`,
  `snapshotCapturedAt`, `importComplete` and `partial`. ImportSource then ends, and IndexSource takes over the same
  source lock.
- A listed document that cannot be read makes the import incomplete and sends no email. The request carries
  `importComplete=false`, so the Last complete sync does not move.
- Cleanup skips a removed project or space when another call holds a live owner mark, and `deferred` counts those skips. A value over 0 fails the run as `CleanupDeferred` and drains.
- 1 unreadable project or space keeps its documents, and the import completes with `partial=true`.
- When every project or space is unreadable, the import fails with `ListingUnavailable`.

**Part 6 of 7 - the consumer starts IndexSource, which takes over the source lock and runs the ingestion job.** The diagram follows
the run from the queue to the poll loop. The 2 failure notes show which errors end the run at once.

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
    Note over IS,KB: Conflict, ServiceQuotaExceeded or Throttling - native retry 3 times, 300 s apart. Any start error that remains goes to FinaliseResult in part 7
    IS->>DDB: RecordIndexJob - save indexJobId on lock#n
    Note over IS,DDB: a failed save - Notify, IndexFailed, the lock is kept
    loop until terminal - no poll limit
        IS->>IS: WaitJob - 60 s
        IS->>KB: GetJob - a transient error waits for the next poll, any other error goes to FinaliseResult
    end
    Note over IS,KB: the job ended - the outcome follows in part 7
```

**Part 7 of 7 - FinaliseResult acts on the outcome of the job.** Only the first branch moves the Last complete sync.
The 2 branches after it end the run with no email, and every other branch sends 1 email.

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant IS as IndexSource
    participant FR as FinaliseResult Lambda
    participant DDB as DynamoDB source record and source lock
    participant SNS as SNS OpsAlerts

    IS->>FR: FinaliseResult - the job status and the request
    alt COMPLETE with zero failed documents and import complete
        FR->>DDB: one TransactWriteItems - put source item, delete lock item if owner
        Note over DDB: source item holds snapshotCapturedAt, indexedAt, jobId, partial
        FR->>FR: publish LastCompleteSyncUpdated - best effort, after the commit
    else the same, but a newer import is already recorded
        FR->>DDB: superseded - release, no email
    else COMPLETE with zero failed documents but import incomplete
        FR->>DDB: release - last complete sync not moved, no email
    else FAILED, STOPPED, failed documents, or a definitive start rejection with no active job on this source's data source
        FR->>DDB: release - last complete sync not moved
        IS->>SNS: Notify - email RAG sync: index failed
    else uncertain start, unreadable status, active job on this data source, or failed inspection
        FR->>DDB: keep the source lock - the next schedule inspects Bedrock
        IS->>SNS: Notify - email RAG sync: index failed
    else the FinaliseResult Lambda fails after 3 retries
        IS->>SNS: Notify - email RAG sync: index failed, the lock is kept
    end
```

---

## 4. Sequence: question to answer

This section follows 1 question from API Gateway to the response. The first picture shows the AWS services that 1
query Lambda run calls.

<div role="region" aria-label="Answer generation on AWS: API Gateway, the steps of 1 query Lambda run, S3 Vectors, Bedrock and the DynamoDB tables. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/diagrams/answer-generation.svg"><img src="../assets/diagrams/answer-generation.svg" alt="Answer generation on AWS: API Gateway, the steps of 1 query Lambda run, S3 Vectors, Bedrock and the DynamoDB tables" style="width: 1900px; max-width: none;"></a>
</div>

[![A single search and answer compared with an agent loop](../assets/slides/no-agent-loop.png)](../assets/slides/no-agent-loop.png)

[View the steps](../assets/slides/no-agent-loop.gif)

Every Question takes the same answer path: index age read, cost guard, generate, Answer policy, and one `QueryOutcome`. The serving module then projects that outcome twice. First it writes the audit record, and if that write fails, the request is refused. Then it builds the response. A stale index still answers and says so in the `index` field. A failed status read also answers with an unknown index age and records the raw failure in the audit record.

Key behaviours:

- **Two guardrails, one grounding check.** A guardrail is a Bedrock filter that checks text.
  The input-output guardrail runs inside the generation call, and only the question is guard content.
  It blocks prompt attacks and harmful questions, and it masks 6 types of personal data in the answer. It does not mask names,
  emails, phones or usernames, which is an owner choice to get fewer false masks.
  It does no grounding. The grounding check (is the answer supported by the sources?) runs once, in the
  Answer policy, so every answer path passes the same check.
- **Converse with hybrid search, the 1 answer path.** The implementation embeds the question
  and queries the vector index with a vector part and a keyword part. It then runs an optional Rerank
  in eu-central-1, then Converse.
- **Follow-up questions.** A follow-up question sends the session id of the last answer in a request header.
  The Conversation module reads the last 6 turns from the conversation table, and the generation step rewrites the question for retrieval.
  A session expires logically 24 h after its last turn, and an expired, missing or invalid `ttl` gives no history and a new session id.
  In mode `secret-header` the session id is signed for the signed-in User, and a session id
  signed for anyone else starts a new Conversation. The audit record keeps only a SHA-256 hash of the id.

<div role="region" aria-label="The runtime sequence of one question, from the API to the reply. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/question-path.png"><img src="../assets/slides/question-path.png" alt="The runtime sequence of one question, from the API to the reply" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/question-path.gif)


<div role="region" aria-label="Each check can end the request with a refusal. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/question-path-2.png"><img src="../assets/slides/question-path-2.png" alt="Each check can end the request with a refusal" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/question-path-2.gif)

**Part 1 of 4 - the request is checked.**

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant U as Browser - Backstage chat widget
    participant GW as API Gateway REST - public
    participant L as QueryFn - lambda-handler and handleQuery
    participant A as CloudWatch audit log

    U->>GW: POST /query with text and, for a follow-up, x-rag-session-id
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
    else body is not JSON, or text is missing, not a string or over 4000 characters
        L->>A: auditRejected - best effort
        L-->>U: 400 request/malformed
    else valid
        Note over L,A: the request goes to the Router - part 2
    end
```

**Part 2 of 4 - the index age read and the cost guard.**

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant L as QueryFn - lambda-handler and handleQuery
    participant R as Router.run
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
    R->>DC: cost guard - strong read of the Spend stop, then 1 conditional counter update
    alt over cap or Spend stop
        DC-->>R: blocked
        Note over R: outcome is cost/over-cap or cost/spend-stop with index
    else allowed - one unit used
        Note over R,DC: generation follows in part 3
    end
```

**Part 3 of 4 - the generation: Converse with hybrid search.**

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant R as Router.run - with Conversation and ConverseGeneration
    participant CT as DynamoDB ConversationTable
    participant B as Bedrock eu-west-1 - models
    participant SV as S3 Vectors index
    participant RR as Bedrock Rerank - eu-central-1

    opt a sessionId was sent
        R->>CT: GetItem - the last 6 turns, an expired ttl or a fault starts a new session
        R->>B: Converse - rewrite the follow-up into a standalone question, for retrieval only
    end
    R->>B: InvokeModel - embed the question with the Knowledge Base's embedding model
    R->>SV: QueryVectors - vector plus keyword on AMAZON_BEDROCK_TEXT, top k 12, deprecated filtered
    SV-->>R: passages fused with RRF - vector-only with hybridFallback while the text field builds
    opt rerankerModelArn set
        R->>RR: Rerank the passages
    end
    R->>B: Converse - Evidence numbered, input-output guardrail in-call, answer cites markers
    B-->>R: Draft - cited subset, or an empty Draft on an input block or unknown marker
```

**Part 4 of 4 - the Answer policy, the audit record and the response.**

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 112, "actorMargin": 14, "messageMargin": 25}}}%%
sequenceDiagram
    participant U as Browser - Backstage chat widget
    participant L as QueryFn - lambda-handler and handleQuery
    participant R as Router.run - with AnswerPolicy and Conversation
    participant G as Bedrock grounding Guardrail
    participant B as Bedrock eu-west-1 - Knowledge Base and model
    participant CT as DynamoDB ConversationTable
    participant A as CloudWatch audit log

    R->>G: Answer policy - the single grounding check, ApplyGuardrail with source, Question and answer
    G-->>R: grounded or intervened - an answer clamped at 5000 characters counts as not grounded -
    opt Non-answer check wired
        R->>B: does the answer answer the Question - on a fault the answer continues, with a step -
    end
    R->>CT: PutItem - record the turn after the gate, a refused turn with an empty answer, a fault sets sessionSaveFailed
    R-->>L: one QueryOutcome - result, index, retrievedSources
    L->>A: toAuditRecord - outcome, status, citedUris, retrievedSources, steps, latencyMs, sessionHash, hybridFallback, sessionSaveFailed
    alt audit write fails
        L->>L: log audit-delivery-failed - AuditDeliveryFailedAlarm -
        L-->>U: 502 - the request is refused
    else audit written
        L-->>U: toResponse - answer or Refusal, citations, index, traceId, sessionId
    end
```

---

## 5. Data flow: a document becomes a retrievable chunk

This section follows one GitLab Markdown file from its project to the moment a question can
cite it. Everything before the ingestion job starts is code in this repository. Bedrock manages everything after it, and
this repository configures it.

**Part 1 of 3 - the changed file is read and checked.** The importer reads only what changed since the stored cursor.
The 2 exits to "Held back" mean that a file that fails a check is not written, and an older stored version is withdrawn.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    HEAD["Project HEAD SHA differs from the stored cursor"]
    CMPR["GitLab compare - changed paths only"]
    SRC["Changed file - repo/docs/guide.md"]
    READ["read - must be UTF-8, no size cap"]
    QUAR["Held back - not written, logged - a stored older version gets deprecated true"]
    NORM["normalize text, parse front matter"]
    META["metadata file - at most 921 bytes and 30 keys"]
    SHA["body SHA and metadata SHA"]

    HEAD --> CMPR --> SRC --> READ
    READ -->|"not UTF-8"| QUAR
    READ -->|"readable"| NORM --> META
    META -->|"over the budget or malformed"| QUAR
    META -->|"fits"| SHA
```

**Part 2 of 3 - the file is written to S3, and the index request starts the ingestion job.** The SHA check skips an
unchanged file. The job starts only after the whole import and its cleanup.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    GATE{"SHA differs from the stored SHA in the state file"}
    SKIP["Skip - no rewrite and no re-embed"]
    BODY["S3 object - gitlab/repo/docs/guide.md"]
    SIDE["S3 metadata file - .metadata.json, typed attributes"]
    STATE["Project state file - ingestion-state/gitlab/"]
    REQ["ImportSource - after the Map and CleanupRemovedContent, SendIndexRequest"]
    Q["SQS index request queue, consumer Lambda"]
    IA["IndexSource run - AcceptIndexRequest"]
    JOB["StartIngestionJob on the gitlab/ data source"]

    GATE -->|"unchanged"| SKIP
    GATE -->|"changed"| BODY
    GATE -->|"changed"| SIDE
    BODY --> STATE
    SIDE --> STATE
    STATE --> REQ --> Q --> IA --> JOB
```

**Part 3 of 3 - Bedrock indexes the file and a question can cite it.** Bedrock manages everything after the ingestion job starts.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    JOB["StartIngestionJob on the gitlab/ data source"]
    CHUNK["Bedrock chunking - SEMANTIC, 512 tokens, buffer 1, breakpoint 95, ADR-0021"]
    EMB["Embedding model from embeddingModelArn - default Titan Text Embeddings V2, 1024 dimensions"]
    VEC["S3 Vectors record - embedding plus metadata"]
    QRY["QueryVectors - hybrid - top k 12, deprecated filtered"]
    CITE["Citation - title, sourceUri, modifiedAt"]

    JOB -.managed by Bedrock.-> CHUNK
    CHUNK --> EMB --> VEC
    VEC --> QRY --> CITE
```

**2 constraints on this flow cannot change in place.** Chunking is fixed when the data source is created, and a
change recreates the data source and re-ingests everything. The set of non-filterable metadata keys is fixed
when the index is created, and a change replaces the index. Both are replacements, not configuration changes.

---

## 6. Sync machines, state by state

This section describes the 2 sync state machines. Every box name is a state name in the synthesized definition, and the AWS console shows the same names. The CDK construct ids are `ImportSource` and `IndexSource`.

- ImportSource runs 1 execution per source. Its input names the source, and it has a 12 h timeout. It has 15 top-level states, and its child execution has 5 states.
- IndexSource runs 1 run per index request, with a 24 h timeout. It has 10 states.

<div role="region" aria-label="The import phase on AWS: 1 ImportSource execution per source, 1 child per project or space, the S3 corpus and the 3 endings. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/diagrams/sync-import.svg"><img src="../assets/diagrams/sync-import.svg" alt="The import phase on AWS: 1 ImportSource execution per source, 1 child per project or space, the S3 corpus and the 3 endings" style="width: 1900px; max-width: none;"></a>
</div>

**ImportSource.** Solid arrows are the normal path; dotted arrows are caught errors. The machine has 3 endings:
`Skipped` and `RequestSent` succeed, and every path through `Release` ends in `ImportFailed` with 1 email.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 40, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  SS["SelectSource"] --> AI["AcquireImport<br/>acceptance Lambda"]
  AI --> AQ{"Acquired?"}
  AQ -->|no| SK(["Skipped<br/>no email"])
  AQ -->|yes| MAP["ImportProjectsOrSpaces<br/>Distributed Map, 1 child per project or space"]
  MAP --> IS{"ImportSafe?"}
  IS -->|a child unsafe| MD["MarkDraining"]
  IS -->|no child unsafe| CL["CleanupRemovedContent<br/>cleanup Lambda"]
  CL --> IR{"ImportResult?"}
  IR -->|cleanup more| CL
  IR -->|cleanup deferred| MD
  IR -->|safe| SR["SendIndexRequest<br/>SQS"]
  IR -->|every project or space unreadable,<br/>or invalid result| RL["Release"]
  SR --> RS(["RequestSent<br/>lock kept for IndexSource"])
  MD --> DR["DrainBeforeRelease<br/>960 s"] --> RL
  RL --> NF["NotifyFailure<br/>RAG sync: import failed"] --> IF(["ImportFailed"])
  AI -.error.-> RL
  MAP -.Map Run failed.-> MD
  CL -.error.-> MD
  SR -.send failed after 3 retries.-> RL
  MD -.error - no release, lock kept.-> NF
```

**The ImportSource child execution, 1 per project or space.** `ImportProjectsOrSpaces` starts 1 child for each
project or space. Each child calls the importer until it gets a final answer. The child has 2 endings, and the parent drains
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

**IndexSource.** The consumer Lambda starts 1 run per index request. `Finished?` sends an ended job (COMPLETE, FAILED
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

**The outcomes of FinaliseResult.** This table matches the outcome branches in section 3, part 7. "Kept" means
that the next scheduled `AcquireImport` makes 1 Bedrock read and then recovers the source lock.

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

**Behaviour of the machines.**

- `FinaliseResult` publishes a metric of the last complete sync after the commit, best effort. When the publish fails, it logs
  an error line, sets `metricPublished: false` and still succeeds. The freshness alarm of each source fires when that
  metric stops. That 1 alarm covers a failed, timed-out, aborted, incomplete or often skipped run, and a schedule that
  never fired.
- Separate alarms watch each machine's timed-out and aborted runs, the schedule DLQ, the age of the oldest
  request in the queue and the queue's DLQ. A failed ImportSource run sends its own email, so it has no
  failed-run alarm. The timed-out ImportSource alarm means the 12 h timeout.
- A failed source never stops the other one. The 2 ImportSource executions share no state.
- ImportSource sends an index request after a safe import, and an owned source is a skip, not a failure.
  ImportSource does not wait for IndexSource.
- Bedrock allows 1 active ingestion job per Knowledge Base (Service Quotas: default 1, not adjustable), so an active job can block a start. After 3 retries, IndexSource keeps the source lock only while its own data source has
  an active job. A scheduled import skips while a source job is active.
- An uncertain start does not prove that the job stopped. IndexSource keeps the source lock. The next schedule makes
  1 Bedrock read: of the recorded job, or, with no recorded job, of the active jobs.
  With no running job it takes over. A failed read skips.
- An unsafe import marks draining. The causes are a child that may still write, a deferred removed scope, a failed Map Run or a cleanup
  error. `DrainBeforeRelease` waits 960 s (the importer Lambda timeout plus 60 s) before the release, and no importer call
  can still write after that. Then ImportSource sends 1 email and ends in `ImportFailed`.
- Any other import failure releases at once. The causes are an `AcquireImport` error, an invalid result, every project or space
  unreadable, or a failed send. Then ImportSource sends 1 email and ends in `ImportFailed`.
- If `MarkDraining` fails, ImportSource does not wait or release. It sends 1 email and keeps the source lock until the
  expiry plus the drain.
- `SendIndexRequest` retries a failed send 3 times with the same body. If the send still fails, ImportSource
  releases the source lock, sends 1 email and ends in `ImportFailed`. A request that did arrive is then refused by
  `AcceptIndexRequest` with `LockLost`, so a second email, "index failed", follows. The consumer's fixed run name
  makes a duplicate request harmless.
- `AcceptIndexRequest` is the 1 trust boundary. It rejects a malformed request and a source lock that another
  owner holds (`LockLost`), and it moves the lock from the import owner to the index owner.
- Limitation: a very large cleanup workload can reach the 25,000-event history limit. The parent then fails, sends no
  index request and does not release. Saved progress survives, and the next schedule resumes after the expiry and the drain.
- The per-state event counts match live dev histories: Pass, Choice, Wait and
  Succeed 2; Fail 1; Task 2 + 3 per attempt; Distributed Map 6.
- Redrive is denied on both machines and on the Map children.
- This design is deployed to dev, not to production. Its dev mock acceptance passed all 12 checks. A failed Map run and a timed-out task are not observed live.

---

## 7. Cost control

Every Question whose cost guard check succeeds (no Spend stop, and the counter update stays within the cap) takes 1 unit of the
org-wide Daily question cap, and every Question counts the same. A Question the Spend stop or the cap rejects does not increment the counter. The deployer sets the cap in the context.

**Part 1 of 2 - the Daily question cap.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TB
    Q[Question] --> GATE[Cost guard: strong read of the Spend stop<br/>then 1 conditional counter update]
    KS[(Spend stop item: set)] -.strongly consistent GetItem.-> GATE
    GATE -->|over cap or Spend stop| BLOCK[429 - no model call]
    GATE -->|under cap| GEN[Generate, Answer policy]
    BLOCK -.CapReached alarm<br/>when over cap.-> OPS[OpsAlerts]
```

**Part 2 of 2 - the monthly budget and the Spend stop.** The resources are in
[section 2, part 10](#2-deployment).

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TB
    KS[(Spend stop item: set)]
    PROF[application inference profile<br/>CDK copy of modelArn,<br/>tagged project=rag-system] -.model spend.-> BUD
    BUD[Budgets monthly - user:project rag-system filter<br/>100 percent starts the Budget watcher] --> SNS[SNS] --> CB[Budget watcher Lambda]
    CB -.sets the Spend stop.-> KS
```

**Behaviour of the cost controls.**

- **Org-wide cap only, no per-team breakdown.**
- The Spend stop is an item in the system state table. The cost guard reads it with a strongly consistent read before the
  conditional counter update, with no transaction. The cap stays exact, and the gap between the read and the
  update is 1 round trip.
- Generation and non-answer-check spend reaches the tag-scoped budget, because each of those models is called through an application inference
  profile. CDK creates that profile with the project tag. Embedding and Rerank calls use their model ARNs directly, so the tag does not cover them.
- The monthly budget sets the Spend stop. The daily budget and the anomaly monitor only alert.
- The cap-reached alarm pages on the first over-cap question. The unrecognised-message alarm pages when the
  Budget watcher gets a message it cannot read, and the errors alarm pages when the Budget watcher Lambda
  itself fails.
- The monthly budget also notifies OpsAlerts at 50 % and 80 % of actual spend, and at 100 % of forecast spend.
  Only the 100 % actual notice sets the Spend stop.

---

## 8. Deploy-time checks

This section shows what CDK builds natively, and where the EU-only rule is checked. The Knowledge Base and
the other resources are native, with 3 exceptions:

- A custom resource, always on, turns on full-text search on the vector index. The native CloudFormation
  property fails in eu-west-1 with a 403.
- A custom resource, always on, owns the grounding guardrail (`GroundingGuardrail`), because `AWS::Bedrock::Guardrail` cannot set the grounding tier.
- With the context setting `invocationLogging=on`, 1 custom resource sets Bedrock model invocation logging.
  CloudFormation has no resource type for it.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    CTX[CDK context: modelArn, nonAnswerCheckModelArn,<br/>apiProtection none or secret-header,<br/>indexWarnAfterHours,<br/>rerankerModelArn,<br/>guardrailTier, embeddingModelArn] --> SYN{cdk synth}
    ENVC[contracts/query-settings.ts<br/>every QueryFn setting] --> SYN
    SYN -->|assertEuModelArn -<br/>eu. only| STACKS[2 stacks: RagIngestionStack,<br/>RagRetrievalStack<br/>+ RagDocsStack only with<br/>docsStack=true, dev only]
    SYN -->|unknown apiProtection<br/>or guardrailTier,<br/>env var not in the contract,<br/>sourceImport concurrency over 40,<br/>syncSchedulesEnabled with sourceMock| STOP[synth fails]
    STACKS --> NATIVE[S3 Vectors Knowledge Base, Lambda, API GW, DynamoDB,<br/>Step Functions, Guardrail - native CDK]
    PRE[deploy-dev.sh --checks /<br/>pnpm run deploy:review] --> RES{checkModelRegion<br/>GetInferenceProfile destinations}
    RES -->|all in<br/>EU_INFERENCE_REGIONS| DEP[deploy]
    RES -->|any other Region| REF[refuse]
    REV[pnpm run deploy:review -<br/>production] --> IDXM{indexModeVerdict<br/>vector index mode}
    IDXM -->|ENHANCED, or no<br/>index yet - warn| DEP
    IDXM -->|any other mode| REF
```

**Behaviour of the checks.**

- CloudFormation supports a Managed Knowledge Base natively. Managed Knowledge Base work uses the native type, not a custom resource.
- An application inference profile has a random ID, so the `eu.` prefix rule cannot see where it routes. The
  deploy tools resolve the profile and refuse a destination outside the EU set.
- The query Lambda's environment comes only from the env contract file. Synth fails on a variable that the
  file does not list, and the Lambda fails at cold start when a required variable is missing.
- Hybrid search runs only on an `ENHANCED` vector index. The production deploy review reads the index mode with
  the S3 Vectors SDK and refuses any other mode. On a first deploy there is no index yet, so it only warns.

---

## Notes for developers

> **Generation model.** The model is configuration, not code. The model ARN and the optional
> non-answer-check model ARN are CDK context and hold the `eu.` profile. `RagRetrievalStack` copies each into an
> application inference profile tagged `project=rag-system`, so the budget sees generation and non-answer-check spend. A model ARN that is already an application inference profile passes through unchanged, with no copy and no tag. Synth refuses a system inference-profile ARN with a non-`eu.` prefix; an application profile ARN has no prefix and passes that check. The deploy tools resolve every profile and refuse a destination Region outside the EU set. No diagram names a model ID.

> **Mermaid lint.** `pnpm run lint:mermaid` checks these diagrams. It fails the
> build on a semicolon inside a fenced mermaid block. Mermaid reads `;` as a statement separator, and 1 stray
> semicolon blanks that diagram and every diagram after it.

---

## Where the exact names live

The sections above explain the design in plain words. This table holds the exact names, so that a reader can find them in the code.

| Section | Exact names |
|---|---|
| The system on AWS | Stacks in `infra/app.ts`, `infra/ingestion-stack.ts` and `infra/retrieval-stack.ts`. Sources set by context `gitlabProjects` or `confluenceSpaces` (source names `gitlab` and `confluence`, `n` in the lock and input). `docs/assets/diagrams/build_sync_architecture.py` builds the sync image. |
| 1. Components | `src/modules/interfaces/` holds the 8 interface files. The wiring file is `compose.ts` (AGENTS.md rule 3). It reads its settings only through `readQuerySettings` (`contracts/query-settings.ts`). |
| 2. Deployment | The state table is `SystemStateTable`. The docs stack is `RagDocsStack`, added by `--context docsStack=true`. `contracts/query-settings.ts` holds `parseQueryContext` and `toQueryLambdaEnv`. The embedding model is context `embeddingModelArn`, and changing it is D-22. Sync resources are in `infra/ingestion-stack.ts`, and each importer's reserved concurrency is `sourceImport.<source>.concurrency`. The feedback email has no daily cap (D-270). The feedback endpoint is `/feedback`, and `FeedbackNotifyDlqAlarm` watches the dead-letter queue of the feedback-email Pipe. |
| 3. Document ingestion | The ImportSource input is `{"source":"n"}`. The scope run is `ingestion/core/scope-run.ts`. The source lock is `lock#n`, and its owner is `import#<run>` or `index#<run>`. The start call is `StartIngestionJob`. The label is `deprecated`, and the stored metadata is `deprecated: true` in the `.metadata.json` file. An unreadable project or space keeps its documents (D-74). |
| 4. Question to answer | The grounding check runs in `AnswerPolicy` and calls `ApplyGuardrail`. Generation calls `Converse`, and the vector query is `QueryVectors`.  The `sessionId` travels in the header `x-rag-session-id`, the table is `ConversationTable`, the rewrite is in `ConverseGeneration`, and the expiry rule is D-268. `x-rag-user` carries a SHA-256 hash of the Backstage user, `signSession` signs the session token that travels in `x-rag-session-id`, and the audit field is `sessionHash`. |
| 5. Data flow | The job starts with `StartIngestionJob`. |
| 6. Sync machines | Constructs: `infra/constructs/import-source-construct.ts`, `infra/constructs/import-batch-steps.ts` and `infra/constructs/index-source-construct.ts`. Metric `LastCompleteSyncUpdated`, log line `RAG_SYNC_METRIC_FAILED`, alarm `SourceFreshnessAlarm-n`. Bedrock reads are `GetIngestionJob` and `ListIngestionJobs`. The index request fails with `LockLost`. The lock moves from `import#<importId>` to `index#<name>`. The consumer run name is `<source>-<import id>`. Event counts come from `GetExecutionHistory`. The redrive denial is `SyncNoRedrive`. The dev mock acceptance is D-265. |
| 7. Cost control | The cap is context `dailyCap` (values: `DEPLOYER.md`, "The file, filled"). The org-wide decision is ADR-0005. The Spend stop is the item `spend-stop` in SystemStateTable, read with `GetItem` ([D-138](../decision-log.md#d-138)). The profile tag is `project=rag-system` (ADR-0018). Alarms: `CapReachedAlarm`, `BudgetWatcherUnrecognisedAlarm`, `BudgetWatcherErrorsAlarm`. The notices are in `infra/constructs/cost-control-construct.ts`. |
| 8. Deploy-time checks | AGENTS.md rules 1 and 2. The 3 exceptions are `AwsCustomResource`. The full-text one is `TextSearchConfig` (`UpdateMetadataConfiguration`, `infra/constructs/s3-vectors-kb-construct.ts`). The logging resource is in `infra/constructs/invocation-logging-construct.ts`, and `GroundingGuardrail` is in `infra/constructs/query-guardrails.ts`. The managed type is `Type: MANAGED` (ADR-0011). The review command is `pnpm run deploy:review`, with `indexModeVerdict` in `scripts/deploy-production.ts`. The dev checks run with `scripts/deploy-dev.sh --checks`. |
| Notes for developers | `assertEuModelArn` and `EU_INFERENCE_REGIONS` are in `infra/config.ts`. The ARN settings are `modelArn` and `nonAnswerCheckModelArn` (AGENTS.md rule 2). The lint script is `scripts/lint-mermaid.mjs`. |
