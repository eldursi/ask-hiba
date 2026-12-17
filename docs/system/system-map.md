# System map

This page is the first of the 4 Start here pages. It says what HIBA is, names its parts, shows the 3 paths through them and gives the current status. Each part links to the page that explains it in full.

The system answers employees' questions from the GitLab Markdown and Confluence pages configured for import. Each answer has cited
sources, or it is a refusal. It runs serverless on AWS in `eu-west-1`.

Paths in backticks are repo-relative code paths. Pages under `docs/` are links.

<a id="read-this-first-access-and-status"></a>

## Access

The API has no authentication by default. The API has 2 protection modes, and the default mode is an owner-accepted
risk. The production settings file does not set the mode, so production also runs in the default mode. In that mode
anyone with the API URL can read the indexed corpus through the answers, and whoever holds a session id can continue
that conversation. We accept the risk only because the corpus holds employee-readable content only.

The second mode accepts only requests that carry a shared secret header from the Backstage backend. The architecture
page explains both modes, and the deployer guide describes the setup.

| What | Exact name |
|---|---|
| Setting that picks the mode | context `apiProtection`, modes `none` (default) and `secret-header` |
| Production settings file | `deployment/production.json` |
| Decision to accept the risk | [ADR-0019](../adr/0019-public-unauthenticated-query-api-no-ip-allowlist.md) |
| Why employee-readable content only | [ADR-0010](../adr/0010-index-only-employee-readable-corpus.md) |
| The shared secret header mode | [ADR-0020](../adr/0020-api-protection-modes-none-and-secret-header.md) |
| Both modes explained | [architecture.md, API protection modes](architecture.md#api-protection-modes) |
| Setup | [deployer guide](../deployer-guide.md) |

## The 2 parts

[![Indexing prepares passages and answering searches them](../assets/slides/phases.png)](../assets/slides/phases.png)

[View the steps](../assets/slides/phases.gif)

The system has 2 parts that fail and deploy apart. **Ingestion** copies configured documents into the Corpus bucket and
keeps the index up to date. **Answering** takes a question and returns an answer or a Refusal.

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
        ROUTER[Query Lambda<br/>AWS Lambda<br/>freshness check · cost guard<br/>open conversation · generate · Answer policy<br/>record the turn]
    end

    SRC --> BUCKET --> KB --> ROUTER
    BUCKET -.freshness.-> ROUTER
    API -->|question| ROUTER
    ROUTER -->|one result:<br/>answer or refusal<br/>with index status| API
```

| Part | Step | Its job | Main code |
|---|---|---|---|
| Ingestion | Import | Reads only the changed documents of the configured GitLab projects and Confluence spaces. 1 scope run writes them to the Corpus bucket, with metadata files, and keeps 1 state file per project or space. | `ingestion/core/scope-run.ts`, `ingestion/core/<source>-scope-adapter.ts` |
| Ingestion | Indexing | IndexSource starts 1 Knowledge Base ingestion job per index request. | `infra/constructs/index-source-construct.ts` |
| Answering | Answer path | Gives 1 outcome per question: an answer or a Refusal. | `src/modules/router/router.ts` |
| Answering | API and chat UI | The `/query` API writes the audit record and the response. The chat widget in Backstage draws the answer. | `src/modules/serving/handler.ts`, `frontend/` |
| Both | Controls | Alarms, budgets, Spend stop, Evaluation, audit, source configuration. | `infra/constructs/` |

## The 3 paths

### Path 1: Question

A question travels from the Backstage chat to an answer in 6 steps. The [code tour](code-tour.md) follows them through the code.

1. The Backstage chat widget sends the question to the Backstage backend plugin.
2. The backend plugin adds the user headers, applies per-user limits and calls API Gateway `POST /query`.
3. The query Lambda checks the request, then runs the 1 answer path: freshness check, cost guard,
   opening the conversation, generation, the Answer policy and recording the turn.
4. Generation embeds the question, searches the S3 Vectors index (hybrid), and calls Bedrock `Converse`.
5. The Answer policy checks grounding with Bedrock `ApplyGuardrail`, or refuses.
6. The Lambda writes the audit record, then returns the answer.

When a step fails, the response carries an error kind named after the failed step (`retrieval/*`, `generation/*`,
`answering/timeout`, `cost/*` and others), and the chat shows a fixed message for it. [Chat messages](chat-messages.md)
lists every message the chat shows and when it shows.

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

The sync copies the configured pages into S3 and then indexes them. It exists only when at least 1 source is
configured. It runs in dev on the source mock and not yet in production. Each source runs on its own, in these steps:

1. A schedule starts 1 ImportSource run per source at 03:00 and 12:00 UTC. The schedules stay off until the deployer turns them on after a manual sync with real tokens. Until then a person starts the sync by hand.
2. ImportSource takes the source lock, or skips this run.
3. It runs 1 child per project or space. Each child calls the importer until the project or space is done.
4. The cleanup Lambda removes the documents of projects and spaces that left the allowlist.
5. ImportSource sends 1 index request to the SQS queue.
6. A consumer Lambda starts 1 IndexSource run for the request.
7. IndexSource starts 1 Knowledge Base ingestion job and waits for it.
8. A clean job after a complete import commits the last complete sync and releases the source lock.

A failed run attempts to send 1 email to the ops topic. If the notification step fails after its retries, no email arrives, and the freshness alarms detect the failure later. [The ingestion path, end to end](architecture.md#the-ingestion-path-end-to-end)
holds the full story, with resume, failure endings, recovery and limits, and the
[sync machine diagrams](diagrams.md#6-sync-machines-state-by-state) hold the state diagrams.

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
| Why the Spend stop, and the values | [Alternatives and cost](alternatives-and-cost.md), [deployer guide](../deployer-guide.md) |

For more, read the [runbook](../RUNBOOK.md), the [failure modes](failure-modes.md), the
[CloudWatch alarms](architecture.md#cloudwatch-alarms) and the [cost control diagrams](diagrams.md#7-cost-control).

## Status and where it runs

The 2 stacks run in the dev account. Production is not deployed, and the GitLab CI pipeline has not run. The production settings file still holds placeholder values. This section is the only dev status: other pages link here and do not repeat it.

In dev we deployed both stacks. The feedback email pipe is
deployed. Dev has exactly 3 DynamoDB tables: the system state, conversation and feedback tables. Dev imports from the source mock, not from a real GitLab or Confluence,
and both schedules are `DISABLED`. A person starts each sync by hand.

Answers take 1 path in dev, the Bedrock Converse call. Retrieval is hybrid, with no reranker. We proved in dev that a
question, a guardrail block and an unknown session answer as designed, and that a follow-up answers in context with a
citation. We also proved the daily counter, a stored follow-up, a new session after expiry, the daily cap, the Spend stop
and a stale source record. One item is open: in 1 sample, a vague follow-up was refused by the Non-answer check (`NO_ANSWER`) although the answer
exists in the indexed pages. The [runbook](../RUNBOOK.md#known-limits-not-yet-seen-live) lists it as a known limit.

Dev also runs the REGIONAL API with TLS 1.2 or 1.3 and access mode `BASIC`, and the feedback email pipe. In a dev test,
6 thumbs-down reports gave 6 emails and an empty DLQ.

The sync design runs on the source mock. Its 7 ingestion Lambdas (2 importers, 2 cleanup functions, acceptance, finalisation and the index consumer) are the TypeScript ingestion on Node.js 24, with 1 state
file per project or space. Every scenario of the dev check passed on dev, except a live DynamoDB throttle in acceptance, which
could not be forced. 1 run read a real public gitlab.com project (`pages/plain-html`, no token), and no sync has read a
real Confluence.

The alarm email is proven in dev, with the ops topic policy that lets CloudWatch alarms publish. Tagged spend in Cost
Explorer is not yet proven in dev, although the `project` cost tag is active. The dev daily cap is 40 questions, the code
default, and a plain redeploy keeps 40. The production cap is 125.

| What | Exact name |
|---|---|
| Source mock settings | context `sourceMock=true`, `gitlabProjects=meridian/handbook`, `confluenceSpaces=ENG` |
| Daily cap default | `DEFAULT_DAILY_CAP` in `contracts/query-settings.ts` |
| Production cap | `deployment/production.json` |
| State file per project or space | [ADR-0026](../adr/0026-ingestion-state-one-file-per-scope.md) |



## Stacks

The CDK app builds every stack, and every stack deploys to eu-west-1.

| Stack | Owns | Entry point |
|---|---|---|
| `RagIngestionStack` | Corpus bucket, SystemStateTable, Knowledge Base on S3 Vectors, `OpsAlerts` topic, the importer and cleanup Lambdas. With at least 1 source: ImportSource and its schedules, the index request queue and consumer, IndexSource and its 2 Lambdas (acceptance, which ImportSource also uses, and finalisation) | `infra/ingestion-stack.ts` |
| `RagRetrievalStack` | API Gateway, query Lambda, guardrails, model profiles, feedback and conversation tables, audit log group, dashboard, alarms, budgets, feedback email | `infra/retrieval-stack.ts` |
| `RagDocsStack` | This site on CloudFront and S3, only with `--context docsStack=true` | `infra/web-stack.ts` |

The answering stack depends on the ingestion stack in 1 direction only. There is no chat UI stack. The chat
runs only inside Backstage. [AWS services used](services.md) lists every resource with its console name.

The CDK entry point is `infra/app.ts` `buildApp`.

## Design choices

| Concern | Current design | Why |
|---|---|---|
| CDK shape | 2 stacks (ADR-0016). | Ingestion and Answering fail and deploy apart. |
| Chunking, embedding, Index | Bedrock Knowledge Base on S3 Vectors (ADR-0017), `SEMANTIC` chunking (ADR-0021). The embedding model is context `embeddingModelArn`, which is required and has no code default; changing it replaces the Knowledge Base. | No vector cluster to operate; OpenSearch is excluded on cost. |
| Hybrid search and reranking | Hybrid search on S3 Vectors through `QueryVectors`. Rerank is optional, in eu-central-1. | A Knowledge Base on S3 Vectors has no hybrid search type, so the Lambda calls the index itself. eu-west-1 has no Bedrock reranker. |
| Answer generation | Behind `AnswerGeneration`. `ConverseGeneration` is the 1 production implementation. | A boundary interface, not a real choice of 2 (ADR-0012, D-203). |
| Sources | Custom import to S3 through 1 TypeScript scope run, 1 adapter per source. Confluence as rendered page HTML. No Jira, no attachments. | Bedrock Knowledge Base has no GitLab connector; the Corpus bucket can be re-indexed. |
| Sync | 1 import per source, then 1 index request on SQS, then 1 index run (ADR-0022, D-265). | A source failure does not stop the other source. |
| Exact identifiers | No exact lookup. Hybrid search finds identifiers in the page text (ADR-0024). | The exact index added only optional links and much consistency work. |
| Operational storage | 3 DynamoDB tables: SystemStateTable, `ConversationTable`, `FeedbackTable` (ADR-0024). | The operational records use independent keys; the 2 data tables keep their own lifetimes. |
| Cost | Org-wide daily cap, Spend stop, Budget watcher on the monthly budget (ADR-0005, ADR-0007). | No per-team cost logic (AGENTS.md rule 6). |
| Cost scope | Both budgets filter on `user:project$rag-system` (`COST_TAG_FILTER`, `infra/config.ts`), and `buildApp()` tags every resource (ADR-0018). | Without the filter, another project in the account could set this system's Spend stop. Trade-off: the filter matches spend only after the `project` cost-allocation tag is active in the Billing console. Until then the budget never fires, with no warning. Activation is not retroactive; [AWS services used](services.md#16-aws-budgets) explains how to activate the tag and how long it takes. |
| Grounding | 1 `AnswerPolicy` on every answer. The in-call guardrail does no grounding. | 1 grounding check (AGENTS.md rule 5). |
| Index age | A stale, never-synced or unreadable index still answers and says so (ADR-0027). | 1 failing component does not stop every answer. |
| Access control | API mode `none` by default; no document-level ACL (ADR-0010, ADR-0019). | Corpus is employee-readable only. |
| Knowledge Base resources | Every Bedrock Knowledge Base is a native CloudFormation resource. | No custom resource for a Knowledge Base (AGENTS.md rule 12). |

### AWS facts the design relies on

A Bedrock Knowledge Base on S3 Vectors caps custom metadata at 1 KB and 35 keys per vector,
not the raw S3 Vectors 2 KB and 50 keys. It has no `startsWith` or `stringContains` filter. Amazon Rerank and Cohere
Rerank do not list eu-west-1. Titan Text Embeddings V2 is supported for Knowledge Base embeddings in eu-west-1. The `eu.` inference
profiles route only across EU Regions. `ApplyGuardrail` contextual grounding needs the source, the query and the
content to check. Model calls are metered by token; the budget still needs a real bill to confirm the estimate.

## Risks and open items

- Access: the default mode `none` applies, as the Access section says.
- Data governance: the audit log keeps the raw question and the source IP. Deletion is by automatic expiry, and
  only the Owner's AWS role reads the audit logs, feedback table and Corpus bucket. A project or space stays
  indexed while it is configured for import. The [data-flow inventory](data-flow-inventory.md) lists the remaining
  constraints.
- Accuracy on the real corpus is unproven: the Evaluation set has 28 starter cases over the sample corpus. The
  Deployer builds the real-corpus Evaluation set after the first sync, and the owner then sets the pass marks. The
  reranker runs only when `rerankerModelArn` is set. Then it takes 100 candidates and sends the top 20 to the model. The production settings file sets no `rerankerModelArn`.
- Cost: model token rates are estimates until the first real bill. The `project` cost tag is active in dev; whether it is active in the company account is still open.
- Production: the destination account needs model access, configured sources, a protected GitLab CI run,
  Backstage-host proof and the operational drills. We must prove the live Knowledge Base lifecycle again there.
- Company scale is unproven: Confluence spaces, permissions and delete behaviour, and a first GitLab import of about 960 projects through ImportSource and IndexSource, run only on the source mock so far. The owner has still to give the number of GitLab projects, Confluence spaces and documents.
- Lock-in and black-box tuning: the managed service owns chunking, embedding and indexing. The Corpus bucket and
  the generation interface reduce the lock-in, and the guardrails and the steps in the audit record give control
  around the box.

| What | Exact name |
|---|---|
| Data governance decisions | [D-236](../decision-log.md#d-236), [D-269](../decision-log.md#d-269) |
| Real-corpus Evaluation set | [deployer guide](../deployer-guide.md) section 5, check 8; [D-226](../decision-log.md#d-226) |
| Reranker decision; its settings `rerankerModelArn`, `rerankCandidates` and `passagesToModel` | [D-289](../decision-log.md#d-289), `contracts/query-settings.ts`. The production settings file sets no reranker |
| Token rate estimates | Open: Cost Explorer evidence of tagged model spend |
| Live Knowledge Base lifecycle in production | Open: a verified dev deploy in a new account |


## Where to read next

| I want to… | Start here |
|---|---|
| See the flows step by step and what every file does, in 1 interactive page | [Repo explorer](repo-explorer.html) (open it in a browser) |
| See the paths as a rotatable picture with code excerpts | [Repo explorer, Code path map tab](repo-explorer.html#code-path-map) (open it in a browser) |
| Follow 1 question through the code | [Code tour](code-tour.md) |
| See 1 sample page and 1 sample question go end to end | [Code tour, worked example](code-tour.md#worked-example-from-a-sample-document-to-a-cited-answer) |
| Find the file for a change, or understand the sync | [Architecture reference](architecture.md) |
| See every diagram | [Diagrams](diagrams.md) |
| Name things correctly | [Glossary](../glossary.md) |
| Know why a choice was made | [Decision log](../decision-log.md), which lists every ADR |
| Deploy or change settings | [Deployer guide](../deployer-guide.md), `infra/AGENTS.md`, [CI pipeline](../ci-pipeline.md) |
| Act on an alarm | [Runbook](../RUNBOOK.md) |
| Know what a chat message means and when it shows | [Chat messages](chat-messages.md) |
| Check personal data and retention | [Personal data and retention](data-flow-inventory.md) |
| Run or change the Evaluation | `eval/AGENTS.md` |
| Change tests or architecture rules | `tests/AGENTS.md`, `tests/architecture/`; unit tests sit next to their code as `<file>.test.ts` |
| Call the API by hand | `bruno/README.md` (in the repository, not on this site) |
| Ask HIBA from an AI coding tool (dev only) | [Use HIBA from an AI coding tool](../connect-ai-coding-tool.md) |
| Pick the next ticket | The owner gives it; [Risks and open items](#risks-and-open-items) lists what is still open |
| Find any document | The "All documentation" table on the [docs home](../index.md) |

## References

- [Amazon Bedrock data source connectors](https://docs.aws.amazon.com/bedrock/latest/userguide/data-source-connectors.html)
- [Amazon S3 Vectors](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors.html); [S3 Vectors with Bedrock KB](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-bedrock-kb.html); [S3 Vectors limitations](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-limitations.html)
- [CloudFormation Bedrock KnowledgeBase StorageConfiguration](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-knowledgebase-storageconfiguration.html)
- [Reranking Regions](https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-supported.html); [KB supported models and Regions](https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-base-supported.html); [inference profiles](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-support.html)
- [Amazon Bedrock pricing](https://aws.amazon.com/bedrock/pricing/)

## Next

The next Start here page is the [repo explorer](repo-explorer.html), which plays each flow step by step and explains every file. The [docs home](../index.md) gives the reading path for each role.
