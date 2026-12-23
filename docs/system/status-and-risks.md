# Status, risks and owner actions

In order to show where HIBA stands, we record what runs where, open Owner decisions, outstanding live tests and requirements, accepted risks, and unverified claims.

- Go-live requires completing [Release checks](../release-checks.md#before-access-opens) and closing the open Owner decisions below, except row 5.5, which closes 1 month after go-live.

## What runs where

Production is not deployed, and the GitLab CI pipeline has not run. `deployment/production.json` holds placeholder values and configures no GitLab project or Confluence space.

The dev account holds both HIBA stacks in `eu-west-1`, with the source mock as the source, both sync schedules disabled (SYNC-12 has not run in the production account) and the API in mode `none`. 3 log groups of earlier, deleted dev stacks also remain (row 4.4 tracks their removal).

## Owner decisions and actions

In order to close a row below, the Owner decides it and then deletes the row. We do not renumber the other rows, because other pages cite row numbers.

While preparing the deploy, you settle some of the same items in [Decisions and values to settle](../deploy/prepare.md#decisions-and-values-to-settle): rows 2.2, 2.4, 4.1, 4.2 and 5.1. We record the Owner's decision on each of them here.

### Access and security

The Owner decides who can call HIBA and who holds its secrets.

| # | Decision or action | Why it matters |
|---|---|---|
| 2.2 | Token custody: who rotates the GitLab and Confluence tokens, and where the expiry dates are tracked | A gitlab.com token expires, and the sync then fails until someone rotates the token. You will find the limit under [The GitLab token](../sources-and-tokens.md#the-gitlab-token) |
| 2.3 | Keep Bedrock model invocation logging off | Prompts carry document text, so logging them stores document text and questions |
| 2.4 | Who receives the Backstage shared secret | Needed only when the API requires the shared secret. The plugin README explains how the secret reaches Backstage |
| 2.5 | Service accounts for GitLab and Confluence, and a production AWS account for the system, in place of the Owner's personal tokens and dev account | Tokens that belong to a person's account stop working when that account closes. The platform team can create the service accounts |
| 2.6 | The Owner's AWS role, which reads the audit logs, the feedback table and the corpus bucket, and can unmask masked log data | Only this role reads that data, as [personal data and retention](data-flow-inventory.md) describes. It is created during [3. Verify and go live](../deploy/hand-over.md#create-the-owners-aws-role), and the Owner names the people who can assume it |

### Privacy and data

The Owner decides which personal data types the model invocation logs mask.

| # | Decision or action | Why it matters |
|---|---|---|
| 3.2 | Which country-specific personal data types the invocation log group masks on read ([Invocation log masking](data-flow-inventory.md#10-invocation-log-masking)) | The policy masks the generic types (names, email addresses, addresses, IP addresses, card numbers and keys) and the UK ones (phone and national insurance numbers), which match the UK national insurance number in the guardrail's output list |

### Cost decisions

The Owner sets the spending limits and decides on the AWS resources that cost money.

| # | Decision or action | Why it matters |
|---|---|---|
| 4.1 | The daily question cap and the monthly budget for the production account | The monthly budget must be at least the minimum that the [cost](cost.md#daily-question-cap-spend-stop-and-monthly-budget) page gives. Below it, normal use sets the Spend stop, the item in DynamoDB that makes the system block questions. The production values go in the deployment file, as [Fill the deployment file](../deploy/prepare.md#fill-the-deployment-file) describes |
| 4.2 | Who activates the `project` cost-allocation tag in the production account | Without the active tag the budgets see no spend. To see which account activates it and how long it takes, read [Activate the cost tag](../deploy/hand-over.md#activate-the-cost-tag) |
| 4.4 | Delete the log groups that deleted dev stacks leave in the dev account | The 3 log groups of the custom-resource Lambdas of `RagIngestionStack` (the Lambda functions that CloudFormation runs during a deploy) remain after the stack was deleted. They have no retention period, so their logs are never deleted, and they hold about 13 KB in total. The Owner runs the delete commands, and first excludes the log group of the current dev stack, because its name starts with the same prefix |
| 4.6 | After the next dev deploy, delete the old Knowledge Base `rag-s3v-kb` | The Knowledge Base was renamed to `ask-hiba-docs`. The deploy creates the new one and keeps the old one, because the stack retains the Knowledge Base when it drops it. Find it with `aws bedrock-agent list-knowledge-bases --query "knowledgeBaseSummaries[?starts_with(name,'rag-s3v-kb')].[name,knowledgeBaseId]"`, check that no stack still owns it, then delete it with `aws bedrock-agent delete-knowledge-base --knowledge-base-id <id>` |

### Operations

The Owner decides who receives alerts and who acts on them.

| # | Decision or action | Why it matters |
|---|---|---|
| 5.1 | Alert address for the production account (a team address or channel, not a person) and a named Owner for the alarms | Dev alerts go to the Owner's personal email. The [runbook](../RUNBOOK.md) says what to do, not who does it |
| 5.2 | Who reads the feedback (thumbs-down reports) and the refusals alarm | Without a reader, nobody sees when answers get worse. Each new thumbs-down sends 1 email to the alert address |
| 5.3 | Baseline retrieval quality on a small real corpus before opening HIBA to all teams | The vector index has no real documents until a real sync completes |
| 5.4 | Put a real GitLab token in the dev `GitlabToken` secret before dev syncs a real GitLab | When deployed with the source mock, `GitlabToken` holds a placeholder, so syncing a real GitLab with it fails with HTTP 401 and triggers alerts. To update it, follow [Put a token into its secret](../sources-and-tokens.md#put-a-token-into-its-secret) |
| 5.5 | Review the Non-answer check 1 month after go-live | The Owner counts its calls and refusals before the 30-day audit log expires and decides whether to reopen the decision to keep it ([the review of the Non-answer check](#the-review-of-the-non-answer-check)) |
| 5.6 | Which role starts a sync, sets the Spend stop, deletes objects, stops the feedback emails and disables a schedule, and who responds to alarms at night | The repository names no role or person for these actions, as [Alarms](../RUNBOOK.md#alarm-names-periods-and-alert-emails) and [3. Verify and go live](../deploy/hand-over.md) note |
| 5.8 | Before the next dev deploy, check whether `SyncNoRedrive` is attached to any dev IAM role and detach it first if so | Its managed policy description changed when Owner and Deployer were unified into one Owner role, so CloudFormation replaces `SyncNoRedrive` on the next dev deploy (`aws iam list-policies --scope Local --query "Policies[?contains(PolicyName,'SyncNoRedrive')].[PolicyName,Arn,AttachmentCount]"`) |

### Sync at company scale

In order to set the sync pacing, gather these facts first.

| # | Decision or action | Why it matters |
|---|---|---|
| 6.1 | Corpus numbers: Markdown files per project, pages per space, the largest space, the GitLab plan, and whether GitLab is gitlab.com or self-managed | They set the batch size and the pacing |

### Checks on a deployed system

Tests cover these facts, but each one needs a deployed system to check it. For each one, record the date, the command and its output.

| # | Check | How to check | Checked on | Result |
|---|---|---|---|---|
| 7.1 | When the API requires the shared secret, a signed session id (the id of one conversation) that belongs to another user does not continue that conversation. It starts a new conversation | Send user A's `sessionId` with user B's `x-rag-user`. Expect status 200 and an audit record with `sessionOwnerMismatch: true` | | Not run: dev was tested without the shared secret. Unit tests cover it |
| 7.2 | A sync reads the list of allowed projects and spaces that is packaged with the importer | Start one sync with a real token. Expect the importer Lambda log to show the projects in `allowed-projects.json`, and the spaces in `allowed-spaces.json` when Confluence is on | | The package and the environment were checked. No sync with a real token has run |

### The review of the Non-answer check

Run [Review the Non-answer check](../operations.md#review-the-non-answer-check) no later than 1 month after go-live, before the 30-day audit log expires.

## Outstanding live tests

In order to know what remains before production, we list the tests that have not run yet.

- Nothing has run in the production account. [To do in the production account](../deploy/todo.md) lists the tests and measurements that need it: the first deploy and pipeline run, the first real syncs, the plugins in the company Backstage, the company evaluation set, the spot check, the follow-up test, the removal drill, the Spend stop drill and the first bill. (OPS-15, OPS-19, EVAL-9, CODE-8, SYNC-1, CHAT-5, CHAT-9, COST-4, COST-5, EVAL-13, SEC-3)
- Access mode `secret-header` has not run in a deployed account, and neither has the per-user binding of a follow-up in that mode. The Owner kept mode `none` for the production account, so this matters only if the API ever switches to `secret-header`. (SEC-2)
- Personal data masking in answers has not run live.
- In the Bruno collection, the thumbs-down request has not run live. The wrong-shared-secret request has not run either; it matters only if the API ever switches to `secret-header`.
- No failed Map run and no timed-out task of the sync has been observed live. The importer duration alarm is read from the code and not yet seen live. The probe for an expired source lock (R6) has not run on the current sync design.
- The metadata limit is not measured against a real corpus, and throughput is not measured. The [Question path reference](question-path-reference.md#limits-on-the-question-path) gives the inferred 3 to 4 questions a second.
- We did not compare the Bedrock Knowledge Base with another retrieval product, such as a Managed Knowledge Base.
- A live DynamoDB throttle could not be forced in the sync acceptance test, so that scenario is untested.
- A lost response to the call that starts a Bedrock ingestion job cannot be forced in dev, so only the tests, which run the sync step functions in a local simulator, cover it.

## Outstanding requirements

In order to show what we have not built or set yet, we list each requirement the system does not meet, in whole or in part, with the ids used on the [requirements](requirements.md) page. A blank cell means the page records nothing for it.

| Id | Requirement | What is missing |
|---|---|---|
| CHAT-10 | Each citation must show how fresh its source is. | The citation shows "updated <date>" when the source carried a date, and no date otherwise. No rule covers a cited source that has no date. The chat also shows the index age. |
| SYNC-15 | A freshness target must set the longest time between an edit and the moment search can retrieve the edited content. | No number is set. |
| COST-6 | The cost estimates must be checked against the first real bill before the budget is approved. | No real bill exists yet. Row 4.1 sets the budget that the bill must confirm. |
| COST-7 | The cost per ingested document or per GB indexed must be known. | Not known yet. |
| COST-8 | The Owner must be able to stop all spend within minutes. | The Spend stop blocks questions. Sync keeps running until someone stops it by hand. |
| EVAL-1 | We must keep an evaluation set of real company questions in 4 categories, each with its expected source. | The repo holds 28 starter cases over sample pages. The Owner builds and approves the real company set. |
| EVAL-5 | The pass marks must be calibrated on the company evaluation set. | Factual 0.8, exact identifier 0.9, multi-hop 0.6 and refusal 1.0, all placeholders. |
| EVAL-8 | We must score answer quality: faithfulness, relevance, context precision and context recall. | Opt-in Eval judges score faithfulness, correctness and relevance, uncalibrated. Nothing scores context precision or recall. |
| EVAL-12 | A live run must meet an overall pass rate. | No overall floor exists. |
| EVAL-14 | We must measure how precisely and how completely the system refuses out-of-corpus questions. | No measurement is recorded. |
| SPEED-3 | Questions must meet a stated end-to-end time budget. | Every response measures its time, but no budget exists. |
| SPEED-4 | A new retrieval step must not multiply time and cost unnoticed. | No target. |
| SPEED-8 | The system must handle a stated corpus size and throughput. | No target. The company holds about 960 GitLab projects and 127 Confluence spaces. |
| OPS-6 | A person must receive the alerts. | The production file holds a placeholder address. Row 5.1 holds the Owner's action. |
| OPS-18 | Answers must come from a model the Owner approved, set as configuration and inside the EU. | The production model is not chosen. |
| SEC-6 | Each permission must be the smallest that works and must name its resource. | The deploy role has administrator access. Reranking is granted on all resources, because it has no resource type. |
| SEC-9 | Personal data in the pages, the questions and the feedback must be kept to a minimum, masked where we built masking, and deleted by expiry. | The full question text goes to the audit log unchanged. |
| SEC-12 | The stored pages and the index must use customer-managed encryption keys. | Not built. |
| SEC-13 | Calls to Bedrock must go over a private network path. | Not built. |
| CODE-11 | The documents must build with no broken links, state the numbers the code uses and use plain words. | No automatic check covers plain words. |

## Risks and what we do about them

In order to manage risk before access opens in the production account, the Owner works through the risks below, and the [release checks](../release-checks.md#before-access-opens) list the points that must be checked first. The table gives what we do about each risk, or what closes it, and where it is decided. A risk with no level has not been rated, and a blank cell means the page records nothing for it.

| Level | Risk | What we do about it, or what closes it | Where it is decided |
|---|---|---|---|
| High | A successful CDK deploy shows that the infrastructure exists. It does not show that the imported content is correct, that the shared-secret check works, that the index is fresh or that the answers are good. | Run the checks before access opens. | [Release checks](../release-checks.md#before-access-opens) |
| High | The API runs in the default mode `none`, with no authentication and no IP allowlist, and the Backstage plugin checks the sign-in, not access to each page. | Index only employee-readable content. | [ADR-0020](../adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) |
| High | The cost tag and the budget can be inactive at first. The `project` cost tag is active in dev, and whether it is active in the production account is not known. Model token rates are estimates until the first real bill. | Activate the tag and verify it, and keep the daily cap and the Spend stop. Cost Explorer evidence of tagged model spend in the production account closes the estimate. Rows 4.1 and 4.2 hold the Owner's actions. | [Cost](cost.md) |
| Medium | Source onboarding can bring stale, withdrawn or mis-scoped content. | Start with few sources, and exercise a pause, a deletion and a re-index. | |
| Medium | The Backstage plugin has not run in the company Backstage. | Install the exact tarball, test that a signed-out request is denied, test the backend, and record the egress. | |
| Deferred | There are no attachments and no per-document access control. | Do not index content that needs them. | |
| | The audit log keeps the raw question and the source IP. Deletion is by automatic expiry, and only the Owner's AWS role reads the audit logs, feedback table and Corpus bucket. A project or space stays indexed while it is configured for import. | The [personal data and retention](data-flow-inventory.md) page lists the remaining constraints. | Row 2.6 |
| | The code runs the reranker only when `rerankerModelArn` is set, and the deploys set a reranker model, so every question there is reranked. [Stage 6: Reranking](question-path-reference.md#stage-6-reranking) gives its sizes. | | `rerankerModelArn`, `rerankCandidates` and `passagesToModel` in `contracts/query-settings.ts` |
| | The Rerank fee carries no `project` tag, so the budget does not see it. [Cost](cost.md#what-a-question-costs) gives it as 0.002 to 0.004 USD a question, which is 7.50 to 15.00 USD a month at the cap. We do not know how AWS counts the queries for passages of up to 512 tokens (a document holds up to 500 tokens including the question) or for a question of 8,500 tokens. | A Rerank usage report from the account settles the query count. | `rerankerModelArn` |
| | Each data source's `inclusionPrefixes` must stay scoped to its source prefix (`gitlab/`, `confluence/`), so that the connector never crawls `ingestion-state/`. | | |
| | Lock-in, and tuning that we cannot inspect: the Bedrock Knowledge Base owns chunking, embedding and indexing. | The Corpus bucket and the `AnswerGeneration` interface, which hides the answer engine, reduce the lock-in, and the guardrails and the answer steps that the audit record lists give control around the managed service. | |

## Dependency risks

We rate each risk. High means a change can lose data or break production, medium means a version mismatch can break a build, and low means upkeep only.

### S3 Vectors has only raw CloudFormation resources (high)

Amazon S3 Vectors holds the production Index. CDK has no higher-level construct for it, so we use raw CloudFormation resources for `VectorBucket` and `VectorIndex`, and CDK performs no safety checks on them. Chunking and `nonFilterableMetadataKeys` cannot change in place (root `AGENTS.md`, "Cannot change in place").

### The answer's XSS safety is a dependency default (high)

The chat renders answers with `react-markdown`, which escapes raw HTML unless a plugin such as `rehype-raw` turns it back on, and the frontend source has no `rehype-raw`, no `dangerouslySetInnerHTML` and no `skipHtml` override. Adding `rehype-raw` would allow a malicious corpus page to run stored XSS in a colleague's browser from a one-line dependency change. No test covers this, so reviewers must reject `rehype-raw`, `dangerouslySetInnerHTML` and `skipHtml={false}` in the chat code.

### Material UI v4 in the Backstage plugin (medium)

The plugin uses the legacy v4 line of Material UI, because the targeted Backstage version forces it, so that part of the frontend uses an unmaintained UI toolkit. We replace it when the Backstage host moves to its new UI library.

### Security audit of dependencies (low)

In order to find known vulnerabilities, CI runs `pnpm audit --prod --audit-level=high` in both install roots. This is an accepted risk for 1 react-router advisory in the frontend, because every Backstage release still requires react-router 6.

### Every Node Lambda bundles its own AWS SDK (low)

All 10 Node Lambdas (query, Budget watcher, eval runner, and the 7 ingestion Lambdas: 2 importers, 2 cleanup functions, and the index consumer, acceptance and finalise functions) bundle their pinned AWS SDK clients. Artefacts are larger and an SDK security fix requires redeploying every function, which we accept so runtime versions stay pinned.

## AWS limits the design depends on

The design relies on these AWS facts, and a change to any of them means we review the design.

| AWS fact | What it constrains | Source |
|---|---|---|
| A Bedrock Knowledge Base on S3 Vectors caps custom metadata per vector below the raw S3 Vectors limits, as the [Sync reference](sync-reference.md#stage-4-index) shows. | The metadata of each document. | [S3 Vectors limitations](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-limitations.html) |
| The Knowledge Base has no `startsWith` or `stringContains` filter. | The metadata filters a retrieval can use. | [S3 Vectors with a Bedrock Knowledge Base](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-bedrock-kb.html), [Manual metadata filtering](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-config.html#kb-test-config-filters) |
| Amazon Rerank and Cohere Rerank do not list eu-west-1. | Reranking, which uses a foundation model in eu-central-1. | [Reranking Regions](https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-supported.html) |
| Titan Text Embeddings V2 is supported for Knowledge Base embeddings in eu-west-1. | The embedding model. | [Knowledge Base supported models and Regions](https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-base-supported.html) |
| The `eu.` inference profiles route only across EU Regions. | Generation and Non-answer check calls, which must stay in the EU. | [Inference profiles](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-support.html) |
| Contextual grounding in `ApplyGuardrail` needs the source, the question and the answer together. | The single Grounding check that every answer passes. | [Contextual grounding check](https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-contextual-grounding-check.html) |
| Model calls are metered by token. | The budget, which still needs a real bill to confirm the estimate. | [Amazon Bedrock pricing](https://aws.amazon.com/bedrock/pricing/) |

## Claims we have not verified

Each item names the claim, the page it is on and what would settle it.

### Cost estimates

- Tagged model spend in the production account has not been checked ([What the limits do not cover](cost.md#what-the-limits-do-not-cover)). A look at Cost Explorer in the production account after its first month settles it.
- The Knowledge Base counts the 512-token passage size with the embedding tokenizer, not the Claude one ([Token and text sizes](cost.md#token-and-text-sizes)). The AWS docs name no tokenizer for `maxTokens`, so a token count of a stored chunk settles it.
- Personal-data masking stays within 5 text units, which holds only at 6.25 characters per output token or less ([Token and text sizes](cost.md#token-and-text-sizes)). A measure of the characters per output token settles it.
- How the factor of 0.07 USD a question in the budget rule was chosen is not recorded ([Daily question cap, Spend stop and monthly budget](cost.md#daily-question-cap-spend-stop-and-monthly-budget)). A statement from the Owner settles it.
- The number of DynamoDB units a question uses besides the cost guard ([Cost per question](cost.md#cost-per-question)). The dev read of 2026-12-21 gives an upper bound of 5.6 read and 5.0 write units a question, which includes sync traffic. A run with the importers idle settles it.
- The S3 Vectors bytes that a query processes at company size ([Cost per question](cost.md#cost-per-question)). The dev index holds 4 vectors, so the company-size index must be measured once it exists.

### Query Lambda memory

- The query Lambda runs at 512 MB because we assume that at 128 MB a cold start takes long enough to cause integration timeouts ([AWS Lambda](aws-resources.md#aws-lambda)). Nobody has measured a cold start at 128 MB. In dev, 5 cold starts at 512 MB had an Init Duration of 410 to 528 ms and used at most 118 MB. A cold-start measurement at 128 MB settles it.

### Deploy-time SDK install

- The 2 custom resources that call recent API fields (`textSearchConfigurations` on the S3 Vectors index and the grounding `tierConfig` on the guardrail) install the latest AWS SDK from npm when they run (`installLatestAwsSdk: true`). If that install fails, the handler logs `Failed to install latest AWS SDK v3` and falls back to the SDK bundled in the runtime, which drops a field it does not know without an error. The Lambda Node.js 24 runtime they use bundles an AWS SDK version that AWS does not publish: the [Lambda Node.js page](https://docs.aws.amazon.com/lambda/latest/dg/lambda-nodejs.html) says it depends on the runtime release and the Region. A Lambda that returns the installed `client-s3` package version in `eu-west-1`, compared with the SDK release that added each field, settles it. If both fields exist in that version, the option can be set to `false`.

### Personal data and retention

- Continued invocation-log delivery after removing a stack with `RETAIN` is unverified ([Invocation log content](data-flow-inventory.md#9-invocation-log-content)). The configuration has no delete call, and the log group and key are retained, but the delivery role and its grants follow normal stack deletion. A dev lifecycle test that removes a retained stack, reads the account logging configuration and checks delivery of a subsequent model call settles it.
- Bedrock model invocation logging has no account-level configuration in the production account ([EU residency](data-flow-inventory.md#eu-residency)). Dev returned an empty configuration on 2026-12-22; a read of `GetModelInvocationLoggingConfiguration` in the production account settles it.
- How long AWS keeps the input of an on-demand AgentCore `Evaluate` call ([Inventory](data-flow-inventory.md#inventory) and [Eval judge data](data-flow-inventory.md#11-eval-judge-data)). The AWS docs do not say, so an answer from AWS settles it.
- The message in the feedback dead-letter queue holds only the stream position of a failed record, not the record, and the queue keeps it for 14 days ([Feedback notification](data-flow-inventory.md#3-feedback-notification) and [Dead-letter queues](data-flow-inventory.md#20-dead-letter-queues)). One forced pipe failure in dev and a read of the queue message settle it.

### Failure modes

- Feedback delivery during the change to a `NEW_IMAGE` stream is unverified ([AWS resources](aws-resources.md#amazon-dynamodb)). AWS documents that changing the [stream view type](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-dynamodb-table-streamspecification.html) creates a new stream and deletes the old one after 24 hours, and that a changed [Pipe source requires replacement](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-pipes-pipe.html#cfn-pipes-pipe-source). AWS does not document what happens to records written while the Pipe still reads the old stream. A dev update with thumbs-down reports before, during and after the change, followed by checks of the Pipe source and dead-letter queue, settles it.
- The thresholds of the alarms that the code marks as not verified ([O3](failure-modes.md#o3-alarm-thresholds-do-not-fit-the-traffic)). Traffic from real use settles them.
- The stage rate assumes about 6 s per answer ([Q2.1](failure-modes-question-path.md#q21-the-stage-throttle-rejects-the-excess)). The p95 of the query Lambda `Duration` after real use in production settles it. In dev, 11 invocations gave a p95 of 3.07 s, too few to settle it.
- The exact S3 Vectors error message while the full-text field builds ([Q7.15](failure-modes-question-path.md#q715-the-full-text-field-is-not-active-yet)). A query on a deployed index while a field builds settles it.
- After a GitLab project is renamed, the importer keeps importing under the old keys, because the Node.js HTTP client follows the GitLab redirect ([D3.3](failure-modes-document-path.md#d33-a-gitlab-project-is-renamed-or-moved)). A rename on a deployed system settles it.
- The Confluence `content/labels` call lists the global `deprecated` label ([D3.7](failure-modes-document-path.md#d37-a-confluence-label-change-does-not-change-the-page-version)). Adding the label to a test page and reading its metadata file settles it.
- An `AccessDenied` or `NoSuchBucket` on a state write reaches ImportSource under its own name, and the workflow marks draining, waits and releases ([Writes](sync-reference.md#writes) and [Removal of a scope](sync-reference.md#removal-of-a-scope)). Tests run it in the ASL simulator and against a fake S3 only. A dev run with the importer role's `s3:PutObject` on the state prefix removed, followed by a read of the failure email and of `lock#<source>`, settles it.
- The request timeouts of the AWS clients abort a request that never answers ([Sync reference](sync-reference.md#writes)). A local server that never answers proves the abort in the installed SDK (`@smithy/node-http-handler` 4.14.2). A run in Lambda with a blocked endpoint has not been done. The request timeout covers the time to the response headers only, so a response body that stalls after the headers is not bounded by it. A dev call with a network block mid-body settles it.
- Bedrock ignores a retried `StartIngestionJob` with the same `ClientToken` while a job is already running ([D6.5](failure-modes-document-path.md#d65-a-retried-job-start-relies-on-untested-clienttoken-behaviour)). Replaying a start call with the same token in dev settles it.

### Answering and sync reference

- The short address `/pages/viewpage.action?pageId=<id>` opens the Confluence page that a citation names ([Stage 4: Index](sync-reference.md#stage-4-index)). The importer uses it when a long title and address make the metadata file too big, and only tests with fake pages have run it. Opening the citation of such a page on the real Confluence site settles it.
- Without the non-filterable keys, 8 of 10 seed documents failed on the first ingestion ([Stage 4: Index](sync-reference.md#stage-4-index)). No file in the repo records this dev result, so a new ingestion without the keys settles it.

### Conversation retrieval

- The retrieval quality of the [follow-up rewrite](question-path-reference.md#why-we-rewrite-before-search) is unverified against searching with the original question or the whole conversation. The current follow-up tests use fixed model replies and check request construction and failure handling. Compare the 3 approaches on the same real conversations, including references to earlier subjects, topic changes, corrections, ambiguous references and exact identifiers. Record whether the expected passage appears among the retrieved results, together with latency and cost, before choosing a different search strategy or claiming that rewriting performs best.
- The rewrite prompt's language preservation, multi-part preservation and resolution of short follow-ups are unverified with a deployed model. The draft cases in `eval/README.md` include these cases and unchanged-text cases. Local tests check the prompt and tagged message sent to Bedrock and the routing of fixed replies; they do not establish model behaviour. A deployed comparison of the prompts on the same conversations and corpus settles the effect on retrieval.

### Plugin install

- In a real Backstage host, `main`, `types` and each `exports` entry of the plugin packages point at the `src/` files, as the host's other plugins do ([The frontend and backend plugins](chat-widget.md#the-frontend-and-backend-plugins)). Nobody has checked this in a host. Installing the plugins in a real Backstage host settles it.

### Choice of design

- Whether a Bedrock Knowledge Base works on an OpenSearch Serverless collection group with 0 OCUs ([ADR-0016, options we did not choose](../adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md#options-we-did-not-choose)). A test Knowledge Base settles it.
- An agentic loop puts a question at 1.6 to 3.5 times the current cost, a calculation from the price model ([ADR-0016, options we did not choose](../adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md#options-we-did-not-choose)). A measured agent run settles it.
- None of Amazon Quick, Atlassian Rovo, GitLab Duo and Glean documents EU-only model processing for both GitLab and Confluence ([ADR-0016, options we did not choose](../adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md#options-we-did-not-choose)). An answer from each vendor settles it.

### Status and risks

- The Lambda concurrency limit of the production account. Dev reads 400 (378 unreserved) on 2026-12-22. The Service Quotas page of the production account settles it.
- The runs behind the Non-answer check refusing 3 of 3 times and the refusal category passing 2 of 2 in dev are not recorded in the repo. A new `eval:live` run records them.
- The Map Run executions that ImportSource starts for each project run under the trust policy that accepts Step Functions for one named state machine only ([Outstanding live tests](#outstanding-live-tests)). A dev deploy that starts both machines settles it.

### Alarms

- The threshold of `ObservabilityBedrockThrottlesAlarm`, 5 throttles in a 5-minute period, is not calibrated ([Alarms](../RUNBOOK.md#bedrock-throttles-model-calls)). The first weeks of real traffic settle it.
- The message in `FeedbackNotifyDlq` holds the stream position and not the reason; this is read from the code, and no lost email has been seen ([Alarms](../RUNBOOK.md#a-thumbs-down-email-is-lost)). Reading a real dead-letter message settles it.
- The field that holds the reason for each failed document in the Knowledge Base log group is not known ([Alarms](../RUNBOOK.md#the-ingestion-job-cannot-index-some-documents)). The dev log group held no events on 2026-12-22, because all 6 ingestion jobs completed with 0 failed documents. A job with a failed document, for example a metadata file with more than 35 keys, followed by a read of the log group settles it.
- The exact wall-clock `ALARM` to `OK` clear latency of `IndexSourceSourceFreshnessAlarm<source>` after a completed sync publishes `LastCompleteSyncUpdated` has not been measured live ([Alarms](../RUNBOOK.md#a-source-has-no-recent-complete-sync), [3. Verify and go live](../deploy/hand-over.md#run-the-first-sync), [When a deploy step fails](../deploy/when-a-step-fails.md#after-the-deploy)). Measuring the time between `FinaliseResult` committing and CloudWatch changing the alarm to `OK` settles it.
- The live incident, dead-letter queue and timeout recovery checks on [Alarms](../RUNBOOK.md) are derived from the CDK alarm definitions and code and have not run during a live incident. Running each check during a dev drill or live incident settles it.

### Operations

- Two audit record queries return no column for some fields: `fields steps` and `fields citedUris` are replaced by indexed paths ([Audit record queries](../operations.md#audit-record-queries)). The fields `errorKind` and `errorDetail` appear only in a record with an error, and no such record was read in dev. A query on a record with an error settles it.
- The procedure to re-index S3 content only, including its permission list with `iam:PassRole`, has not run on a deployed stack ([Re-index existing S3 content only](../operations.md#re-index-existing-s3-content-only)). Running it in a dev test settles it.
- The permission list of [Stop the sync](../operations.md#stop-the-sync) is not checked action by action. Running the procedure with a role that holds only that list settles it.
- Steps 1 to 3 of the table restore and their permissions have not run on a deployed stack ([Recover a table](../operations.md#recover-a-table)). A dev restore of `SystemStateTable` with PITR on settles it.
- The full sequence to replace the Knowledge Base in dev has not run since the step that sets the data sources to `RETAIN` was added ([Replace the Knowledge Base in dev](../operations.md#replace-the-knowledge-base-in-dev)). Running it in dev settles it.
- After a Spend stop reset, the check prints `null` (`None` with text output). This comes from the AWS CLI output code, not from a run ([Spend stop](../operations.md#spend-stop)). Running the check after a reset in dev settles it.
- Live replay from `IndexSourceDlq` ([Replay an index request](../operations.md#replay-an-index-request)) has not run on a deployed stack. Running it in a dev test settles it. Live shared-secret rotation ([Rotate the shared secret](../operations.md#rotate-the-shared-secret)) has not run either; it matters only if the API ever switches to `secret-header`.

### Query the API directly

- The request `Feedback - thumbs down` has not run against a deployed API ([Run the collection in the Bruno app](../call-the-api-by-hand.md#run-the-collection-in-the-bruno-app)). Running the collection against dev settles it. The request `Query - wrong shared secret` has not run either; it matters only if the API ever switches to `secret-header`, where running the collection in that mode settles it.

### Probe recipes

- `AcquireSourceLock` takes over an expired lock of an ended ImportSource run with a single conditional write ([Probe recipes](../probe-recipes.md#r6-an-expired-source-lock)). Running R6 on dev and reading the execution history settles it.
- The account concurrency check has not run in the production account ([Probe recipes](../probe-recipes.md#r14-account-concurrency)). Running R14 there settles it.
- The approval prompt row (deploy script with no terminal) has not run in a new account ([Probe recipes](../probe-recipes.md#deploy-and-cost-checks)). Running it in a new account settles it.

### Non-answer check cost

- The Non-answer check costs about 0.1 US cent a question, an estimate. The bill or Cost Explorer after the first month settles it.

### Configuration reference

- We have no real request numbers per project or space from the `RAG_INGEST_SCOPE_DONE` lines ([Configuration reference](../deploy/configuration-reference.md#what-one-run-covers)). A real GitLab or Confluence sync settles it.

### 1. Prepare

- The Marketplace subscription after the first model call takes up to 15 minutes; not measured in the production account ([1. Prepare](../deploy/prepare.md#check-the-aws-account)). Timing it in the production account settles it.
- The Cohere Rerank 3.5 subscription in eu-central-1 in the production account has not been created or read ([1. Prepare](../deploy/prepare.md#check-the-aws-account)). AWS documents that Bedrock starts the AWS Marketplace subscription of a third-party model on its first invocation and that the invoking identity needs the `aws-marketplace` permissions. The Cohere Rerank 3.5 model card is not read, so whether the model has a Marketplace product is not confirmed. Reading `get-foundation-model-availability` for `cohere.rerank-v3-5:0` after the first invocation settles it.
- The agreement status of Titan Text Embeddings V2 in the production account has not been read ([1. Prepare](../deploy/prepare.md#check-the-aws-account)). In dev the command prints `AUTHORIZED AVAILABLE AVAILABLE` (2026-12-22). Checking the command output during Prepare settles it.

### 2. Deploy

- The first production deploy takes 15 to 30 minutes, an estimate ([2. Deploy](../deploy/deploy.md#run-the-deploy)). The first production deploy settles it.
- Only Claude Haiku 4.5 has been used, so whether another model answers well is unknown ([Change a running system](../deploy/change-a-running-system.md#change-the-chat-model)). An Evaluation run with another model settles it.

### 3. Verify and go live

- The rights listed for the Owner's AWS role are not checked action by action against the IAM reference, and no policy for the role is in the repository ([3. Verify and go live](../deploy/hand-over.md#create-the-owners-aws-role)). Checking each action and testing the role settles it.

### GitLab CI pipeline

- The template hash in CI matches the hash computed locally ([GitLab CI pipeline](../ci-pipeline.md#how-to-check-the-template-hash)). A real pipeline run settles it.
- The pinned AWS CLI zip passes `sha256sum -c` on the runner, and the runner architecture is `x86_64` or `aarch64` ([GitLab CI pipeline](../ci-pipeline.md)). The hashes come from a download of the official URL: nobody checked AWS's PGP signature. A real pipeline run settles the first part.
- `cdk diff --app cdk.out` and the CDK deploy with `--app cdk.out` act on the synthesized folder with the reviewed context, and the 2 jobs wait for each other in `resource_group: production` ([GitLab CI pipeline](../ci-pipeline.md#rules-for-the-production-jobs)). Only a real pipeline run settles it: a local check shows that `--app <folder>` skips the synth and that stack selection works, and no check there reaches a diff or a deploy.

### Metadata filter

- Whether the S3 Vectors prefix match runs while our code leaves `queryMode` unset is not checked. A test query on an `ENHANCED` index settles it.

### Sources and tokens

- A `null` `default_branch` means an empty repository; GitLab does not document this, and the importer code marks it for checking ([The GitLab token](../sources-and-tokens.md#the-gitlab-token)). A call on an empty project settles it.
- Basic authentication with a scoped Confluence Cloud service-account token on the gateway URL (`https://api.atlassian.com/ex/confluence/<cloudId>`) has not run against a live Confluence site ([Sources and tokens](../sources-and-tokens.md#the-confluence-token)). Running the verification `curl` check against a live Confluence Cloud site settles it.

### Semantic chunking

- A first full ingestion of the estimated corpus costs about 10 USD in embeddings, an estimate ([ADR-0021](../adr/0021-both-knowledge-base-data-sources-use-semantic-chunking.md#consequences)). The bill after the first full ingestion settles it.
- The dev measurements of repeated text in adjacent chunks are recorded only in the ADR table ([ADR-0021](../adr/0021-both-knowledge-base-data-sources-use-semantic-chunking.md#consequences)). Repeating the measurement and keeping the output settles it.
