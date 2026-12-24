---
hide: [toc]
---

# AWS architecture

HIBA (Home of Intelligent Business Answers) answers employees' questions from the GitLab Markdown and Confluence pages imported into the system. Employees ask in the chat inside Backstage, and each reply is either an answer with cited sources or a refusal (a reply saying the documentation does not support an answer). The whole system runs serverless on AWS in the EU, with both stacks in `eu-west-1`.

HIBA runs as 2 application stacks: the ingestion stack imports and indexes the documents, and the retrieval stack answers questions. The [glossary](../glossary.md) defines the domain terms, and [ADR-0016](../adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md) gives the reason for this design.

## How HIBA works

<div class="grid cards">
<ul>
<li><p><strong>Import</strong></p><p>Once sync schedules are turned on, a <a href="../glossary.md#sync">sync</a> twice a day copies only new, changed or removed pages from GitLab and Confluence into the <a href="../glossary.md#corpus-bucket">Corpus bucket</a> in S3.</p></li>
<li><p><strong>Index</strong></p><p>A Bedrock Knowledge Base cuts each page into chunks, embeds them and stores them in an S3 Vectors index.</p></li>
<li><p><strong>Answer</strong></p><p>The query Lambda searches the index by keywords and meaning together (hybrid search) and asks a Bedrock model to write an answer with numbered citations.</p></li>
<li><p><strong>Check</strong></p><p>The Answer policy runs the Grounding check to confirm the sources support the answer, returning a refusal instead of a guess when they do not.</p></li>
</ul>
</div>

Import and index make up **Ingestion**, where each source runs independently. Answer and check make up **Answering**, which also owns cost controls, the audit log, feedback and alarms. Ingestion and Answering fail and deploy separately.

??? example "Indexing and answering, step by step"

    [![Indexing prepares passages and answering searches them](../assets/slides/phases.png)](../assets/slides/phases.png)

    [View the steps](../assets/slides/phases.gif)

