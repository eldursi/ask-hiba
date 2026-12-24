---
hide: [toc]
---

# AWS architecture

HIBA (Home of Intelligent Business Answers) answers employees' questions from the GitLab Markdown and Confluence pages imported into the system. Employees ask in the chat inside Backstage, and each reply is either an answer with cited sources or a Refusal (a reply saying the documentation does not support an answer). The whole system runs serverless on AWS in `eu-west-1`.

HIBA runs as 2 application stacks: the ingestion stack imports and indexes the documents, and the retrieval stack answers questions. The [glossary](../glossary.md) defines the domain terms, and [ADR-0016](../adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md) gives the reason for this design.

## How HIBA works

<div class="grid cards">
<ul>
<li><p><strong>Import</strong></p><p>Once sync schedules are turned on, a <a href="../glossary.md#sync">Sync</a> twice a day copies only new, changed or removed pages from GitLab and Confluence into the <a href="../glossary.md#corpus-bucket">Corpus bucket</a> in S3.</p></li>
<li><p><strong>Index</strong></p><p>A Bedrock Knowledge Base cuts each page into chunks, embeds them and stores them in an S3 Vectors index.</p></li>
<li><p><strong>Answer</strong></p><p>The query Lambda searches the index by keywords and meaning together (hybrid search) and asks a Bedrock model to write an answer with numbered citations.</p></li>
<li><p><strong>Check</strong></p><p>The Answer policy runs the Grounding check to confirm the sources support the answer, returning a Refusal instead of a guess when they do not.</p></li>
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

    The Corpus bucket holds documents and metadata files. The Knowledge Base writes vectors to the Vector index, and the sync state machines write sync records to the FreshnessTable. The Query Lambda reads vectors and sync records, updates the daily question counter, and it returns 1 result, an answer or a refusal with the index status, to the Query API.

    The Query Lambda does the freshness check, the cost guard, opening the conversation, rewriting a follow-up, the search, the generation, the Answer policy, the audit record and the translation of an error to an HTTP status. The Bedrock models embed, rewrite, answer and run the checks.

## The system on AWS

<div role="region" aria-label="The question and sync paths across AWS services. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/architecture-full.png"><img src="../assets/slides/architecture-full.png" alt="The question and sync paths across AWS services" style="width: 1200px; max-width: none;"></a>
</div>

