# Status, risks and Owner actions

Go-live requires the [release checks](../release-checks.md#before-access-opens) and closed Owner decisions below, except row 5.5, which closes 1 month after go-live.

## What runs where

Production runs a deployment under an earlier service name.

[Rebuild the production stacks under the service name](../deploy/rename-cutover.md) deletes it and deploys `AskHibaIngestionStack` and `AskHibaRetrievalStack`, with downtime and no data migration.

The Owner decides which retained resources stay and approves the recovery choice, the deletion and the new diff.

`deployment/production.json` holds placeholder values and configures no GitLab project or Confluence space. The GitLab CI pipeline has not run, because GitHub holds the repository.

We do not know which live tests ran in the legacy production stacks, so every check under [Checks to run after the rebuild](#checks-to-run-after-the-rebuild) counts as not run.

The dev account holds both HIBA stacks in `eu-west-1`, with the source mock as the source, both sync schedules disabled and the API accepting requests without credentials. Rows 4.4, 4.6 and 5.8 describe the dev account and have not been re-read against it.

## Owner decisions and actions

To close a row below, the Owner decides it and then deletes the row. We do not renumber the other rows, because other pages cite row numbers.

While preparing the deploy, you also settle rows 2.2, 4.1, 4.2 and 5.1 in [Decisions and values to settle](../deploy/prepare.md#decisions-and-values-to-settle).

### Access and security

Each row is 1 decision or action for the Owner:

| # | Decision or action | Why it matters |
|---|---|---|
| 2.2 | Token custody: who rotates the GitLab and Confluence tokens, and where the expiry dates are tracked | A gitlab.com token expires and the sync then fails until someone rotates it ([The GitLab token](../sources-and-tokens.md#the-gitlab-token)) |
| 2.3 | Keep Bedrock model invocation logging off | Prompts carry document text, so logging them stores document text and questions |
| 2.5 | Service accounts for GitLab and Confluence, and a production AWS account for the system, in place of the Owner's personal tokens and dev account | Tokens that belong to a person's account stop working when that account closes. The platform team can create the service accounts |
| 2.6 | The Owner's AWS role, which reads the audit logs, the feedback table and the Corpus bucket, and can unmask masked log data | The code shows no restriction beyond IAM. Whether only this role has CloudWatch Logs read permission depends on the account and is unverified ([audit log readers](#audit-log-readers)). The data is described in [personal data and retention](data-flow-inventory.md). The role is created in [Verify and go live](../deploy/hand-over.md#create-the-owners-aws-role), and the Owner names the people who can assume it |

### Privacy and data

Each row is 1 decision or action for the Owner:

| # | Decision or action | Why it matters |
|---|---|---|
| 3.2 | Which country-specific personal data types the invocation log group masks on read ([Invocation log masking](data-flow-inventory.md#10-invocation-log-masking)) | The policy masks the generic types (names, email addresses, addresses, IP addresses, card numbers and keys) and the UK ones (phone and national insurance numbers), which match the UK national insurance number in the Guardrail's output list |

### Cost decisions

Each row is 1 decision or action for the Owner:

| # | Decision or action | Why it matters |
|---|---|---|
| 4.1 | The daily question cap and the monthly budget for the production account | The monthly budget must be at least the minimum that the [cost](cost.md#daily-question-cap-spend-stop-and-monthly-budget) page gives. Below it, normal use sets the Spend stop, the item in DynamoDB that makes the system block questions. The values go in the deployment file ([Fill the deployment file](../deploy/prepare.md#fill-the-deployment-file)) |
| 4.2 | Who activates the `project` cost-allocation tag in the production account | Without the active tag the budgets see no spend. See [Activate the cost tag](../deploy/hand-over.md#activate-the-cost-tag) |
| 4.4 | Delete the log groups that deleted dev stacks leave in the dev account | The 3 log groups of the custom-resource Lambdas of `AskHibaIngestionStack` (the Lambda functions that CloudFormation runs during a deploy) have no retention period, so their logs are never deleted. Exclude the log group of the current dev stack, because its name starts with the same prefix |
| 4.6 | Delete the Knowledge Base `rag-s3v-kb` from the dev account | The old Knowledge Base stays after the stack drops it. Find it with `aws bedrock-agent list-knowledge-bases --query "knowledgeBaseSummaries[?starts_with(name,'rag-s3v-kb')].[name,knowledgeBaseId]"`, check that no stack still owns it, then delete it with `aws bedrock-agent delete-knowledge-base --knowledge-base-id <id>` |

### Operations

Each row is 1 decision or action for the Owner:

| # | Decision or action | Why it matters |
|---|---|---|
| 5.1 | Alert address for the production account (a team address or channel, not a person) and a named Owner for the alarms | Dev alerts go to the Owner's personal email |
| 5.2 | Who reads the feedback (thumbs-down reports) and the refusals alarm | Without a reader, nobody sees when answers get worse. Each new thumbs-down sends 1 email to the alert address |
| 5.3 | Baseline retrieval quality on a small real corpus before opening HIBA to all teams | The index has no real documents until a real sync completes |
| 5.4 | Put a real GitLab token in the dev `GitlabToken` secret before dev syncs a real GitLab | When deployed with the source mock, `GitlabToken` holds a placeholder, so syncing a real GitLab with it fails with HTTP 401 and triggers alerts. See [Put a token into its secret](../sources-and-tokens.md#put-a-token-into-its-secret) |
| 5.5 | Review the Non-answer check 1 month after go-live | Count its calls and refusals before the 30-day audit log expires and decides whether to reopen the decision to keep it, as [Review the Non-answer check](../operations.md#review-the-non-answer-check) describes |
| 5.6 | Which role starts a sync, sets the Spend stop, deletes objects, stops the feedback emails and disables a schedule, and who responds to alarms at night | The repository names no role or person for these actions, as [Alarms](../RUNBOOK.md#alarm-names-periods-and-alert-emails) and [Verify and go live](../deploy/hand-over.md) note |
| 5.8 | Before the next dev deploy, check whether `SyncNoRedrive` is attached to any dev IAM role, and detach it first if so | CloudFormation replaces the managed policy `SyncNoRedrive` on that deploy. Check with `aws iam list-policies --scope Local --query "Policies[?contains(PolicyName,'SyncNoRedrive')].[PolicyName,Arn,AttachmentCount]"` |

### Sync at company scale

Each row is 1 decision or action for the Owner:

| # | Decision or action | Why it matters |
|---|---|---|
| 6.1 | Corpus numbers: Markdown files per project, pages per space, the largest space, the GitLab plan, and whether GitLab is gitlab.com or self-managed | They set the batch size and the pacing |

### Checks on a deployed system

Each row is 1 check that runs on a deployed system:

| # | Check | How to check | Checked on | Result |
|---|---|---|---|---|
| 7.2 | A sync reads the list of allowed projects and spaces that is packaged with the importer | Start one sync with a real token. Expect the importer Lambda log to show the projects in `allowed-projects.json`, and the spaces in `allowed-spaces.json` when Confluence is on | | The package and the environment were checked. No sync with a real token has run |

## Changes to build before go-live

The deployment guide does not cover these changes. The Owner raises a ticket for each one.

- Give HIBA the subdomain `ask-hiba.<your-domain>`. It serves both the query API and the docs site, each at a different endpoint. The ticket settles the endpoints and who creates the DNS record and the certificate.
- Review how Backstage authenticates to the API. The API accepts requests without authentication ([API authentication is deferred](../adr/0020-api-authentication-is-deferred.md)).
- Decide whether the API must identify each user and bind conversations to that identity. Backstage checks its website sign-in, and the AWS API receives no user identity.
- Add a VPC configuration, so that the API and the calls to Bedrock use a private network path (SEC-13).

## Checks to run after the rebuild

Record the date, the command and its output for each item, and report them with the [go-live checklist](../deploy/hand-over.md#go-live-checklist). The phase pages give the steps.

### While you prepare and deploy

- Choose the production chat model. Only Claude Haiku 4.5 has been used, so run the [Evaluation](../deploy/company-evaluation-set.md) with any other model before you choose it (OPS-18).
- Time the Claude Marketplace subscription after the first model call (up to 15 minutes).
- Check whether Cohere Rerank 3.5 has a Marketplace product and that its subscription in eu-central-1 exists (`get-foundation-model-availability` for `cohere.rerank-v3-5:0` after the first invocation).
- Record the 3 values that the Titan Text Embeddings V2 agreement command prints.
- Time the first production deploy (estimated at 15 to 30 minutes).
- Read the Lambda concurrency limit on the Service Quotas page (dev reads 400, 378 unreserved). Run the [account concurrency failure test](../failure-tests.md#r14-account-concurrency). Read the Bedrock quotas of the chosen model ([dev figures](question-path-reference.md#limits-on-the-question-path)).
- Read the account's model invocation logging configuration with `aws bedrock get-model-invocation-logging-configuration`.
- On the first pipeline run, read every `WARN` line of the review log, and check the 3 points that [GitLab CI pipeline](../ci-pipeline.md) lists: the template hash, the pinned AWS CLI zip and the reviewed `cdk.out` folder.

### After the deploy, before access opens

- Run the first real GitLab sync, time it, and check the importer log against row 7.2 (SYNC-1).
- Run the first real Confluence sync, and open the citation of a page with a long title to check that the short address opens the right page.
- Test retrieval after a page is updated and after a page is deleted in a real source.
- Run a drill of [urgent removal](../operations.md#urgent-removal) for each source.
- Run the Knowledge Base lifecycle in the production account.
- Review what the service accounts can read (SEC-3).
- Have the Backstage owner install the 2 plugins, then send a signed-in and a signed-out request through them (CHAT-5, CHAT-9).
- Build the [company evaluation set](../deploy/company-evaluation-set.md) after the first sync. The Owner approves the cases and sets the pass marks (EVAL-1, EVAL-5, EVAL-9, EVAL-13).
- Run the Owner's spot check of about 30 real questions and record the retrieval baseline (row 5.3).
- Ask a question, then a follow-up with the first answer's session id in the `x-ask-hiba-session-id` header. The test passes when the second answer is in context and has at least 1 citation.
- Run a Spend stop drill as [Spend stop](../operations.md#spend-stop) describes (COST-4, COST-5).
- Check that personal data masking works in a live answer.
- Run the thumbs-down request of the Bruno collection against the deployed API.
- Run the [release checks](../release-checks.md#before-access-opens) (OPS-15, OPS-19).

### After the first month

- Check in Cost Explorer that tagged model spend appears, compare the first bill with the [cost](cost.md) estimates and confirm the monthly budget (COST-6).
- Check that a real budget notification reaches the Budget watcher.
- Compare the embedding cost of the first full ingestion (estimated at about 10 USD, [semantic chunking decision](../adr/0021-both-knowledge-base-data-sources-use-semantic-chunking.md#consequences)) with the bill.
- Run [Review the Non-answer check](../operations.md#review-the-non-answer-check) before the 30-day audit log expires (row 5.5).
- Read the p95 of the query Lambda `Duration` against the stage rate that [Q2.1](failure-modes-question-path.md#q21-the-stage-throttle-rejects-the-excess) assumes (about 6 s per answer). In dev, 2 records of the p95 differ: 3.07 s over 11 invocations, a figure whose source the repository does not record, and 4.37 s over 81 test invocations in 30 days in the comment of `infra/constructs/query-api-construct.ts`. Neither is real traffic. Which figure the dev log shows is unknown, and we confirm it by reading `Duration` in the dev CloudWatch log group.
- Check the alarm thresholds against real traffic, starting with `ObservabilityBedrockThrottlesAlarm` (5 throttles in 5 minutes, not calibrated, [Alarms](../RUNBOOK.md#bedrock-throttles-model-calls)) and the [O3](failure-modes.md#o3-alarm-thresholds-do-not-fit-the-traffic) thresholds.
- Check that the stale-index warning appears when a sync has not completed for longer than the warning age.

## Risks and what we do about them

The Owner works through these risks before access opens in the production account. A risk with no level has not been rated, and a blank cell means the page records nothing for it. Each row is 1 risk.

| Level | Risk | What we do about it, or what closes it | Where it is decided |
|---|---|---|---|
| High | A successful CDK deploy shows that the infrastructure exists. It does not show that the imported content is correct, that the index is fresh or that the answers are good. | Run the checks before access opens. | [Release checks](../release-checks.md#before-access-opens) |
| High | The API accepts requests without authentication and has no IP allowlist, and the Backstage plugin checks the sign-in, not access to each page. | Index only employee-readable content. | [API authentication is deferred](../adr/0020-api-authentication-is-deferred.md) |
| High | The `project` cost tag is active in dev, and whether it is active in the production account is not known, so the budget can see no spend. Model token rates are estimates until the first real bill. | Activate the tag, keep the daily cap and the Spend stop, and check Cost Explorer for tagged model spend after the first month. Rows 4.1 and 4.2 hold the Owner's actions. | [Cost](cost.md) |
| Medium | Source onboarding can bring stale, withdrawn or mis-scoped content. | Start with few sources, and exercise a pause, a deletion and a re-index. | |
| Medium | The Backstage plugin has not run in the company Backstage. | Install the exact tarball, test that a signed-out request is denied, test the backend, and record the egress. | |
| Deferred | There are no attachments and no per-document access control. | Do not index content that needs them. | |
| | The audit log keeps the raw question and the source IP. Deletion is by automatic expiry. A project or space stays indexed while it is configured for import. | [Personal data and retention](data-flow-inventory.md) lists the constraints. | Row 2.6 |
| | The Rerank fee carries no `project` tag, so the budget does not see it. [Cost](cost.md#what-a-question-costs) gives 0.002 to 0.004 USD a question, 7.50 to 15.00 USD a month at the cap. We do not know how AWS counts the queries for passages of up to 512 tokens or for a question of 8,500 tokens. | A Rerank usage report from the account gives the query count. | `rerankerModelArn` |
| | Each data source's `inclusionPrefixes` must stay scoped to its source prefix (`gitlab/`, `confluence/`), so that the connector never crawls `ingestion-state/`. | | |
| | Lock-in, and tuning that we cannot inspect: the Bedrock Knowledge Base owns chunking, embedding and indexing. | The Corpus bucket and the `AnswerGeneration` interface reduce the lock-in, and the Guardrails and answer steps in the audit record give control around the managed service. | |

The requirements that the system does not meet yet are the rows of [Requirements](requirements.md) whose "How we meet it" cell records a gap.

## Dependency risks

### S3 Vectors has only raw CloudFormation resources (high)

CDK has no higher-level construct for S3 Vectors, so `VectorBucket` and `VectorIndex` are raw CloudFormation resources with no CDK safety checks. Chunking and `nonFilterableMetadataKeys` cannot change in place (root `AGENTS.md`, "Cannot change in place").

### The answer's XSS safety is a dependency default (high)

The chat renders answers with `react-markdown`, which escapes raw HTML unless a plugin such as `rehype-raw` turns it back on. The frontend source has none of `rehype-raw`, `dangerouslySetInnerHTML` or a `skipHtml` override.

Adding `rehype-raw` would let a malicious corpus page run stored XSS in a colleague's browser. No test covers this, so reviewers must reject `rehype-raw`, `dangerouslySetInnerHTML` and `skipHtml={false}` in the chat code.

### Material UI v4 in the Backstage plugin (medium)

The plugin uses the unmaintained v4 line of Material UI, because the targeted Backstage version forces it. We replace it when the Backstage host moves to its new UI library.

### Security audit of dependencies (low)

CI runs `pnpm audit --prod --audit-level=high` in both install roots. 1 react-router advisory in the frontend is an accepted risk, because every Backstage release still requires react-router 6.

### Every Node Lambda bundles its own AWS SDK (low)

In production, all 9 Node Lambdas bundle their pinned AWS SDK clients: the query Lambda, the Budget watcher and the 7 ingestion Lambdas. The eval runner adds a 10th only when `evalSchedule` is set, and a dev deploy with the source mock adds 1 more.

Artefacts are larger, and an SDK security fix requires redeploying every function. We accept this so runtime versions stay pinned.

## AWS limits the design depends on

Each row is 1 AWS fact, what it constrains and where AWS documents it:

| AWS fact | What it constrains | Source |
|---|---|---|
| A Bedrock Knowledge Base on S3 Vectors caps custom metadata per vector below the raw S3 Vectors limits, as the [Sync reference](sync-reference.md#stage-4-index) shows. | The metadata of each document. | [S3 Vectors limitations](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-limitations.html) |
| The Knowledge Base has no `startsWith` or `stringContains` filter. | The metadata filters a retrieval can use. | [S3 Vectors with a Bedrock Knowledge Base](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-bedrock-kb.html), [Manual metadata filtering](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-config.html#kb-test-config-filters) |
| Amazon Rerank and Cohere Rerank do not list eu-west-1. | Reranking, which uses a foundation model in eu-central-1. | [Reranking Regions](https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-supported.html) |
| Titan Text Embeddings V2 is supported for Knowledge Base embeddings in eu-west-1. | The embedding model. | [Knowledge Base supported models and Regions](https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-base-supported.html) |
| The `eu.` inference profiles route only across EU Regions. | Generation and Non-answer check calls, which must stay in the EU. | [Inference profiles](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-support.html) |
| Contextual grounding in `ApplyGuardrail` needs the source, the question and the answer together. | The single Grounding check that every answer passes. | [Contextual grounding check](https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-contextual-grounding-check.html) |
| Model calls are metered by token. | The budget, which still needs a real bill to confirm the estimate. | [Amazon Bedrock pricing](https://aws.amazon.com/bedrock/pricing/) |

The repository records no check of these rows against the linked AWS pages. A change to any of them means we review the design.

## Claims we have not verified

Each item names the claim, the page that holds it and how we would confirm it.

### Not observed live

- No failed Map run, timed-out sync task or importer duration alarm has been observed live. The metadata limit and throughput are not measured against a real corpus.
- A live DynamoDB throttle could not be forced in the sync acceptance test, so that scenario is untested.
- A lost response to the call that starts a Bedrock ingestion job cannot be forced in dev, so only the tests, which run the sync step functions in a local simulator, cover it.

### Cost estimates

- The Knowledge Base counts the 512-token passage size with the embedding tokenizer, not the Claude one ([Token and text sizes](cost.md#token-and-text-sizes)). We confirm it with a token count of a stored chunk.
- Personal-data masking stays within 5 text units, which holds only at 6.25 characters per output token or less (same section). We confirm it by measuring the characters per output token.
- The choice of the factor 0.07 USD a question in the budget rule is not recorded ([Daily question cap, Spend stop and monthly budget](cost.md#daily-question-cap-spend-stop-and-monthly-budget)). The Owner decides it.
- The DynamoDB units a question uses besides the Cost guard (dev upper bound 5.6 read and 5.0 write units, including sync traffic), and the S3 Vectors bytes a query processes at company size (the dev index holds 4 vectors) ([Cost per question](cost.md#cost-per-question)). We confirm them with a run with the importers idle and a measure on the company-size index.

### Query Lambda memory

- We assume that 128 MB causes integration timeouts on a cold start, so the query Lambda runs at 512 MB ([AWS Lambda](aws-resources.md#aws-lambda)). In dev, 5 cold starts at 512 MB had an Init Duration of 410 to 528 ms and used at most 118 MB. We confirm it with a cold-start measurement at 128 MB.

### Deploy-time SDK install

- The 2 custom resources that set `textSearchConfigurations` on the S3 Vectors index and the grounding `tierConfig` on the Guardrail install the latest AWS SDK from npm (`installLatestAwsSdk: true`). If the install fails, the handler logs `Failed to install latest AWS SDK v3` and falls back to the bundled SDK. The bundled SDK drops an unknown field without an error ([Lambda Node.js](https://docs.aws.amazon.com/lambda/latest/dg/lambda-nodejs.html)). We confirm it by comparing the installed `client-s3` version in `eu-west-1` with the SDK release that added each field.

### Personal data and retention

- <a id="audit-log-readers"></a>The audit log group has no resource policy and no KMS key in the code (`AuditLogGroup` in `infra/retrieval-stack.ts`). The synthesized template has no `AWS::Logs::ResourcePolicy`. Who can read the group is decided by the identity (IAM) policies in the account, which the repository does not record, so the claim that only the Owner's AWS role reads it is unverified ([Personal data and retention](data-flow-inventory.md)). We confirm it by listing the IAM policies in the account that allow `logs:GetLogEvents` or `logs:FilterLogEvents` on that group.
- What an X-Ray trace segment of the query API stage holds ([Data flow inventory](data-flow-inventory.md)). We confirm it by reading a trace from dev.
- Invocation-log delivery after removing a stack with `RETAIN` ([Invocation log content](data-flow-inventory.md#9-invocation-log-content)): the delivery role and its grants follow normal stack deletion. We confirm it with a dev test that removes a retained stack and checks a later model call.
- The production account has no account-level model invocation logging configuration ([EU residency](data-flow-inventory.md#eu-residency)). Dev returns an empty configuration. We confirm it by reading `GetModelInvocationLoggingConfiguration` in production.
- How long AWS keeps the input of an on-demand AgentCore `Evaluate` call ([Eval judge data](data-flow-inventory.md#11-eval-judge-data)). The AWS docs do not say, so we need an answer from AWS.
- The message in `FeedbackNotifyDlq` holds the stream position of a failed record, not the record or the reason. The queue keeps it for 14 days ([Dead-letter queues](data-flow-inventory.md#19-dead-letter-queues), [Alarms](../RUNBOOK.md#a-thumbs-down-email-is-lost)). This is read from the code, and no lost email has been seen. We confirm it by forcing one pipe failure in dev and reading the message.

### Figures that the repository does not record

- <a id="bedrock-concurrent-ingestion-job-quota"></a>The Bedrock quota "Concurrent ingestion jobs per knowledge base": AWS documents the quota as 1 and not adjustable in `eu-west-1`; no file in the repository records it, so this is unverified. We confirm it in the Service Quotas console or with `aws service-quotas list-service-quotas --service-code bedrock --region eu-west-1` in the account.
- The Owner states that another project, `project-agent`, deploys into the same AWS account and Region ([Sharing the AWS account](aws-resources.md#sharing-the-aws-account)). Nothing in the repository confirms it. We confirm it by listing the stacks in the account.
- The [decision on the state file of each project or space](../adr/0026-ingestion-keeps-the-state-of-each-project-or-space-in-1-file.md) describes a check of 7 cases on the dev Knowledge Base, each with 1 ingestion job. No file in the repository records the cases. Running them again records them.
- The [decision on AWS names](../adr/0028-aws-names-and-endpoint-discovery-use-ask-hiba.md) says application inference profiles permit 64 characters. The repository does not cite an AWS page for the figure. We confirm it from the AWS documentation or with a `CreateInferenceProfile` call with a longer name.
- The [decision on serving the documentation](../adr/0029-documentation-is-served-from-s3-through-the-query-api.md) says the API Gateway response-size limit applies to each file of the docs site. The deployed verification of the [cutover rehearsal](../deploy/rename-cutover.md#recovery-and-dev-rehearsal) confirms it.
- The IndexSource polling figure of 9 events per poll ([Sync reference](sync-reference.md)) comes from an observation on dev that the repository does not record. We confirm it by reading one IndexSource execution history.
- The filter on `ImportSourceSchedule` in [Stop the sync](../operations.md#stop-the-sync) assumes that the generated schedule names contain that text. We confirm it by listing the schedules on a deployed stack.
- Ingestion stores the page HTML unchanged and reads no image, and whether the Knowledge Base parser keeps the alt text of an image is not known ([Journey of an employee](journey-employee.md)). We confirm it by importing a page with an image and reading its metadata file.

### Failure modes

- The importer rate settings ([D3.5](failure-modes-document-path.md)) and a large document body in the Knowledge Base ([D4.1](failure-modes-document-path.md)). The first real run confirms the rate settings: read `ASK_HIBA_INGEST_SCOPE_DONE` and `REPORT Duration` in the importer log. [Failure test R11](../failure-tests.md#r11-gitlab-content-fixtures) confirms the body size.
- Feedback delivery while the DynamoDB stream view type changes to `NEW_IMAGE` ([AWS resources](aws-resources.md#amazon-dynamodb)). A changed [stream view type](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-dynamodb-table-streamspecification.html) creates a new stream, and a changed [Pipe source requires replacement](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-pipes-pipe.html#cfn-pipes-pipe-source). AWS does not document what happens to records written meanwhile. We confirm it with a dev update with thumbs-down reports before, during and after the change.
- The exact S3 Vectors error message while the full-text field builds ([Q7.15](failure-modes-question-path.md#q715-the-full-text-field-is-not-active-yet)).
- What the importer does after a GitLab project is renamed. The HTTP client refuses redirects (`redirect: 'error'`), so if GitLab answers the old path with a redirect, the importer call for that project fails instead of importing under the old keys. Nobody has observed whether GitLab redirects the old path here ([D3.3](failure-modes-document-path.md#d33-a-gitlab-project-is-renamed-or-moved)). We confirm it with a rename on a deployed system.
- The Confluence `content/labels` call lists the global `deprecated` label ([D3.7](failure-modes-document-path.md#d37-a-confluence-label-change-does-not-change-the-page-version)). We confirm it with a test page with the label.
- An `AccessDenied` or `NoSuchBucket` on a state write reaches ImportSource under its own name. The workflow then marks draining, waits and releases ([Writes](sync-lock-state-and-limits.md#writes), [Removal of a scope](sync-lock-state-and-limits.md#removal-of-a-scope)). Only the ASL simulator and a fake S3 have run it. We confirm it with a dev run with `s3:PutObject` on the state prefix removed from the importer role.
- The request timeouts of the AWS clients abort a request that never answers ([Sync lock, state file and limits](sync-lock-state-and-limits.md#writes)). Only a local server that never answers has shown it (`@smithy/node-http-handler` 4.14.2). The timeout covers the time to the response headers only, so a body that stalls afterwards is not bounded. We confirm it with a dev call with a network block mid-body.
- Bedrock ignores a retried `StartIngestionJob` with the same `ClientToken` while a job runs ([D6.5](failure-modes-document-path.md#d65-a-retried-job-start-relies-on-untested-clienttoken-behaviour)). We confirm it with a replay in dev.

### Answering and sync reference

- The short address `/pages/viewpage.action?pageId=<id>` opens the Confluence page that a citation names ([Stage 4: Index](sync-reference.md#stage-4-index)). The importer uses it when a long title makes the metadata file too big, and only tests with fake pages have run it. We confirm it by opening such a citation on the real Confluence site.
- No file in the repo records 2 dev results: that 8 of 10 seed documents failed on the first ingestion without the non-filterable keys, and that the Non-answer check refused 3 of 3 times with the refusal category passing 2 of 2. A new ingestion without the keys and a new `eval:live` run record them.

### Conversation retrieval

- The retrieval quality of the [follow-up rewrite](question-path-reference.md#why-we-rewrite-before-search), against searching with the original question or the whole conversation, and its language preservation, multi-part preservation and resolution of short follow-ups. Local tests use fixed model replies. We confirm it by comparing the 3 approaches on real conversations, with latency and cost.

### Plugin install and metadata filter

- In a real Backstage host, `main`, `types` and each `exports` entry of the plugin packages point at the `src/` files, as the host's other plugins do ([The frontend and backend plugins](chat-widget.md#the-frontend-and-backend-plugins)). We confirm it by installing the plugins in a real host.

### Choice of design

- 3 claims from [ADR-0016, options we did not choose](../adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md#options-we-did-not-choose):
  - whether a Bedrock Knowledge Base works on an OpenSearch Serverless collection group with 0 OCUs
  - whether an agentic loop costs 1.6 to 3.5 times the current cost per question (a calculation from the price model)
  - whether Amazon Quick, Atlassian Rovo, GitLab Duo and Glean document EU-only model processing for both GitLab and Confluence
  - We confirm them with a test Knowledge Base, a measured agent run and an answer from each vendor.

### Alarms

- The field that holds the reason for each failed document in the Knowledge Base log group is not known ([Alarms](../RUNBOOK.md#the-ingestion-job-cannot-index-some-documents)). The dev log group held no events, because all 6 ingestion jobs completed with 0 failed documents. We confirm it with a job with a failed document (for example a metadata file with more than 35 keys).
- The time that `IndexSourceSourceFreshnessAlarm<source>` takes to change from `ALARM` to `OK` after `LastCompleteSyncUpdated` is published has not been measured live ([Alarms](../RUNBOOK.md#a-source-has-no-recent-complete-sync), [Verify and go live](../deploy/hand-over.md#run-the-first-sync), [When a deploy step fails](../deploy/when-a-step-fails.md#after-the-deploy)). We confirm it by measuring the time between `FinaliseResult` committing and the alarm changing.
- The recovery checks in [Alarms](../RUNBOOK.md) come from the CDK alarm definitions and code and have not run in a live incident. We confirm it with a dev drill.

### Operations

- `errorKind` and `errorDetail` appear only in a record with an error, and none was read in dev ([Audit record queries](../operations.md#audit-record-queries)). We confirm it with a query on such a record.
- These procedures have not run on a deployed stack, and we confirm each by running it in dev:
  - [Re-index existing S3 content only](../operations.md#re-index-existing-s3-content-only), with its `iam:PassRole` permission list
  - steps 1 to 3 of [Recover a table](../operations-change-and-recover.md#recover-a-table), a restore of `FreshnessTable` with PITR on
  - [Replay an index request](../operations.md#replay-an-index-request) from `IndexSourceDlq`
  - the full sequence of [Replace the Knowledge Base in dev](../operations-change-and-recover.md#replace-the-knowledge-base-in-dev), since the step that sets the data sources to `RETAIN` was added
- The permission list of [Stop the sync](../operations.md#stop-the-sync) is not checked action by action. We confirm it by running it with a role that holds only that list.
- That the check prints `null` (`None` with text output) after a Spend stop reset comes from the AWS CLI output code, not from a run ([Spend stop](../operations.md#spend-stop)).

### Test failures in dev

- `AcquireSourceLock` takes over an expired lock of an ended ImportSource run with a single conditional write ([R6](../failure-tests.md#r6-an-expired-source-lock)). We confirm it by running R6 on dev and reading the execution history.
- The approval prompt row (deploy script with no terminal) has not run in a new account ([Test failures in dev](../failure-tests.md#deploy-and-cost-checks)).

### Configuration and deploy

- We have no real request numbers per project or space from the `ASK_HIBA_INGEST_SCOPE_DONE` lines ([Configuration reference](../deploy/configuration-reference.md#what-one-run-covers)).
- The rights listed for the Owner's AWS role are not checked action by action against the IAM reference, and the repository holds no policy for the role ([Create the Owner's AWS role](../deploy/hand-over.md#create-the-owners-aws-role)). We confirm them by checking against the IAM reference.
- Whether a vector index created in a new vector bucket defaults to `ENHANCED` is not confirmed. AWS documents the default only for older vector buckets (`CLASSIC`). The first deploy confirms it: read `indexMode` with `get-index --debug` ([META-2](../release-checks.md#meta-2-the-vector-index-has-the-expected-mode)).
- Which AWS CLI version first has `aws s3vectors update-index-mode` is not confirmed, and neither is whether the CI pin 2.44.5 has it. We confirm it by running `aws s3vectors update-index-mode help` in the CI image.

### GitLab CI pipeline

A real pipeline run confirms each claim below ([GitLab CI pipeline](../ci-pipeline.md)).

- The template hash in CI matches the hash computed locally ([How to check the template hash](../ci-pipeline.md#how-to-check-the-template-hash)).
- The pinned AWS CLI zip passes `sha256sum -c` on the runner, and the runner architecture is `x86_64` or `aarch64`. The hashes come from a download of the official URL, and nobody checked the AWS PGP signature.
- `cdk diff --app cdk.out` and the CDK deploy with `--app cdk.out` act on the synthesized folder with the reviewed context, and the 2 jobs wait for each other in `resource_group: production` ([Rules for the production jobs](../ci-pipeline.md#rules-for-the-production-jobs)). No local check reaches a diff or a deploy.
- The site artifact moves from the review job to the deploy job on a company GitLab runner.

### Documentation hosting

- Browser navigation, search, fonts, binary delivery through API Gateway, JSON query and feedback handling, and method throttling under concurrent traffic are unverified in AWS. The [cutover rehearsal](../deploy/rename-cutover.md#recovery-and-dev-rehearsal) confirms them.
- Whether the S3 Vectors prefix match runs while our code leaves `queryMode` unset is not checked. We confirm it with a test query on an `ENHANCED` index.

### Sources and tokens

- A `null` `default_branch` means an empty repository. GitLab does not document this ([The GitLab token](../sources-and-tokens.md#the-gitlab-token)). We confirm it with a call on an empty project.
- Basic authentication with a scoped Confluence Cloud service-account token on the gateway URL has not run against a live site ([The Confluence token](../sources-and-tokens.md#the-confluence-token)). We confirm it with its verification `curl` check.

### Semantic chunking

- The dev measurements of repeated text in adjacent chunks are recorded only in the ADR text ([semantic chunking decision](../adr/0021-both-knowledge-base-data-sources-use-semantic-chunking.md#consequences)).
