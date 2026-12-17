# System map

HIBA (Home of Intelligent Business Answers) answers employees' questions from the GitLab Markdown and Confluence pages imported into the system. Employees ask in the chat inside [Backstage](https://backstage.dunqa.io), and each reply is either an answer with cited sources or a Refusal. The whole system is deployed on AWS in `eu-west-1` and runs serverless.

To understand more about the terms we use, such as the Spend stop or the Corpus bucket, see the [glossary](../glossary.md). You will find what is outstanding on [Status and risks](status-and-risks.md).

## How HIBA works

In order to answer from the configured pages, we import them, index them, answer each question from the index and check every answer before it leaves.

<div class="grid cards">
<ul>
<li><p><strong>Import</strong></p><p>When the schedules are enabled, a sync twice a day copies only the new, changed or removed pages from GitLab and Confluence into an S3 bucket, the Corpus bucket.</p></li>
<li><p><strong>Index</strong></p><p>A Bedrock Knowledge Base cuts each page into pieces (chunks), turns each chunk into numbers that stand for its meaning (an embedding), and stores them in an S3 Vectors index.</p></li>
<li><p><strong>Answer</strong></p><p>A question goes from Backstage to one Lambda, the query Lambda. It searches the index by keywords and meaning together (hybrid search) and asks a Bedrock model to write an answer with numbered citations.</p></li>
<li><p><strong>Check</strong></p><p>Before the answer leaves, the Answer policy runs the guardrail grounding check, which tests whether the sources support the answer. If they do not, the user gets a Refusal instead of a guess.</p></li>
</ul>
</div>

## Ingestion and answering

To be able to answer from the configured pages, we first ingest them: ingestion copies the changed documents into the Corpus bucket and keeps the index up to date. Answering then searches that index for each question and returns an answer or a Refusal, and every answer passes the Answer policy, the single check before release, which includes the guardrail grounding check. Ingestion and answering fail and deploy separately.

<div class="grid cards">
<ul>
<li><p><strong>Ingestion</strong> · <code>RagIngestionStack</code></p><p>Copies configured documents into the Corpus bucket and keeps the index up to date. Each source (GitLab, Confluence) runs on its own, so a failure in one source does not stop the other. The code is in <code>ingestion/</code> and the AWS resources in <code>infra/ingestion-stack.ts</code>.</p></li>
<li><p><strong>Answering</strong> · <code>RagRetrievalStack</code></p><p>Takes a question and returns one outcome: an answer with citations, or a Refusal. It also owns the cost controls, the audit log, the feedback table and the alarms. The code is in <code>src/</code> and the AWS resources in <code>infra/retrieval-stack.ts</code>.</p></li>
</ul>
</div>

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

| Part | Step | Its job | Main code |
|---|---|---|---|
| Ingestion | Import | Reads only the changed documents of the configured GitLab projects and Confluence spaces and writes them, with their metadata files, to the Corpus bucket. The same import loop, the scope run, handles each project or space and keeps a state file for it. | `ingestion/core/scope-run.ts`, `ingestion/core/<source>-scope-adapter.ts` |
| Ingestion | Indexing | IndexSource starts a Knowledge Base ingestion job for each index request. | `infra/constructs/index-machine.ts` |
| Answering | Answer path | Gives one outcome per question: an answer or a Refusal. | `src/modules/answer-path/answer-path.ts` |
| Answering | API and chat UI | The `/query` API writes the audit record and the response, and the chat widget in Backstage draws the answer. | `src/modules/serving/query-handler.ts`, `frontend/` |
| Both | Controls | Alarms, budgets, Spend stop, Evaluation, audit and source configuration. | `infra/constructs/` |

## How a question becomes an answer

A question travels from the chat widget in Backstage to the Backstage backend plugin, which applies per-user limits. The plugin then makes a `POST /query` request to the system's API on API Gateway, which passes it to the query Lambda, the AWS Lambda function that answers questions.

The query Lambda checks the request and runs the same steps for every question. It first checks how old the document index is, and whether we have reached the daily question limit or stopped spending for the month. It then opens the conversation, searches the vector index that the Bedrock Knowledge Base built for the passages closest to the question, using both the meaning of the question and its exact words, and asks a Bedrock model to write an answer from those passages. Before the answer goes back, the Answer policy checks that the answer is grounded in the retrieved passages. The Lambda then records the question and answer in the conversation, writes the audit record and returns the answer to the user. If a step fails, the response carries an error and the chat shows a message for it. To see the message for each error, read [Chat messages](chat-messages.md).

??? example "Watch a question go through the system"

    ![A question goes from the chat to the API, the query Lambda and back](../assets/slides/question-path.gif)

    To step through it yourself, open the [repo explorer](repo-explorer.html).

??? example "Step through a question"

    <div class="hiba-player" data-player="question"></div>