At run time, every compute unit is a Lambda function, a Step Functions state machine, the Backstage backend plugin (which runs in the host's Node.js backend) or a browser, and there is no container. The sequence diagrams of [the sync](importing-and-indexing.md#how-the-sync-keeps-the-index-up-to-date) and [the question path](question-path-reference.md#resources-on-the-question-path) show what the code does at run time.

## What each AWS service does

[AWS resources](aws-resources.md) lists every service with its names and IAM scope. The services whose role is hard to guess are below.

| Service | What it does in HIBA |
|---|---|
| [Amazon EventBridge Scheduler and Pipes](aws-resources.md#amazon-eventbridge-scheduler-and-pipes) | Scheduler starts the import of each source twice a day, and a Pipe turns each thumbs-down record into an email. |
| [Amazon SQS](aws-resources.md#amazon-sqs) | Carries the index requests from the import machine to the index machine and holds the deliveries that failed. |
| [AWS Budgets and Cost Anomaly Detection](aws-resources.md#aws-budgets-and-cost-anomaly-detection) | Track the spend of this project and notify us, and at 100 % of the monthly budget the actual-spend notice starts the Budget watcher, which sets the Spend stop. The other budget notices and Cost Anomaly Detection email the ops topic. |
| [AWS STS](aws-resources.md#aws-sts) | A laptop tool, not part of the runtime: the dev deploy script asks it who the caller is and fails early when the credentials are invalid. |
| [Amazon Bedrock AgentCore Evaluations](aws-resources.md#amazon-bedrock-agentcore-evaluations) | A laptop tool, not part of the runtime: the opt-in Eval judge scores a run of the eval runner offline. |

## The ingestion and retrieval stacks

We split the deployment into 2 stacks. The retrieval stack imports 4 values from the ingestion stack, and the ingestion stack imports nothing from it, so the dependency runs in one direction only. [Code](code.md#2-application-stacks-with-a-one-way-dependency) lists the 4 imported values. A plain `cdk synth` builds the 2 stacks, and a context flag adds documentation hosting to retrieval through its API.

Another project shares the AWS account and Region, so every stack name carries the `AskHiba` prefix and both budgets count only the resources with the project tag. [Sharing the AWS account](aws-resources.md#sharing-the-aws-account) says what that keeps apart. The [configuration reference](../deploy/configuration-reference.md) lists all settings and defaults.

| Stack | Name |
|---|---|
| Ingestion stack | `AskHibaIngestionStack` |
| Retrieval stack | `AskHibaRetrievalStack` |
| Documentation | `AskHibaRetrievalStack`, only with the context flag `docsSite=true` |

## EU residency

In order to keep data in the EU, both stacks run in `eu-west-1`. Model calls use `eu.` cross-Region inference profiles (Rerank runs in `eu-central-1`), and the checks refuse any destination outside the EU ([Model configuration](question-path-reference.md#model-configuration)). AWS Budgets is a global AWS service.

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

A question travels from the chat widget in Backstage to the Backstage backend plugin, which applies the shared in-flight limit, then over `POST /query` on API Gateway to the query Lambda. The [Answer policy](../glossary.md#answer-policy) checks every answer before the query Lambda releases it. [Chat messages](chat-messages.md) lists every message and error the chat shows.

??? example "Watch a question go through the system"

    ![A question goes from the chat to the API, the query Lambda and back](../assets/slides/question-path.gif)

    To step through it yourself, open the [repo explorer](repo-explorer.html).

??? example "Step through a question"

    <div class="hiba-player" data-player="question"></div>

The [code tour](code-tour.md) follows a question through the code, and [Answering](answering.md#the-question-path-end-to-end) lists the rule that each check applies.

## How a sync keeps the index up to date

A scheduled sync runs twice a day (at 03:00 and 12:00 UTC) for each configured source independently. The import workflow (`ImportSource`) imports changed documents into the [Corpus bucket](../glossary.md#corpus-bucket), and a second workflow (`IndexSource`) runs the Knowledge Base [Ingestion job](../glossary.md#ingestion-job), records the [Last complete sync](../glossary.md#last-complete-sync) and releases the lock.

??? example "Watch a sync go through the system"

    ![IndexSource starts a Knowledge Base ingestion job and waits for it to finish](../assets/slides/sync-path-2.gif)

    The animation shows the indexing steps. The box below steps through the whole sync.

??? example "Step through a sync"

    <div class="hiba-player" data-player="sync"></div>

[Publish, change or remove a page](journey-content-owner.md) says when a change appears in answers. [Importing and indexing](importing-and-indexing.md) and the [Sync reference](sync-reference.md#sync-machines-state-by-state) cover the sync flow, resume rules and failure handling.

## Operations and optional resources

In order to send a notification when something breaks, CloudWatch alarms publish to the ops topic, the SNS topic that the ingestion stack creates and that emails the alert address. Both stacks publish to it. The [runbook](../RUNBOOK.md) gives each alarm's full id, meaning and first check, and a test checks that every alarm has a row there. [Failure modes](failure-modes.md) lists how each part fails, and a failed Run sends an email to the alert address ([Sync failure emails](../RUNBOOK.md#sync-failure-emails)).

### Alarms and observability of the retrieval stack

The [Ops and alarms view](repo-explorer.html#ops) of the repo explorer follows an alarm to the email.

In order to notify the team when the retrieval stack fails, CloudWatch alarms watch the API, query Lambda and audit log (10 alarms in the diagram below; the feedback and cost alarms appear in the next two sections).

??? example "Alarms of the retrieval stack"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
    graph TD
        subgraph ing["AskHibaIngestionStack - owns the Corpus"]
            OPS["SNS OpsAlerts"]
        end

        subgraph ret["AskHibaRetrievalStack - answers"]
            APIGW["API Gateway REST"]
            QFN["Lambda QueryFn - answer path, Node 24, reserved concurrency"]
            AUD["CloudWatch Logs /ask-hiba/audit-retrieval"]
            OBS["ObservabilityConstruct - metric filters, dashboard, 6 alarms incl. ObservabilityCapReachedAlarm, ObservabilityPermanentFailuresAlarm"]
        end

        AUD -->|"metric filters"| OBS
        QFN -->|"AuditDeliveryFailed metric filter"| OBS
        OBS -.->|"6 alarms"| OPS
        APIGW -.->|"API 5xx"| OPS
        QFN -.->|"errors, throttles,<br/>p95 duration"| OPS
    ```

### The feedback email

In order to tell the team about a negative rating, a Pipe (the AWS service that connects a stream to a target) reads each thumbs-down record from the feedback table and publishes one email to the ops topic.

??? example "The feedback email"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
    graph TD
        subgraph ret["AskHibaRetrievalStack - answers"]
            FB["DynamoDB FeedbackTable - NEW_IMAGE stream"]
            PIPE["EventBridge Pipe FeedbackNotify - filter verdict = down, batch 1, 2 retries, max age 1 h"]
            FQ["SQS FeedbackNotifyDlq - failed records"]
            ALM["CloudWatch FeedbackNotifyDlqAlarm - 1 message in 5 min"]
        end

        subgraph ing["AskHibaIngestionStack - owns the Corpus"]
            OPS["SNS OpsAlerts"]
        end

        FB -->|"stream, verdict<br/>down only"| PIPE
        PIPE -.->|"a record that<br/>fails 3 times"| FQ
        FQ -.->|"visible messages"| ALM
        PIPE -->|"1 email per report"| OPS
        ALM -.-> OPS
    ```

### The Budget watcher

In order to stop spending when the monthly budget is used up, AWS Budgets notifies the budget topic, which starts the Budget watcher Lambda to set the Spend stop (the DynamoDB item that blocks `/query` until it is cleared). [Cost](cost.md#daily-question-cap-spend-stop-and-monthly-budget) explains how the budgets, the Daily question cap and the Spend stop work together.

??? example "The Budget watcher"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
    graph TD
        subgraph ing["AskHibaIngestionStack - owns the Corpus"]
            OPS["SNS OpsAlerts"]
            STATE["DynamoDB FreshnessTable - Spend stop item"]
        end

        subgraph ret["AskHibaRetrievalStack - answers"]
            BRK["Lambda Budget watcher - its log group and errors feed 3 alarms"]
            PROF["application inference profile - CDK copy of modelArn, tagged project=ask-hiba"]
            BUDG["AWS Budgets monthly - user:project ask-hiba filter, 100 percent starts the Budget watcher"]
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

### The opt-in parts and the docs site

In order to score the answers offline, a person can run AgentCore Evaluations (the AWS evaluation service) on a laptop on the output of the eval runner. It deploys nothing. Context setting `invocationLogging=on` switches on logging of the Bedrock model calls of the account and Region, `evalSchedule` switches on scheduled questions through `/query`, and `docsSite=true` serves the Zensical site through API Gateway.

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

## Deployment and its checks

We deploy with scripts. A laptop deploys dev only, and production deploys only through CI, behind a manual approval that shows the CloudFormation diff. The [CI pipeline](../ci-pipeline.md) lists the CI jobs, and [Update the dev account](../deploy-dev-from-a-laptop.md) covers a dev deploy.

In order to host the docs site in our own account, Zensical builds `docs/` into `site/` and the retrieval stack publishes it to a private S3 bucket through the query API when `docsSite=true`.

### Custom resources and pre-deploy checks

We use custom resources only where CloudFormation lacks a property. Before deployment, `cdk synth` checks the query settings and the `eu.` prefix on system model profiles, a test in `pnpm run check` checks that every query Lambda variable is in the contract, and the deploy tools verify EU routing and the vector index mode at review.

??? example "The checks before a deploy"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
    flowchart TD
        CTX[CDK context: modelArn, nonAnswerCheckModelArn,<br/>indexWarnAfterHours,<br/>rerankerModelArn,<br/>guardrailTier, embeddingModelArn] --> SYN{cdk synth}
        ENVC[contracts/query-settings.ts<br/>every QueryFn setting] --> TEST[env-contract test<br/>pnpm run check]
        SYN -->|assertEuModelArn - rejects a system<br/>inference profile whose prefix is not eu.| STACKS[2 stacks: AskHibaIngestionStack,<br/>AskHibaRetrievalStack<br/>docsSite=true adds docs routes]
        TEST -->|variable not in the contract| TFAIL[test fails]
        SYN -->|unknown guardrailTier,<br/>sourceImport concurrency over 40,<br/>syncSchedulesEnabled with sourceMock| STOP[synth fails]
        STACKS --> NATIVE[S3 Vectors Knowledge Base, Lambda, API GW, DynamoDB,<br/>Step Functions, InputOutputGuardrail - native CDK]
        PRE[Live checks at review:<br/>deploy-dev.sh --checks /<br/>pnpm run deploy:review] --> RES{checkModelRegion<br/>GetInferenceProfile destinations}
        RES -->|all in<br/>EU_INFERENCE_REGIONS| DEP[deploy]
        RES -->|any other Region| REF[refuse]
        REV[pnpm run deploy:review -<br/>production] --> IDXM{indexModeVerdict<br/>vector index mode}
        IDXM -->|ENHANCED, or no<br/>index yet - warn| DEP
        IDXM -->|any other mode| REF
    ```