??? example "System diagram"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 170, "nodeSpacing": 20, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
    flowchart TB
        subgraph P1["Ingestion"]
            SRC[GitLab · Confluence<br/>changed documents only]
            SFN[Sync state machines<br/>AWS Step Functions]
            BUCKET[(Corpus bucket<br/>Amazon S3)]
            KB[Knowledge Base<br/>Amazon Bedrock]
        end

        subgraph P2["Shared stores"]
            VEC[(Vector index<br/>Amazon S3 Vectors)]
            FRESH[(FreshnessTable<br/>Amazon DynamoDB<br/>sync records and cost guard)]
        end

        subgraph P3["Answering"]
            API[Query API<br/>Amazon API Gateway]
            QLAMBDA[Query Lambda<br/>AWS Lambda]
            CONV[(ConversationTable<br/>Amazon DynamoDB)]
            AUDIT[Audit log<br/>Amazon CloudWatch Logs]
            BEDROCK[Bedrock models<br/>Amazon Bedrock<br/>EU Regions]
            RERANK[Bedrock Rerank<br/>Amazon Bedrock<br/>eu-central-1]
        end

        SRC --> SFN --> BUCKET --> KB
        KB -->|writes| VEC
        SFN -.->|writes| FRESH
        SFN -->|starts and polls the ingestion job| KB
        API -->|question| QLAMBDA
        QLAMBDA -->|answer or refusal| API
        QLAMBDA -->|reads| VEC
        QLAMBDA -.->|reads and counts| FRESH
        QLAMBDA --> CONV
        QLAMBDA --> AUDIT
        QLAMBDA --> BEDROCK
        QLAMBDA --> RERANK
        CONV ~~~ BEDROCK
        AUDIT ~~~ RERANK
        VEC ~~~ FRESH
    ```

## The system on AWS

<div role="region" aria-label="The question and sync paths across AWS services. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/architecture-full.png"><img src="../assets/slides/architecture-full.png" alt="The question and sync paths across AWS services, with AWS Budgets setting the Spend stop through the Budget watcher" style="width: 1200px; max-width: none;"></a>
</div>

At run time, every compute unit is a Lambda function, a Step Functions state machine, the Backstage backend plugin (which runs in the host's Node.js backend) or a browser, and there is no container. The sequence diagrams of [the sync](importing-and-indexing.md#how-the-sync-keeps-the-index-up-to-date) and [the question path](question-path-reference.md#resources-on-the-question-path) show what the code does at run time.

## What each AWS service does

The services whose role is hard to guess are in the table. [AWS resources](aws-resources.md) lists every service with its names and IAM scope.

| Service | What it does in HIBA |
|---|---|
| [Amazon EventBridge Scheduler and Pipes](aws-resources.md#amazon-eventbridge-scheduler-and-pipes) | Scheduler starts the import of each source twice a day, and a Pipe turns each thumbs-down record into an email. |
| [Amazon SQS](aws-resources.md#amazon-sqs) | Carries the index requests from the import machine to the index machine and holds the deliveries that failed. |
| [AWS Budgets and Cost Anomaly Detection](aws-resources.md#aws-budgets-and-cost-anomaly-detection) | Track the spend of this project and notify us. At 100 % of actual spend, AWS Budgets notifies the Budget watcher, which sets the Spend stop ([Cost](cost.md#daily-question-cap-spend-stop-and-monthly-budget)). The other budget notices and Cost Anomaly Detection email the ops topic. |
| [AWS STS](aws-resources.md#aws-sts) | A laptop tool, not part of the runtime: the dev deploy script asks it who the caller is and fails early when the credentials are invalid. |
| [Amazon Bedrock AgentCore Evaluations](aws-resources.md#amazon-bedrock-agentcore-evaluations) | A laptop tool, not part of the runtime: the opt-in Eval judge scores a run of the eval runner offline. |

## The ingestion and retrieval stacks

The retrieval stack imports 4 values from the ingestion stack, and the ingestion stack imports nothing from it, so the dependency runs in one direction only. [Code](code.md#2-application-stacks-with-a-one-way-dependency) lists the 4 imported values.

Another project shares the AWS account and Region, so every stack name carries the `AskHiba` prefix and both budgets count only the resources with the project tag. [Sharing the AWS account](aws-resources.md#sharing-the-aws-account) says what that keeps apart. The [configuration reference](../deploy/configuration-reference.md) lists all settings and defaults.

| Stack | Name |
|---|---|
| Ingestion stack | `AskHibaIngestionStack` |
| Retrieval stack | `AskHibaRetrievalStack` |
| Documentation | `AskHibaRetrievalStack`, only with the context flag `docsSite=true` |

## EU residency

Both stacks run in `eu-west-1` in order to keep data in the EU. [EU residency](data-flow-inventory.md#eu-residency) gives the Region of each call, including Rerank in `eu-central-1`, and [Model configuration](question-path-reference.md#model-configuration) gives the checks that refuse a destination outside the EU. AWS Budgets is a global AWS service.

## The RAG pipeline

The RAG pipeline has 8 stages. Bedrock manages stages 2 to 4, and our code owns stages 1 and 5 to 8.

| Stage | What happens | Who runs it |
|---|---|---|
| 1. Ingestion | The changed GitLab and Confluence pages are copied into the Corpus bucket. | The importer Lambdas |
| 2. Chunking | Each document is split into passages. | The Bedrock Knowledge Base |
| 3. Embedding | Each passage becomes a vector, made with the embedding model. | The Bedrock Knowledge Base |
| 4. Index | The vectors are stored in S3 Vectors. | The Bedrock Knowledge Base |
| 5. Retrieval | The question is embedded and the index is searched. | The query Lambda |
| 6. Reranking | Bedrock Rerank reorders the passages. The code skips this stage when no reranker model is set. | The query Lambda |
| 7. Generation | `Converse` writes the answer. | The query Lambda |
| 8. Answer policy | The answer is checked before release. | The query Lambda |

Stages 1 to 4 are in the [Sync reference](sync-reference.md#stages-1-to-4-of-the-rag-pipeline) and stages 5 to 8 in the [Question path reference](question-path-reference.md#stages-5-to-8-of-the-rag-pipeline).

## How a question becomes an answer

[Answering](answering.md#the-question-path-end-to-end) follows a question from the chat widget in Backstage over `POST /query` to the query Lambda, where the [Answer policy](../glossary.md#answer-policy) checks every answer before release, and [Chat messages](chat-messages.md) lists every message and error the chat shows.

??? example "Watch a question go through the system"

    ![A question goes from the chat to the API and the query Lambda, which reads and saves the conversation, writes the audit record and replies](../assets/slides/question-path.gif)

    To step through it yourself, open the [repo explorer](repo-explorer.html).

??? example "Step through a question"

    <div class="hiba-player" data-player="question"></div>

The [code tour](code-tour.md) follows a question through the code.

## How a sync keeps the index up to date

A scheduled sync runs twice a day for each configured source independently ([How a sync starts](importing-and-indexing.md#how-a-sync-starts) gives the times). The import workflow (`ImportSource`) imports changed documents into the [Corpus bucket](../glossary.md#corpus-bucket), and a second workflow (`IndexSource`) runs the Knowledge Base [ingestion job](../glossary.md#ingestion-job), records the [last complete sync](../glossary.md#last-complete-sync) and releases the lock.

??? example "Watch a sync go through the system"

    ![IndexSource starts a Knowledge Base ingestion job and waits for it to finish](../assets/slides/sync-path-2.gif)

??? example "Step through a sync"

    <div class="hiba-player" data-player="sync"></div>

[Publish, change or remove a page](journey-content-owner.md) says when a change appears in answers. [Importing and indexing](importing-and-indexing.md) and the [Sync machines](sync-machines.md#sync-machines-state-by-state) cover the sync flow, resume rules and failure handling.

## Operations and optional resources

CloudWatch alarms publish to the ops topic in order to send a notification when something breaks. The ops topic is the SNS topic that the ingestion stack creates and that emails the alert address, and both stacks publish to it.

The [runbook](../RUNBOOK.md) gives each alarm's full id, meaning and first check, and a test checks that every alarm has a row there. [Failure modes](failure-modes.md) lists how each part fails, and a failed run sends an email to the alert address ([Sync failure emails](../RUNBOOK.md#sync-failure-emails)).

The [Ops and alarms view](repo-explorer.html#ops) of the repo explorer follows an alarm to the email.

The alarms of the retrieval stack are drawn in the [runbook](../RUNBOOK.md#alarm-names-periods-and-alert-emails), the thumbs-down email in [Feedback emails](../RUNBOOK.md#feedback-emails), the Budget watcher in [Cost](cost.md#daily-question-cap-spend-stop-and-monthly-budget), and the opt-in parts and the docs site in [AWS resources](aws-resources.md#amazon-bedrock-agentcore-evaluations).

## Deployment and its checks

Production deploys only through CI, behind a manual approval that shows the CloudFormation diff. The [CI pipeline](../ci-pipeline.md) lists the CI jobs, and [Update the dev account](../deploy-dev-from-a-laptop.md) covers a dev deploy. The checks that run before a deploy are drawn in [Run the same checks locally](../ci-pipeline.md#run-the-same-checks-locally).

Zensical builds `docs/` into `site/`, and the retrieval stack publishes it to a private S3 bucket through the query API when `docsSite=true`, in order to host the docs site in our own account.