To follow a question through the code, read the [code tour](code-tour.md). The [Answering page](answering.md#the-question-path-end-to-end) lists the rule that each check applies, and [A question](answering.md#a-question-ragretrievalstack) shows the request path on AWS.

## How a sync keeps the index up to date

In order to keep the index in line with the pages, the sync copies the configured pages into S3 and then indexes them. Each source (GitLab and Confluence) syncs on its own, and the sync exists only when at least one source is configured. A sync follows these steps:

1. A schedule starts the ImportSource step function for each source at 03:00 and 12:00 UTC. The times are set in the code.
2. ImportSource locks the source, so that only one sync of that source runs at a time. If a sync of the same source is still running, ImportSource skips this run.
3. ImportSource imports each GitLab project or Confluence space in a separate run of its own, and each run calls the importer Lambda, the function that reads the documents from the source, until that project or space is done. The importer writes only the changed documents to the Corpus bucket in S3.
4. The cleanup Lambda, which deletes documents from the Corpus bucket, removes the documents of projects and spaces that we no longer configure for import.
5. When every project or space is imported, ImportSource sends an index request to an SQS queue.
6. A consumer Lambda reads the request and starts the IndexSource step function, which indexes the imported documents.
7. IndexSource starts a Bedrock Knowledge Base ingestion job and waits for it to finish.
8. When the job finishes with no failed documents after a complete import, the finalisation Lambda of IndexSource commits the last complete sync to the DynamoDB system state table and releases the source lock.

If a sync fails, it sends an email to the ops topic, the SNS topic that emails the address in `opsAlertEmail`. If the email step still fails after its retries, no email arrives, and the freshness alarm of that source detects the failure later, once the source has gone too long without a complete sync.

??? example "Watch a sync go through the system"

    ![IndexSource starts a Knowledge Base ingestion job and waits for it to finish](../assets/slides/sync-path-2.gif)

    The animation shows the indexing steps. To step through the whole sync, from the schedule to the last complete sync, open the box below.

??? example "Step through a sync"

    <div class="hiba-player" data-player="sync"></div>

If you write pages and want to know when your change shows in answers, read [Publish, change or remove a page](journey-content-owner.md). To see more detail on the different cases, such as resuming a sync, the ways a sync can end and its limits, read the [Importing and indexing page](importing-and-indexing.md). [The sync](importing-and-indexing.md#the-sync-ragingestionstack) shows the sync on AWS and every state of its [step functions](importing-and-indexing.md#sync-machines-state-by-state).

## Alarms and the Spend stop

In order to send a notification when something breaks, CloudWatch alarms publish to the ops topic, the SNS topic that emails the address in `opsAlertEmail`. For each alarm, the [runbook](../RUNBOOK.md) explains what it means and what to check or do first.

The refusals alarm fires when the number of refused questions within a time window reaches a set count, however many questions were answered. The count and the length of the window are configurable, and you can find their defaults in the [configuration reference](../deploy/configuration-reference.md#optional-context-keys). Each source also has a freshness alarm, which fires when the source has no recent last complete sync. To see how each part fails, read [failure modes](failure-modes.md).

In order to stop spending when the monthly budget is used up, we set a monthly AWS budget. When the actual spend reaches 100 % of it, AWS Budgets sends a notification that starts the Budget watcher Lambda, and the Budget watcher sets the Spend stop, an item in the DynamoDB system state table. From then on, every question is refused with HTTP 429 until a person clears the Spend stop. To see more about these limits, see the [cost control diagrams](answering.md#cost-control).

| What | Exact name |
|---|---|
| Ops topic | SNS topic `OpsAlerts` |
| Feedback pipe | `FeedbackNotify` |
| Refusals alarm settings | context `refusalAlarmCount` and `refusalAlarmMinutes` |
| Why the Spend stop, and what it costs | [Why this design](why-this-design.md), [Cost](cost.md) |
| Evaluation schedule setting | context `evalSchedule` |
| The budget value | [Configuration reference](../deploy/configuration-reference.md) |

## The CloudFormation stacks

We deploy HIBA on AWS as 2 CloudFormation stacks, one for ingestion and one for answering, which the CDK app builds in eu-west-1. The answering stack depends on the ingestion stack, never the other way round. There is no stack for the chat, because the chat runs inside Backstage as a plugin. A third stack, for this documentation site, deploys only when it is switched on. You will find every resource with its name in the AWS console on [AWS services used](architecture.md#aws-services-used-and-why).

| Stack | Owns | Entry point |
|---|---|---|
| `RagIngestionStack` | Corpus bucket, SystemStateTable, Knowledge Base on S3 Vectors, `OpsAlerts` topic, the importer and cleanup Lambdas. With at least one source: ImportSource and its schedules, the index request queue and consumer, IndexSource and its 2 Lambdas (acceptance, which ImportSource also uses, and finalisation) | `infra/ingestion-stack.ts` |
| `RagRetrievalStack` | API Gateway, query Lambda, guardrails, model profiles, feedback and conversation tables, audit log group, dashboard, alarms, budgets, feedback email | `infra/retrieval-stack.ts` |
| `RagDocsStack` | This site on CloudFront and S3, only with `--context docsStack=true` | `infra/docs-stack.ts` |
| CDK app | Builds every stack | `buildApp` in `infra/app.ts` |

## Why we built it this way

To understand the reasoning behind the design, the Current decisions table at the top of the [decision log](../decision-log.md) gives each current choice in one row, and the [ADR index](../adr/index.md) groups the longer decision records by theme. If you want to know why we did not use a managed product such as Amazon Q Business, [Why this design](why-this-design.md) compares the options we rejected with the design we chose.
