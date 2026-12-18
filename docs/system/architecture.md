# Architecture

In order to answer questions from the configured GitLab and Confluence pages, HIBA runs on AWS as 2 application stacks in eu-west-1: the ingestion stack imports and indexes the documents, and the retrieval stack answers questions. We draw the system here from the CDK code, the 2 application stacks and the optional docs stack. For a walk through what each part does and how a question, a sync and an alarm move through it, read the [system map](system-map.md).

## The system on AWS

The picture shows both paths across the AWS services: the question path and the sync path.

<div role="region" aria-label="The question and sync paths across AWS services. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/architecture-full.png"><img src="../assets/slides/architecture-full.png" alt="The question and sync paths across AWS services" style="width: 1200px; max-width: none;"></a>
</div>

At run time, every compute unit is a Lambda function, a Step Functions state machine, the Backstage backend plugin (which runs in the host's Node.js backend) or a browser, and there is no container. The deployment diagrams below show what the CDK code declares. To see what the code does at run time, step by step, read the sequence diagrams in [the diagrams of the sync](importing-and-indexing.md#how-the-sync-keeps-the-index-up-to-date) and [the diagrams of the question path](question-path-reference.md#resources-on-the-question-path).

## The ingestion and retrieval stacks

We split the deployment into 2 stacks. The retrieval stack imports 5 values from the ingestion stack, and the ingestion stack imports nothing from it, so the dependency runs in one direction only. To see the 5 imported values, read [the ingestion and retrieval stacks](code.md#2-application-stacks-with-a-one-way-dependency) on the Code page. A plain `cdk synth` builds the 2 stacks, and a context flag adds the docs stack, which serves this site through CloudFront. The chat has no hosting of its own, because it runs only inside Backstage.

Another project, `project-agent`, deploys into the same AWS account and Region, so every stack name carries the `Rag` prefix and both budgets count only the resources with the project tag. To see what that keeps apart and which account limits the 2 projects still share, read [Sharing the AWS account](aws-resources.md#sharing-the-aws-account). To find every resource with its name in the AWS console, its settings and its IAM scope, read [AWS resources](aws-resources.md).

| Stack | Name |
|---|---|
| Ingestion stack | `RagIngestionStack` |
| Retrieval stack | `RagRetrievalStack` |
| Docs stack | `RagDocsStack`, only with the context flag `docsStack=true` |

## EU residency

In order to keep data in the EU, both stacks run in eu-west-1. A Bedrock inference profile (the AWS routing name for a model) can send a model call to another EU Region, and the optional Rerank model (it reorders search results) runs in eu-central-1. CloudFront and AWS Budgets are global services that the stacks use.

When `cdk synth` runs, it refuses a system inference-profile ARN whose prefix is not `eu.`. An application inference profile has a random ID, so that check cannot see where it routes. In order to stop a call leaving the EU, the deploy tools read the profile's destinations and refuse any Region outside the allowed EU list.

## The RAG pipeline

The RAG pipeline (retrieval-augmented generation) is what turns a source document into a checked answer, and a document passes 8 stages between its source and an answer. Bedrock manages 3 of them, chunking, embedding and vector storage, and the repository owns the others. The query Lambda runs retrieval and generation itself (stages 5 to 7), which means one embedding call, one S3 Vectors `QueryVectors` call and then `Converse`, and the application owns the Answer policy (stage 8). There is one answer path, with no exact lookup and no `related` link.

| Stage | What happens | Who runs it |
|---|---|---|
| 1. Ingestion | The changed GitLab and Confluence pages are copied into the Corpus bucket. | The importer Lambdas |
| 2. Chunking | Each document is split into passages. | The Bedrock Knowledge Base |
| 3. Embedding | Each passage becomes a vector, made with the embedding model. | The Bedrock Knowledge Base |
| 4. Index | The vectors are stored in S3 Vectors. | The Bedrock Knowledge Base |
| 5. Retrieval | The question is embedded and the index is searched. | The query Lambda |
| 6. Reranking | Bedrock Rerank reorders the passages, only when a reranker model is set. | The query Lambda |
| 7. Generation | `Converse` writes the answer. | The query Lambda |
| 8. Answer policy | The answer is checked before release. | The query Lambda |

To follow a document through stages 1 to 4, read [Sync reference](sync-reference.md#stages-1-to-4-of-the-rag-pipeline), and to follow a question through stages 5 to 8, read [Question path reference](question-path-reference.md#stages-5-to-8-of-the-rag-pipeline).

## Operations and optional resources

In order to send a notification when something breaks, CloudWatch alarms publish to the ops topic, the SNS topic that the ingestion stack creates and that emails the alert address. Both stacks publish to it. For each alarm, the [runbook](../RUNBOOK.md) gives its full id, its count, what it means and what to check or do first, and a test checks that every alarm has a row there.

### Alarms and observability of the retrieval stack

In order to be told when the retrieval stack fails, we set alarms, and the diagram shows 10 of them. The feedback queue alarm and the 3 cost alarms are in the diagrams of the feedback email and the Budget watcher.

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

In order to tell the team about a negative rating, a Pipe (the AWS service that connects a stream to a target) reads each thumbs-down record from the feedback table and publishes one email to the ops topic. There is no limit on the number of these emails.

??? example "The feedback email"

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

### The Budget watcher

In order to stop spending when the monthly budget is used up, AWS Budgets notifies the budget topic, which starts the Budget watcher Lambda, and the Budget watcher sets the Spend stop. To see how the budgets, the daily question cap and the Spend stop work together, and how a person clears the Spend stop, read [Cost](cost.md#daily-question-cap-spend-stop-and-monthly-budget).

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

We deploy with scripts. A laptop deploys dev only, and production deploys only through CI, behind a manual approval that shows the CloudFormation diff. A dev deploy resolves the model ARN from Bedrock, shows the diff by default, checks the account read-only with `--checks`, and deploys with `--deploy`. A production deploy runs 3 steps, in CI only: validate, review and production deploy. To see the CI stages, jobs and checks, read the [CI pipeline](../ci-pipeline.md). A quick check script and an evaluation script call a deployed API.

In order to host the docs site in our own account, Zensical builds `docs/` into `site/`, and the docs stack publishes it to a private S3 bucket behind CloudFront. We store Mermaid and the fonts in the repository, so the site works offline and behind a firewall. We use no GitLab Pages, no GitHub Pages and no outside docs service.

| Item | Command |
|---|---|
| Dev deploy | `./scripts/deploy-dev.sh` |
| Production deploy | `pnpm run deploy:validate`, `deploy:review` and `deploy:production` |
| Quick check | `pnpm run quick-check` (needs `RAG_BASE_URL`) |
| Evaluation against a deployed API | `pnpm run eval:live` |

### Custom resources

We declare the Knowledge Base and the other resources as native CloudFormation resources. Three resources are custom resources, because CloudFormation cannot set them:

- A custom resource, always on, turns on full-text search on the vector index. The native CloudFormation property fails in eu-west-1 with a 403.
- A custom resource, always on, owns the guardrail that checks that an answer is grounded in the sources, because the native CloudFormation guardrail resource cannot set the grounding tier, the strictness level of that check.
- With the context setting `invocationLogging=on`, a custom resource sets Bedrock model invocation logging. CloudFormation has no resource type for it.

If we move to a Managed Knowledge Base, we declare it with the native type, not a custom resource.

### What synth and the deploy tools check

Before a deploy, `cdk synth` and the deploy tools check the configuration, such as the EU-only model rule above and the vector index mode.

- In order to keep the query Lambda's settings in one place, we declare them all in 1 query settings file. `cdk synth` fails when the code uses a setting that the file does not list, and the Lambda fails when it starts if a required setting is missing.
- Hybrid search runs only on an `ENHANCED` vector index. The production deploy review reads the index mode with the S3 Vectors SDK and refuses any other mode. On a first deploy there is no index yet, so it only warns.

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
