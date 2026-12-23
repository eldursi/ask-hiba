# AWS architecture

HIBA (Home of Intelligent Business Answers) answers employees' questions from the GitLab Markdown and Confluence pages imported into the system. Employees ask in the chat inside [Backstage](https://backstage.dunqa.io), and each reply is either an answer with cited sources or a Refusal (a reply saying the documentation does not support an answer). The whole system runs serverless on AWS in `eu-west-1`.

In order to answer questions from the configured GitLab and Confluence pages, HIBA runs as 2 application stacks: the ingestion stack imports and indexes the documents, and the retrieval stack answers questions. We draw the system here from the CDK code, the 2 application stacks and the optional docs stack.

To understand the domain terms used across these docs, such as [Spend stop](../glossary.md#spend-stop) or [Corpus bucket](../glossary.md#corpus-bucket), see the [glossary](../glossary.md). To see what is outstanding before production, read [Status and risks](status-and-risks.md); to see why HIBA uses this design instead of managed alternatives, read [ADR-0016](../adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md).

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
            QLAMBDA[Query Lambda<br/>AWS Lambda<br/>freshness check · cost guard<br/>open conversation · rewrite a follow-up<br/>search · generate · Answer policy<br/>record the question and answer]
            BEDROCK[Bedrock models<br/>Amazon Bedrock, eu-west-1<br/>embed · rewrite · answer · checks]
            RERANK[Bedrock Rerank<br/>Amazon Bedrock, eu-central-1]
        end

        SRC --> BUCKET --> KB --> QLAMBDA
        QLAMBDA --> BEDROCK
        QLAMBDA --> RERANK
        BUCKET -.freshness.-> QLAMBDA
        API -->|question| QLAMBDA
        QLAMBDA -->|one result:<br/>answer or refusal<br/>with index status| API
    ```

## The system on AWS

The picture shows both paths across the AWS services: the question path and the sync path.

<div role="region" aria-label="The question and sync paths across AWS services. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/architecture-full.png"><img src="../assets/slides/architecture-full.png" alt="The question and sync paths across AWS services" style="width: 1200px; max-width: none;"></a>
</div>

At run time, every compute unit is a Lambda function, a Step Functions state machine, the Backstage backend plugin (which runs in the host's Node.js backend) or a browser, and there is no container. The deployment diagrams below show what the CDK code declares. To see what the code does at run time, step by step, read the sequence diagrams in [the diagrams of the sync](importing-and-indexing.md#how-the-sync-keeps-the-index-up-to-date) and [the diagrams of the question path](question-path-reference.md#resources-on-the-question-path).

## What each AWS service does

In order to answer a question, the system moves data through the AWS services below, from the documents we import to the answer we return and the operations around them. To see the resources, names and IAM scope of a service, follow its link to AWS resources.

| Service | What it does in HIBA |
|---|---|
| [Amazon S3](aws-resources.md#amazon-s3) | Holds the imported documents in the Corpus bucket, the state files of the sync and the files of the docs site. |
| [Amazon Bedrock Knowledge Bases](aws-resources.md#amazon-bedrock-knowledge-bases) | Reads the documents from the Corpus bucket, splits each into passages, turns each passage into a vector and stores the vectors in S3 Vectors. |
| [Amazon S3 Vectors](aws-resources.md#amazon-s3-vectors) | Stores the vectors as the index that the query Lambda searches for the passages closest in meaning to a question. |
| [Amazon Bedrock models](aws-resources.md#amazon-bedrock-runtime-apis) | Embed the question, write the answer, rewrite follow-up questions, run the Non-answer check and, when a reranker model is set, reorder the passages. |
| [Amazon Bedrock Guardrails](aws-resources.md#2-amazon-bedrock-guardrails) | Check the question for prompt attacks and harmful content, mask personal data in the answer and block an answer that the retrieved passages do not support. |
| [Amazon API Gateway](aws-resources.md#amazon-api-gateway) | Receives the `/query` and `/feedback` requests and passes them to the query Lambda. |
| [AWS Lambda](aws-resources.md#aws-lambda) | Runs the query API, the importers, the sync helpers and the Budget watcher. |
| [AWS Step Functions](aws-resources.md#aws-step-functions) | Runs ImportSource, which imports a source, and IndexSource, which indexes it. |
| [Amazon EventBridge Scheduler and Pipes](aws-resources.md#amazon-eventbridge-scheduler-and-pipes) | Scheduler starts the import of each source twice a day, and a Pipe turns each thumbs-down record into an email. |
| [Amazon SQS](aws-resources.md#amazon-sqs) | Carries the index requests from the import machine to the index machine and holds the deliveries that failed. |
| [Amazon DynamoDB](aws-resources.md#amazon-dynamodb) | Holds the system state for the sync and the cost controls, the feedback on answers and the follow-up conversations. |
| [AWS Secrets Manager](aws-resources.md#aws-secrets-manager) | Holds the GitLab and Confluence tokens and, in the `secret-header` protection mode, the shared API secret. |
| [Amazon CloudWatch Logs](aws-resources.md#amazon-cloudwatch-logs) | Holds the audit trail, the logs of every Lambda and sync machine and the Knowledge Base ingestion logs. |
| [Amazon CloudWatch alarms](aws-resources.md#amazon-cloudwatch-alarms-and-dashboard) | Watch the sync, the answer path and the cost limits and publish to the ops topic when something breaks. |
| [Amazon SNS](aws-resources.md#amazon-sns) | Emails the alert address from the ops topic and carries Budgets notifications to the Budget watcher. |
| [AWS Budgets and Cost Anomaly Detection](aws-resources.md#aws-budgets-and-cost-anomaly-detection) | Track the spend of this project and notify us, and at 100 % of the monthly budget they start the Budget watcher, which sets the Spend stop. |
| [Amazon CloudFront](aws-resources.md#amazon-cloudfront) | Serves the docs site from a private S3 bucket in the docs stack. |
| [AWS IAM](aws-resources.md#aws-iam) | Gives each role only the access it needs, for example each importer reaches only its own S3 prefix. |
| [AWS CloudFormation and CDK](aws-resources.md#aws-cloudformation-and-cdk) | The CDK app describes the stacks, and CloudFormation creates and updates their resources. |
| [AWS STS](aws-resources.md#aws-sts) | A laptop tool, not part of the runtime: the dev deploy script asks it who the caller is and fails early when the credentials are invalid. |
| [Amazon Bedrock AgentCore Evaluations](aws-resources.md#amazon-bedrock-agentcore-evaluations) | A laptop tool, not part of the runtime: the opt-in Eval judge scores a run of the eval runner offline. |

## The ingestion and retrieval stacks

We split the deployment into 2 stacks. The retrieval stack imports 5 values from the ingestion stack, and the ingestion stack imports nothing from it, so the dependency runs in one direction only. To see the 5 imported values, read [the ingestion and retrieval stacks](code.md#2-application-stacks-with-a-one-way-dependency) on the Code page. A plain `cdk synth` builds the 2 stacks, and a context flag adds the docs stack, which serves this site through CloudFront. The chat has no hosting of its own, because it runs only inside Backstage.

Another project, `project-agent`, deploys into the same AWS account and Region, so every stack name carries the `Rag` prefix and both budgets count only the resources with the project tag. To see what that keeps apart and which account limits the 2 projects still share, read [Sharing the AWS account](aws-resources.md#sharing-the-aws-account). To find every resource with its name in the AWS console, its settings and its IAM scope, read [AWS resources](aws-resources.md), and to see all settings and defaults, read the [configuration reference](../deploy/configuration-reference.md).

| Stack | Name |
|---|---|
| Ingestion stack | `RagIngestionStack` |
| Retrieval stack | `RagRetrievalStack` |
| Docs stack | `RagDocsStack`, only with the context flag `docsStack=true` |

## EU residency

In order to keep data in the EU, both stacks run in `eu-west-1`. Model calls use `eu.` cross-Region inference profiles (Rerank runs in `eu-central-1`), and the checks refuse any destination outside the EU: `cdk synth` refuses a system profile whose prefix is not `eu.`, and the deploy tools read where an application profile routes ([Model configuration](question-path-reference.md#model-configuration)). CloudFront and AWS Budgets are global AWS services.

## The RAG pipeline

The RAG pipeline turns a source document into a checked answer in 8 stages. Bedrock manages chunking, embedding and vector storage (stages 2 to 4), while our code owns ingestion, hybrid retrieval, generation and the Answer policy (stages 1 and 5 to 8).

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

To follow a document through stages 1 to 4, read [Sync reference](sync-reference.md#stages-1-to-4-of-the-rag-pipeline), and to follow a question through stages 5 to 8, read [Question path reference](question-path-reference.md#stages-5-to-8-of-the-rag-pipeline).

## How a question becomes an answer

A question travels from the chat widget in Backstage to the Backstage backend plugin, which applies per-user limits, then over `POST /query` on API Gateway to the query Lambda.

The query Lambda runs the same steps for every question, and the [Answer policy](../glossary.md#answer-policy) checks every answer before the Lambda releases it. To see every message and error the chat shows, read [Chat messages](chat-messages.md).

??? example "Watch a question go through the system"

    ![A question goes from the chat to the API, the query Lambda and back](../assets/slides/question-path.gif)

    To step through it yourself, open the [repo explorer](repo-explorer.html).

??? example "Step through a question"

    <div class="hiba-player" data-player="question"></div>

To follow a question through the code, read the [code tour](code-tour.md). The [Answering page](answering.md#the-question-path-end-to-end) lists the rule that each check applies, and [A question](question-path-reference.md#resources-on-the-question-path) shows the request path on AWS.

## How a sync keeps the index up to date

A scheduled sync runs twice a day (at 03:00 and 12:00 UTC) for each configured source independently. The import workflow (`ImportSource`) imports changed documents into the [Corpus bucket](../glossary.md#corpus-bucket), and a second workflow (`IndexSource`) runs the Knowledge Base [Ingestion job](../glossary.md#ingestion-job), records the [Last complete sync](../glossary.md#last-complete-sync) and releases the lock. Failed runs send an email to the alert address ([Sync failure emails](../RUNBOOK.md#sync-failure-emails)).

??? example "Watch a sync go through the system"

    ![IndexSource starts a Knowledge Base ingestion job and waits for it to finish](../assets/slides/sync-path-2.gif)

    The animation shows the indexing steps. To step through the whole sync, from the schedule to the last complete sync, open the box below.

??? example "Step through a sync"

    <div class="hiba-player" data-player="sync"></div>

If you write pages and want to know when your change appears in answers, read [Publish, change or remove a page](journey-content-owner.md). To see the full 8-step sync flow, resume rules and failure handling, read [Importing and indexing](importing-and-indexing.md) and the [Sync reference](sync-reference.md#sync-machines-state-by-state).

## Operations and optional resources

In order to send a notification when something breaks, CloudWatch alarms publish to the ops topic, the SNS topic that the ingestion stack creates and that emails the alert address. Both stacks publish to it. For each alarm, the [runbook](../RUNBOOK.md) gives its full id, what it means and what to check or do first, and a test checks that every alarm has a row there. [Failure modes](failure-modes.md) lists how each part fails, and a failed Run sends an email to the alert address ([Sync failure emails](../RUNBOOK.md#sync-failure-emails)).

### Alarms and observability of the retrieval stack

In order to notify the team when the retrieval stack fails, CloudWatch alarms watch the API, query Lambda and audit log (10 alarms in the diagram below; the feedback and cost alarms appear in the next two sections).

??? example "Alarms of the retrieval stack"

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

### The feedback email

In order to tell the team about a negative rating, a Pipe (the AWS service that connects a stream to a target) reads each thumbs-down record from the feedback table and publishes one email to the ops topic.

??? example "The feedback email"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
    graph TD
        subgraph ret["RagRetrievalStack - answers"]
            FB["DynamoDB FeedbackTable - NEW_IMAGE stream"]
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

### The Budget watcher

In order to stop spending when the monthly budget is used up, AWS Budgets notifies the budget topic, which starts the Budget watcher Lambda to set the Spend stop (the DynamoDB item that blocks `/query` until it is cleared). To see how the budgets, the Daily question cap and the Spend stop work together, read [Cost](cost.md#daily-question-cap-spend-stop-and-monthly-budget).

??? example "The Budget watcher"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
    graph TD
        subgraph ing["RagIngestionStack - owns the Corpus"]
            OPS["SNS OpsAlerts"]
            STATE["DynamoDB SystemStateTable - Spend stop item"]
        end

        subgraph ret["RagRetrievalStack - answers"]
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

### The opt-in parts and the docs stack

In order to score the answers offline, a person can run AgentCore Evaluations (the AWS evaluation service) on a laptop on the output of the eval runner (the script that sends the test questions). It deploys nothing. The invocation logging part, when switched on with the context setting `invocationLogging=on`, logs the Bedrock model calls of the account and Region. The evaluation schedule part, when switched on with the context setting `evalSchedule`, sends scheduled questions through `/query`. The docs stack is added only by the context flag `docsStack=true`, and it serves the Zensical site through CloudFront.

??? example "The opt-in parts and the docs stack"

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

## Deployment and its checks

We deploy with scripts. A laptop deploys dev only, and production deploys only through CI, behind a manual approval that shows the CloudFormation diff. To see the CI stages, jobs and checks, read the [CI pipeline](../ci-pipeline.md), and for a dev deploy and the quick check, read [Deploy dev from a laptop](../deploy-dev-from-a-laptop.md).

In order to host the docs site in our own account, Zensical builds `docs/` into `site/` and `RagDocsStack` publishes it to a private S3 bucket behind CloudFront. Mermaid and web fonts are vendored in the repository so the site works offline and behind a firewall.

### Custom resources and pre-deploy checks

We declare the Knowledge Base and other AWS resources as native CloudFormation resources, using custom resources only where CloudFormation lacks a property. Before deployment, `cdk synth` checks query settings and the `eu.` prefix on system model profiles, and the deploy tools verify EU routing and the vector index mode.

??? example "The checks before a deploy"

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
