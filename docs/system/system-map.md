# System map

HIBA (Home of Intelligent Business Answers) answers employees' questions from the GitLab Markdown and Confluence pages imported into the system. Employees ask in the chat inside [Backstage](https://backstage.dunqa.io), and each reply is either an answer with cited sources or a Refusal (a reply saying the pages do not support an answer). The whole system runs serverless on AWS in `eu-west-1`, and the [AWS architecture](architecture.md) page draws every AWS service it uses.

To understand the domain terms used across these docs, such as [Spend stop](../glossary.md#spend-stop) or [Corpus bucket](../glossary.md#corpus-bucket), see the [glossary](../glossary.md). To see what is still open before production, read [Status and risks](status-and-risks.md); to see why HIBA uses this design instead of managed alternatives, read [Why this design](why-this-design.md).

## How HIBA works

In order to answer from the configured pages, we import them, index them, answer each question from the index and check every answer before it leaves.

<div class="grid cards">
<ul>
<li><p><strong>Import</strong></p><p>Once sync schedules are turned on, a <a href="../glossary.md#sync">Sync</a> twice a day copies only new, changed or removed pages from GitLab and Confluence into the <a href="../glossary.md#corpus-bucket">Corpus bucket</a> in S3.</p></li>
<li><p><strong>Index</strong></p><p>A Bedrock Knowledge Base cuts each page into chunks, embeds them and stores them in an S3 Vectors index.</p></li>
<li><p><strong>Answer</strong></p><p>The query Lambda searches the index by keywords and meaning together (hybrid search) and asks a Bedrock model to write an answer with numbered citations.</p></li>
<li><p><strong>Check</strong></p><p>The Answer policy runs the Grounding check to confirm the sources support the answer, returning a Refusal instead of a guess when they do not.</p></li>
</ul>
</div>

Import and index make up **Ingestion**, where each source (GitLab and Confluence) runs independently so a failure in one does not stop the other. Answer and check make up **Answering**, which also owns cost controls, the audit log, feedback and alarms. Ingestion and Answering fail and deploy separately.

| Part | Stack | Code | AWS resources |
|---|---|---|---|
| Ingestion | `RagIngestionStack` | `ingestion/` | `infra/ingestion-stack.ts` |
| Answering | `RagRetrievalStack` | `src/` | `infra/retrieval-stack.ts` |

??? example "Indexing and answering, step by step"

    [![Indexing prepares passages and answering searches them](../assets/slides/phases.png)](../assets/slides/phases.png)

    [View the steps](../assets/slides/phases.gif)

??? example "System diagram"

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
            QLAMBDA[Query Lambda<br/>AWS Lambda<br/>freshness check · cost guard<br/>open conversation · generate · Answer policy<br/>record the question and answer]
        end

        SRC --> BUCKET --> KB --> QLAMBDA
        BUCKET -.freshness.-> QLAMBDA
        API -->|question| QLAMBDA
        QLAMBDA -->|one result:<br/>answer or refusal<br/>with index status| API
    ```

## How a question becomes an answer

A question travels from the chat widget in Backstage to the Backstage backend plugin, which applies per-user limits, then over `POST /query` on API Gateway to the query Lambda.

The query Lambda runs the same steps for every question. It checks the index age, checks the [Daily question cap](../glossary.md#daily-question-cap) and [Spend stop](../glossary.md#spend-stop), opens the conversation, runs hybrid search on the vector index, and asks a Bedrock model to write a cited answer. Before releasing the answer, the [Answer policy](../glossary.md#answer-policy) runs the [Grounding](../glossary.md#grounding) check and [Non-answer check](../glossary.md#non-answer-check). The Lambda then saves the conversation turn, writes the [Audit record](../glossary.md#audit-record) and returns the reply. To see every message and error the chat shows, read [Chat messages](chat-messages.md).

??? example "Watch a question go through the system"

    ![A question goes from the chat to the API, the query Lambda and back](../assets/slides/question-path.gif)

    To step through it yourself, open the [repo explorer](repo-explorer.html).

??? example "Step through a question"

    <div class="hiba-player" data-player="question"></div>

To follow a question through the code, read the [code tour](code-tour.md). The [Answering page](answering.md#the-question-path-end-to-end) lists the rule that each check applies, and [A question](question-path-reference.md#resources-on-the-question-path) shows the request path on AWS.

## How a sync keeps the index up to date

In order to keep the index in line with the pages, a scheduled sync runs twice a day (at 03:00 and 12:00 UTC) for each configured source independently. The import workflow (`ImportSource`) locks its source so only one sync writes to it at a time, imports only changed documents into the [Corpus bucket](../glossary.md#corpus-bucket) in S3, removes documents from unconfigured projects or spaces, and queues an [Index request](../glossary.md#index-request).

A second workflow (`IndexSource`) picks up that index request, runs a Bedrock Knowledge Base [Ingestion job](../glossary.md#ingestion-job), and on a clean finish records the [Last complete sync](../glossary.md#last-complete-sync) and releases the lock. Failed runs send an email to the alert address ([Sync failure emails](../RUNBOOK.md#sync-failure-emails)).

??? example "Watch a sync go through the system"

    ![IndexSource starts a Knowledge Base ingestion job and waits for it to finish](../assets/slides/sync-path-2.gif)

    The animation shows the indexing steps. To step through the whole sync, from the schedule to the last complete sync, open the box below.

??? example "Step through a sync"

    <div class="hiba-player" data-player="sync"></div>

If you write pages and want to know when your change shows in answers, read [Publish, change or remove a page](journey-content-owner.md). To see the full 8-step sync flow, resume rules and failure handling, read [Importing and indexing](importing-and-indexing.md) and the [Sync reference](sync-reference.md#sync-machines-state-by-state).

## Alarms and the Spend stop

In order to notify the team when something breaks, CloudWatch alarms publish to the shared alert topic, and a failed Run sends an email. For each alarm, the [runbook](../RUNBOOK.md) explains what it means and what to check or do first, and [Failure modes](failure-modes.md) lists how each part fails.

In order to stop spending when the monthly budget is used up, the Budget watcher Lambda sets the Spend stop at 100 % of actual monthly spend, blocking every question with HTTP 429 until a person with DynamoDB write rights clears it. To see how the Daily question cap, Spend stop and monthly budget work together, read [Cost](cost.md#daily-question-cap-spend-stop-and-monthly-budget).

## The CloudFormation stacks

We deploy HIBA on AWS as 2 CloudFormation stacks in `eu-west-1`: `RagIngestionStack` (ingestion and storage) and `RagRetrievalStack` (answering, cost controls and alarms). The answering stack depends on the ingestion stack, never the other way round. There is no stack for the chat, because it runs inside Backstage as a plugin. An optional third stack (`RagDocsStack`) serves this documentation site when enabled.

| Part | Step | Its job | Main code |
|---|---|---|---|
| Ingestion (`RagIngestionStack`) | Import | Copies changed pages from configured GitLab projects and Confluence spaces into the Corpus bucket, using one scope run and state file per project or space. | `ingestion/core/scope-run.ts`, `ingestion/core/<source>-scope-adapter.ts` |
| Ingestion (`RagIngestionStack`) | Indexing | `IndexSource` starts a Knowledge Base Ingestion job for each queued index request. | `infra/constructs/index-machine.ts` |
| Answering (`RagRetrievalStack`) | Answer path | Returns one outcome per question: an answer or a Refusal. | `src/modules/answer-path/answer-path.ts` |
| Answering (`RagRetrievalStack`) | API and chat UI | The `/query` API writes the audit record and response, and the Backstage chat widget draws the reply. | `src/modules/serving/query-handler.ts`, `frontend/` |
| Both stacks | Controls | Alarms, budgets, Spend stop, Evaluation, audit and source configuration. | `infra/constructs/` |
| Docs (`RagDocsStack`) | Documentation site | Optional CloudFront and S3 site (`--context docsStack=true`). | `infra/docs-stack.ts` |

To see the stacks drawn with their AWS services, read [AWS architecture](architecture.md). To see every AWS resource and its console name, read [AWS resources](aws-resources.md). To see all settings and defaults, read the [configuration reference](../deploy/configuration-reference.md).

## Why we built it this way

To understand the reasoning behind the design, the [Current decisions](../current-decisions.md) page gives each current choice in one row, and the [ADR index](../adr/index.md) groups the longer decision records by theme. If you want to know why we did not use a managed product such as Amazon Q Business, [Why this design](why-this-design.md) compares the options we rejected with the design we chose. Once you are ready to act, pick your task from [Journeys](../index.md#journeys) on the docs home.
