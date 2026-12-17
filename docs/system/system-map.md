# System map

This page is the first of the 4 Start here pages. It says what HIBA is, names its 2 parts and follows the 3 paths through them: a question, a sync and the ops alerts. Each part links to the page that explains it in full.

Words with a capital letter, such as Refusal, Spend stop, Corpus bucket and Source lock, have 1 meaning in this project, and the [glossary](../glossary.md), the 4th Start here page, defines each one. Backstage is the company's documentation website, and employees open the HIBA chat inside it.

HIBA answers employees' questions from the GitLab Markdown and Confluence pages configured for import. Each answer has cited sources, or it is a refusal. It runs serverless on AWS in `eu-west-1`. What has been proven live, and what is still open, is on [Status and risks](status-and-risks.md).

## Access

This section says who can call the API. The API has 2 protection modes:

- The default mode has no authentication. Anyone with the API URL can read the indexed corpus through the answers, and whoever holds a session id can continue that conversation.
- The second mode accepts only requests that carry a shared secret header from the Backstage backend.

The Owner accepted the risk of the default mode only because the corpus holds employee-readable content and nothing else. The production settings file does not set the mode, so production also runs in the default mode unless the first Owner question of the deploy picks the second mode. The [architecture reference](architecture.md#api-protection-modes) explains both modes.

| What | Exact name |
|---|---|
| Setting that picks the mode | context `apiProtection`, modes `none` (default) and `secret-header` |
| Production settings file | `deployment/production.json` |
| Decision on both modes and the accepted risk | [ADR-0020](../adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) |
| Why employee-readable content only | [ADR-0010](../adr/0010-the-corpus-holds-only-content-that-every-employee-can-read.md) |
| Setup: the Owner question that picks the mode | [1. Prepare](../deploy/prepare.md#ask-the-owner-the-questions) |

## The 2 parts

This section names the 2 parts of HIBA and the code that holds each step.

[![Indexing prepares passages and answering searches them](../assets/slides/phases.png)](../assets/slides/phases.png)

[View the steps](../assets/slides/phases.gif)

The system has 2 parts that fail and deploy apart. Ingestion copies the configured documents into the Corpus bucket and keeps the index up to date. Answering takes a question and returns an answer or a Refusal. The Answer policy is the 1 check that every answer passes before it is released, including the grounding check.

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
| Ingestion | Import | Reads only the changed documents of the configured GitLab projects and Confluence spaces. 1 scope run, the shared import loop for 1 project or space, writes them to the Corpus bucket, with metadata files, and keeps 1 state file per project or space. | `ingestion/core/scope-run.ts`, `ingestion/core/<source>-scope-adapter.ts` |
| Ingestion | Indexing | IndexSource starts 1 Knowledge Base ingestion job per index request. | `infra/constructs/index-machine.ts` |
| Answering | Answer path | Gives 1 outcome per question: an answer or a Refusal. | `src/modules/answer-path/answer-path.ts` |
| Answering | API and chat UI | The `/query` API writes the audit record and the response. The chat widget in Backstage draws the answer. | `src/modules/serving/query-handler.ts`, `frontend/` |
| Both | Controls | Alarms, budgets, Spend stop, Evaluation, audit, source configuration. | `infra/constructs/` |

## The 3 paths

This section follows the 3 paths through the parts: a question, a sync and the ops alerts.

### Path 1: Question

A question travels from the Backstage chat widget through the Backstage backend plugin, which applies per-user limits, to API Gateway `POST /query` and the query Lambda. The Lambda checks the request and runs the 1 answer path: freshness check, cost guard, opening the conversation, generation with hybrid search on S3 Vectors and Bedrock `Converse`, the Answer policy with its grounding check, and recording the turn. Then it writes the audit record and returns the answer.

When a step fails, the response carries an error kind named after the failed step, such as `retrieval/*`, `generation/*`, `answering/timeout` or `cost/*`, and [Chat messages](chat-messages.md) lists the message the chat shows for each. The [code tour](code-tour.md) follows the path through the code, [the question path, end to end](architecture.md#the-question-path-end-to-end) gives the rule of each check, and [Diagrams](diagrams.md#a-question-ragretrievalstack) draws it.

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

A failed run attempts to send 1 email to the ops topic. If the notification step fails after its retries, no email arrives, and the freshness alarms detect the failure later. [Publish, change or remove a page](journey-content-owner.md) tells the same sync in its shortest form, for a page author. [Sync design](sync-design.md) is the reference and holds the full story, with resume, failure endings, recovery and limits, and [Diagrams](diagrams.md#the-sync-ragingestionstack) draws the sync on AWS and every state of the [sync machines](diagrams.md#6-sync-machines-state-by-state).

### Path 3: Ops

The ops path tells the Owner when something breaks, and it sets the Spend stop when the monthly budget is used up.

- CloudWatch alarms publish to the ops topic. The [runbook](../RUNBOOK.md) lists each alarm and its first action.
- The refusals alarm fires when the refused questions in a time window reach a set count, however many were answered. Both numbers are settings, and the [runbook](../RUNBOOK.md) gives their defaults.
- When the monthly budget reaches 100 %, it starts the Budget watcher, which sets the Spend stop.
- Then the cost guard answers 429 until a person clears the Spend stop.
- The freshness alarm of each source fires when the source has no recent last complete sync.
- A thumbs-down passes a pipe that sends 1 email per report to the ops topic.
- An optional schedule runs the Evaluation set through `/query`.

| What | Exact name |
|---|---|
| Ops topic | SNS topic `OpsAlerts` |
| Feedback pipe | `FeedbackNotify` |
| Evaluation schedule setting | context `evalSchedule` |
| Refusals alarm settings | context `refusalAlarmCount` and `refusalAlarmMinutes` |
| Why the Spend stop, and what it costs | [Why this design](why-this-design.md), [Cost](cost.md) |
| The budget and cap values | [Configuration reference](../deploy/configuration-reference.md) |

For more, read the [runbook](../RUNBOOK.md), the [failure modes](failure-modes.md) and the [cost control diagrams](diagrams.md#7-cost-control).

## Stacks

This section names the CloudFormation stacks that hold the 2 parts. The CDK app builds every stack, and every stack deploys to eu-west-1.

| Stack | Owns | Entry point |
|---|---|---|
| `RagIngestionStack` | Corpus bucket, SystemStateTable, Knowledge Base on S3 Vectors, `OpsAlerts` topic, the importer and cleanup Lambdas. With at least 1 source: ImportSource and its schedules, the index request queue and consumer, IndexSource and its 2 Lambdas (acceptance, which ImportSource also uses, and finalisation) | `infra/ingestion-stack.ts` |
| `RagRetrievalStack` | API Gateway, query Lambda, guardrails, model profiles, feedback and conversation tables, audit log group, dashboard, alarms, budgets, feedback email | `infra/retrieval-stack.ts` |
| `RagDocsStack` | This site on CloudFront and S3, only with `--context docsStack=true` | `infra/docs-stack.ts` |

The answering stack depends on the ingestion stack in 1 direction only. There is no chat UI stack, and the chat runs only inside Backstage. [AWS services used](services.md) lists every resource with its console name. The CDK entry point is `buildApp` in `infra/app.ts`.

## Why it is built this way

This section points to the reasons behind the design. The "Current decisions" table at the top of the [decision log](../decision-log.md) gives each current choice in 1 row, and the [ADR index](../adr/index.md) groups the longer decision records by theme. [Why this design](why-this-design.md) compares the options we rejected, such as Amazon Q Business, with the design we chose.

## Next

The next Start here page is the [repo explorer](repo-explorer.html), which steps 1 question, 1 sync and 1 alarm through the system, follows the people and their journeys, explains every file and draws the code behind each path. The [docs home](../index.md) gives the reading path for each role.
