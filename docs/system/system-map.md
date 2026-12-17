# System map

This page is the first of the 4 Start here pages. It says what HIBA is, names its 2 parts and follows the 3 paths through them: a question, a sync and the ops alerts. Each part links to the page that explains it in full.

HIBA answers employees' questions from the GitLab Markdown and Confluence pages configured for import. Each answer has cited sources, or it is a refusal. It runs serverless on AWS in `eu-west-1`. What has been proven live, and what is still open, is on [Status and risks](status-and-risks.md).

## Access

This section says who can call the API. The API has 2 protection modes, and the default mode has no authentication. The default is an owner-accepted risk, and the production settings file does not set the mode, so production also runs in the default mode. In that mode anyone with the API URL can read the indexed corpus through the answers, and whoever holds a session id can continue that conversation. We accept the risk only because the corpus holds employee-readable content only.

The second mode accepts only requests that carry a shared secret header from the Backstage backend. The architecture reference explains both modes, and the deployer guide describes the setup.

| What | Exact name |
|---|---|
| Setting that picks the mode | context `apiProtection`, modes `none` (default) and `secret-header` |
| Production settings file | `deployment/production.json` |
| Decision on both modes and the accepted risk | [ADR-0020](../adr/0020-api-protection-none-or-secret-header.md) |
| Why employee-readable content only | [ADR-0010](../adr/0010-index-only-employee-readable-corpus.md) |
| Both modes explained | [Architecture reference, API protection modes](architecture.md#api-protection-modes) |
| Setup | [Deployer guide](../deployer-guide.md) |

## The 2 parts

This section names the 2 parts of HIBA and the code that holds each step.

[![Indexing prepares passages and answering searches them](../assets/slides/phases.png)](../assets/slides/phases.png)

[View the steps](../assets/slides/phases.gif)

The system has 2 parts that fail and deploy apart. Ingestion copies the configured documents into the Corpus bucket and keeps the index up to date. Answering takes a question and returns an answer or a Refusal.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 50, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    subgraph P1["Ingestion"]
        SRC[GitLab · Confluence<br/>changed documents only]
        BUCKET[(Corpus bucket<br/>Amazon S3<br/>documents and metadata files)]
        KB[(Knowledge Base<br/>Amazon Bedrock<br/>vectors in Amazon S3 Vectors)]
    end

    subgraph P2["Answering"]
        API[Query API<br/>Amazon API Gateway<br/>audit record · error to HTTP status]
        QLAMBDA[Query Lambda<br/>AWS Lambda<br/>freshness check · cost guard<br/>open conversation · generate · Answer policy<br/>record the turn]
    end

    SRC --> BUCKET --> KB --> QLAMBDA
    BUCKET -.freshness.-> QLAMBDA
    API -->|question| QLAMBDA
    QLAMBDA -->|one result:<br/>answer or refusal<br/>with index status| API
```

| Part | Step | Its job | Main code |
|---|---|---|---|
| Ingestion | Import | Reads only the changed documents of the configured GitLab projects and Confluence spaces. 1 scope run writes them to the Corpus bucket, with metadata files, and keeps 1 state file per project or space. | `ingestion/core/scope-run.ts`, `ingestion/core/<source>-scope-adapter.ts` |
| Ingestion | Indexing | IndexSource starts 1 Knowledge Base ingestion job per index request. | `infra/constructs/index-machine.ts` |
| Answering | Answer path | Gives 1 outcome per question: an answer or a Refusal. | `src/modules/answer-path/answer-path.ts` |
| Answering | API and chat UI | The `/query` API writes the audit record and the response. The chat widget in Backstage draws the answer. | `src/modules/serving/query-handler.ts`, `frontend/` |
| Both | Controls | Alarms, budgets, Spend stop, Evaluation, audit, source configuration. | `infra/constructs/` |

## The 3 paths

This section follows the 3 paths through the parts: a question, a sync and the ops alerts.

### Path 1: Question

A question travels from the Backstage chat to an answer in 6 steps. The [code tour](code-tour.md) follows them through the code.

1. The Backstage chat widget sends the question to the Backstage backend plugin.
2. The backend plugin adds the user headers, applies per-user limits and calls API Gateway `POST /query`.
3. The query Lambda checks the request, then runs the 1 answer path: freshness check, cost guard,
   opening the conversation, generation, the Answer policy and recording the turn.
4. Generation embeds the question, searches the S3 Vectors index (hybrid), and calls Bedrock `Converse`.
5. The Answer policy checks grounding with Bedrock `ApplyGuardrail`, or refuses.
6. The Lambda writes the audit record, then returns the answer.

When a step fails, the response carries an error kind named after the failed step, such as `retrieval/*`, `generation/*`, `answering/timeout` or `cost/*`. The chat then shows a fixed message for it, and [Chat messages](chat-messages.md) lists every message and when it shows.

```mermaid
flowchart TD
  subgraph QP["Question path"]
    FP["Backstage frontend plugin"] --> BP["Backstage backend plugin<br/>per-user limits"]
    BP --> AG["Query API<br/>Amazon API Gateway<br/>POST /query, POST /feedback"]
    AG --> QL["Query Lambda<br/>AWS Lambda<br/>freshness, cost guard,<br/>generate, answer policy, audit"]
  end
  QL -->|"embedding, answer generation,<br/>grounding check"| BR["Models<br/>Amazon Bedrock<br/>reranking only if configured,<br/>in eu-central-1"]
  QL -->|"hybrid search"| VI["Vector index<br/>Amazon S3 Vectors"]
  QL -->|"reads and writes<br/>the last 6 turns"| CT["Conversation table<br/>Amazon DynamoDB"]
  QL -->|"reads source records, Spend stop<br/>updates the daily counter"| RD["System state table<br/>Amazon DynamoDB"]
  QL -->|"writes"| WR["Audit log<br/>Amazon CloudWatch Logs"]
  QL -->|"POST /feedback"| FT["Feedback table<br/>Amazon DynamoDB"]
  subgraph OP["Ops path"]
    AL["Alarms<br/>Amazon CloudWatch"] --> SNS["Ops alerts topic<br/>Amazon SNS"]
    BU["Cost budgets<br/>AWS Budgets"] --> CB["Budget watcher<br/>AWS Lambda"]
    CB --> KS["Spend stop item<br/>in the system state table<br/>Amazon DynamoDB"]
  end
  FN["Feedback notifier<br/>Amazon EventBridge Pipes<br/>1 email per report"]
  KS -.-> QL
  FT -.->|"stream,<br/>thumbs-down only"| FN
  FN --> SNS
```

For the detail, read the [RAG stages](architecture.md#4-the-rag-pipeline-stage-by-stage) and the
[question path, end to end](architecture.md#the-question-path-end-to-end) in the architecture reference, then the [failure modes](failure-modes.md).

### Path 2: Sync

The sync copies the configured pages into S3 and then indexes them. It exists only when at least 1 source is configured, and each source runs on its own, in these steps:

1. A schedule starts 1 ImportSource run per source at 03:00 and 12:00 UTC. The schedules stay off until the deployer turns them on after a manual sync with real tokens. Until then a person starts the sync by hand.
2. ImportSource takes the source lock, or skips this run.
3. It runs 1 child per project or space. Each child calls the importer until the project or space is done.
4. The cleanup Lambda removes the documents of projects and spaces that left the allowlist.
5. ImportSource sends 1 index request to the SQS queue.
6. A consumer Lambda starts 1 IndexSource run for the request.
7. IndexSource starts 1 Knowledge Base ingestion job and waits for it.
8. A clean job after a complete import commits the last complete sync and releases the source lock.

A failed run attempts to send 1 email to the ops topic. If the notification step fails after its retries, no email arrives, and the freshness alarms detect the failure later. [The ingestion path, end to end](architecture.md#the-ingestion-path-end-to-end) holds the full story, with resume, failure endings, recovery and limits, and the [sync machine diagrams](diagrams.md#6-sync-machines-state-by-state) hold the state diagrams.

```mermaid
flowchart TD
  GL["GitLab Markdown"] --> EXG
  CF["Confluence pages"] --> EXC
  subgraph SG["GitLab source"]
    SCG["Sync schedule<br/>Amazon EventBridge Scheduler<br/>03:00 and 12:00 UTC"] --> EAG["ImportSource<br/>AWS Step Functions<br/>1 execution"]
    EAG --> EXG["GitLab importer<br/>AWS Lambda<br/>1 child per project"]
    EAG --> CLG["Cleanup<br/>AWS Lambda"]
  end
  subgraph SC["Confluence source"]
    SCC["Sync schedule<br/>Amazon EventBridge Scheduler<br/>03:00 and 12:00 UTC"] --> EAC["ImportSource<br/>AWS Step Functions<br/>1 execution"]
    EAC --> EXC["Confluence importer<br/>AWS Lambda<br/>1 child per space"]
    EAC --> CLC["Cleanup<br/>AWS Lambda"]
  end
  EXG --> S3["Corpus bucket<br/>Amazon S3"]
  EXC --> S3
  EAG -->|"acquire, drain, release"| LOCK["System state table<br/>Amazon DynamoDB<br/>source lock, last complete sync"]
  EAC -->|"acquire, drain, release"| LOCK
  EAG -->|"index request"| Q["Index request queue<br/>Amazon SQS"]
  EAC -->|"index request"| Q
  Q --> CO["Queue consumer<br/>AWS Lambda"] --> IS["IndexSource<br/>AWS Step Functions<br/>1 run per request"]
  IS -->|"take over, commit, release"| LOCK
  IS --> KB["Knowledge Base ingestion job<br/>Amazon Bedrock<br/>vectors in Amazon S3 Vectors"]
  S3 -.-> KB
  EAG -.->|"failure email"| OPS["Ops alerts topic<br/>Amazon SNS"]
  EAC -.->|"failure email"| OPS
  IS -.->|"failure email"| OPS
```

### Path 3: Ops

The ops path tells the Owner when something breaks, and it sets the Spend stop when the monthly budget is used up.

- CloudWatch alarms publish to the ops topic. The [runbook](../RUNBOOK.md) lists each alarm and its first action.
- The refusals alarm fires when 3 or more questions are refused within 15 minutes, however many were answered. Both numbers are settings.
- When the monthly budget reaches 100 %, it starts the Budget watcher, which sets the Spend stop.
- Then the cost guard answers 429 until a person clears the Spend stop.
- The freshness alarm of each source fires after 22 h with no new last complete sync.
- A thumbs-down passes a pipe that sends 1 email per report to the ops topic.
- An optional schedule runs the Evaluation set through `/query`.

| What | Exact name |
|---|---|
| Ops topic | SNS topic `OpsAlerts` |
| Feedback pipe | `FeedbackNotify` |
| Evaluation schedule setting | context `evalSchedule` |
| Refusals alarm settings | context `refusalAlarmCount` (default 3) and `refusalAlarmMinutes` (default 15) |
| Why the Spend stop, and what it costs | [Why this design](why-this-design.md), [Cost](cost.md) |
| The budget and cap values | [Configuration reference](../deploy/configuration-reference.md) |

For more, read the [runbook](../RUNBOOK.md), the [failure modes](failure-modes.md), the
[CloudWatch alarms](architecture.md#cloudwatch-alarms) and the [cost control diagrams](diagrams.md#7-cost-control).

## Stacks

This section names the CloudFormation stacks that hold the 2 parts. The CDK app builds every stack, and every stack deploys to eu-west-1.

| Stack | Owns | Entry point |
|---|---|---|
| `RagIngestionStack` | Corpus bucket, SystemStateTable, Knowledge Base on S3 Vectors, `OpsAlerts` topic, the importer and cleanup Lambdas. With at least 1 source: ImportSource and its schedules, the index request queue and consumer, IndexSource and its 2 Lambdas (acceptance, which ImportSource also uses, and finalisation) | `infra/ingestion-stack.ts` |
| `RagRetrievalStack` | API Gateway, query Lambda, guardrails, model profiles, feedback and conversation tables, audit log group, dashboard, alarms, budgets, feedback email | `infra/retrieval-stack.ts` |
| `RagDocsStack` | This site on CloudFront and S3, only with `--context docsStack=true` | `infra/docs-stack.ts` |

The answering stack depends on the ingestion stack in 1 direction only. There is no chat UI stack, and the chat runs only inside Backstage. [AWS services used](services.md) lists every resource with its console name. The CDK entry point is `buildApp` in `infra/app.ts`.

## Why it is built this way

This section points to the reasons behind the design. The "Current decisions" table at the top of the [decision log](../decision-log.md) gives each current choice in 1 row, and the [ADR index](../adr/index.md) groups the longer decision records by theme.

## Next

The next Start here page is the [repo explorer](repo-explorer.html), which plays each flow step by step and explains every file. The [docs home](../index.md) gives the reading path for each role.
