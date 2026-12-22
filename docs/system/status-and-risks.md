# Status, risks and owner actions

In order to show where HIBA stands, we record what runs where, open Owner decisions, dev test results, outstanding live tests and requirements, accepted risks, and unverified claims.

- Production is not deployed yet (`deployment/production.json` holds placeholders and the GitLab CI pipeline has not run).
- Both stacks run in the dev account on the source mock. 3 log groups of earlier, deleted dev stacks also remain there (tracked in row 4.4).
- Go-live requires completing [Release checks](../release-checks.md#before-access-opens) and closing the open Owner decisions below, except row 5.5, which closes 1 month after go-live.

## What runs where

Production is not deployed, and the GitLab CI pipeline has not run. `deployment/production.json` holds placeholder values and configures no GitLab project or Confluence space.

The dev account holds both HIBA stacks in `eu-west-1`, with the source mock as the source, both sync schedules disabled and the API in mode `none`. 3 log groups of earlier, deleted dev stacks also remain (row 4.4 tracks their removal). The results in [Results of the dev tests](#results-of-the-dev-tests) come from the current stacks and from earlier dev deploys.

Some account facts were read live in dev and are unknown for the company account:

- The dev account has a Lambda concurrency limit of 400 (378 were unreserved; read on 2026-12-22).
- Bedrock model invocation logging had no configuration when read in dev on 2026-12-22 (`GetModelInvocationLoggingConfiguration` returned an empty result); the production account is not read.
- The CDK CloudFormation execution role has `AdministratorAccess` in dev.

The dev deploys tested for the results below had this shape:

- They imported from the source mock (an HTTP API with fixed data standing in for GitLab and Confluence), with both sync schedules `DISABLED` and syncs started by hand.
- They created 3 DynamoDB tables (`SystemStateTable`, `ConversationTable`, `FeedbackTable`), ran hybrid retrieval with no reranker, and deployed the `FeedbackNotify` pipe and `REGIONAL` TLS 1.2/1.3 API (`BASIC` access mode).
- They used the code default daily cap and held the 11 GitLab sample pages (plus 10 Confluence sample pages when loaded by hand).

| What | Exact name |
|---|---|
| Production settings file | `deployment/production.json` |
| Source mock settings | context `sourceMock=true`, `gitlabProjects=meridian/handbook`, `confluenceSpaces=ENG` |
| Daily cap default | `DEFAULT_DAILY_CAP` in `contracts/query-settings.ts` |
| Sample pages | `sample-corpus/` (GitLab) and `sample-confluence/` (Confluence) |
| Dev account facts | `GetAccountSettings` (Lambda), `GetModelInvocationLoggingConfiguration` (Bedrock), `ListAttachedRolePolicies` on `cdk-hnb659fds-cfn-exec-role-<account>-eu-west-1` |

## Owner decisions and actions

In order to close a row below, the Owner fills its "Decided on" and "Decision" columns and then deletes the row. We do not renumber the other rows, because other pages cite row numbers.

While preparing the deploy, you settle some of the same items in [Decisions and values to settle](../deploy/prepare.md#decisions-and-values-to-settle): rows 2.1, 2.2, 2.4, 4.1, 4.2 and 5.1. We record the Owner's decision on each of them here.

### Access and security

The Owner decides who can call HIBA and who holds its secrets.

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 2.1 | API protection for the company account: keep `none` or require `secret-header` | Mode `none` has no authentication; mode `secret-header` requires Backstage's shared secret ([ADR-0020](../adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md)) | 2026-12-22 | Keep `none` in the company account |
| 2.2 | Token custody: who rotates the GitLab and Confluence tokens, and where the expiry dates are tracked | A gitlab.com token expires, and the sync then fails until someone rotates the token. You will find the limit under [The GitLab token](../sources-and-tokens.md#the-gitlab-token) | | |
| 2.3 | Keep Bedrock model invocation logging off | Prompts carry document text, so logging them stores document text and questions | | |
| 2.4 | Who receives the Backstage shared secret | Needed only when the API requires the shared secret. The plugin README explains how the secret reaches Backstage | | |
| 2.5 | Service accounts for GitLab and Confluence, and a company AWS account for the system, in place of the Owner's personal tokens and dev account | Tokens that belong to a person's account stop working when that account closes. The platform team can create the service accounts | | |
| 2.6 | The Owner's AWS role, which reads the audit logs, the feedback table and the corpus bucket, and can unmask masked log data | Only this role reads that data, as [personal data and retention](data-flow-inventory.md) describes. It is created during [3. Verify and go live](../deploy/hand-over.md#create-the-owners-aws-role), and the Owner names the people who can assume it | | |

| What | Exact name |
|---|---|
| API protection modes | `none` and `secret-header` |
| Backstage setting for the shared secret | `rag.sharedSecret` |
| IAM action that unmasks log data | `logs:Unmask` |

### Privacy and data

The Owner decides where model calls are allowed to run in the company account and which personal data types the model invocation logs mask.

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 3.1 | In the company account, model calls route within the EU geography (6 Regions through the `eu.` profile), not only in eu-west-1 | We accepted this for the dev account. The company account needs the same acceptance in writing | 2026-12-22 | Accepted. Model calls can route within the EU geography through the `eu.` profile |
| 3.2 | Which country-specific personal data types the invocation log group masks on read ([Invocation log masking](data-flow-inventory.md#10-invocation-log-masking)) | The policy masks the generic types (names, email addresses, addresses, IP addresses, card numbers and keys) and the UK ones (phone and national insurance numbers), which match the UK national insurance number in the guardrail's output list | | |

### Cost decisions

The Owner sets the spending limits and decides on the AWS resources that cost money.

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 4.1 | The daily question cap and the monthly budget for the company account | The monthly budget must be at least the minimum that the [cost](cost.md#daily-question-cap-spend-stop-and-monthly-budget) page gives. Below it, normal use sets the Spend stop, the item in DynamoDB that makes the system block questions. The production values go in the deployment file, as [Fill the deployment file](../deploy/prepare.md#fill-the-deployment-file) describes | | |
| 4.2 | Who activates the `project` cost-allocation tag in the company account | Without the active tag the budgets see no spend. To see which account activates it and how long it takes, read [Activate the cost tag](../deploy/hand-over.md#activate-the-cost-tag) | | |
| 4.3 | Does the dev account stay deployed after production goes live? | The dev stacks have an unmeasured monthly cost, and the monthly budget stops answering at its limit | 2026-12-22 | Yes, the dev account stays deployed. Each branch deploys its own dev copy, with the branch name in the stack name |
| 4.4 | Delete the log groups that deleted dev stacks leave in the dev account | The 3 log groups of the custom-resource Lambdas of `RagIngestionStack` (the Lambda functions that CloudFormation runs during a deploy) remain after the stack was deleted. They have no retention period, so their logs are never deleted, and they hold about 13 KB in total. The Owner runs the delete commands, and first leaves out the log group of the current dev stack, because its name starts with the same prefix | | |

| What | Exact name |
|---|---|
| Settings behind row 4.1 | `dailyCap` and `monthlyBudgetUsd` |
| Prefix of the log groups in row 4.4 | `/aws/lambda/RagIngestionStack-Custom` |

### Operations

The Owner decides who receives alerts and who acts on them.

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 5.1 | Alert address for the company account (a team address or channel, not a person) and a named Owner for the alarms | Dev alerts go to the Owner's personal email. The [runbook](../RUNBOOK.md) says what to do, not who does it | | |
| 5.2 | Who reads the feedback (thumbs-down reports) and the refusals alarm | Without a reader, nobody sees when answers get worse. Each new thumbs-down sends 1 email to the alert address | | |
| 5.3 | Baseline retrieval quality on a small real corpus before opening HIBA to all teams | The vector index has no real documents until a real sync completes | | |
| 5.4 | Put a real GitLab token in the dev `GitlabToken` secret before dev syncs a real GitLab | When deployed with the source mock, `GitlabToken` holds a placeholder, so syncing a real GitLab with it fails with HTTP 401 and triggers alerts. To update it, follow [Put a token into its secret](../sources-and-tokens.md#put-a-token-into-its-secret) | | |
| 5.5 | Review the Non-answer check 1 month after go-live | The Owner counts its calls and refusals before the 30-day audit log expires and decides whether to reopen the decision to keep it ([the review of the Non-answer check](#the-review-of-the-non-answer-check)) | | |
| 5.6 | Which role starts a sync, sets the Spend stop, deletes objects, stops the feedback emails and disables a schedule, and who holds the night alarm | The repository names no role or person for these actions, as [Alarms](../RUNBOOK.md#alarm-names-periods-and-alert-emails) and [3. Verify and go live](../deploy/hand-over.md) note | | |
| 5.7 | Whether the person with AWS admin rights deletes production by hand, or the pipeline gets a deletion job | [Delete the production stacks](../operations.md#delete-the-production-stacks) gives both paths | 2026-12-22 | No deletion job in the pipeline. The person with AWS admin rights deletes production by hand. Redeploys run in the pipeline |
| 5.8 | Before the next dev deploy, check whether `SyncNoRedrive` is attached to any dev IAM role and detach it first if so | Its managed policy description changed when Owner and Deployer were unified into one Owner role, so CloudFormation replaces `SyncNoRedrive` on the next dev deploy (`aws iam list-policies --scope Local --query "Policies[?contains(PolicyName,'SyncNoRedrive')].[PolicyName,Arn,AttachmentCount]"`) | | |

| What | Exact name |
|---|---|
| Dev token secret in row 5.4 | `GitlabToken` |
| Setting that turns the schedules on | context `syncSchedulesEnabled` |

### Sync at company scale

In order to set the sync pacing, gather these facts first.

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 6.1 | Corpus numbers: Markdown files per project, pages per space, the largest space, the GitLab plan, and whether GitLab is gitlab.com or self-managed | They set the batch size and the pacing | | |

### Checks on a deployed system

Tests cover these facts, but each one needs a deployed system to check it. For each one, record the date, the command and its output.

| # | Check | How to check | Checked on | Result |
|---|---|---|---|---|
| 7.1 | When the API requires the shared secret, a signed session id (the id of one conversation) that belongs to another user does not continue that conversation. It starts a new conversation | Send user A's `sessionId` with user B's `x-rag-user`. Expect status 200 and an audit record with `sessionOwnerMismatch: true` | | Not run: dev was tested without the shared secret. Unit tests cover it |
| 7.2 | A sync reads the list of allowed projects and spaces that is packaged with the importer | Start one sync with a real token. Expect the importer Lambda log to show the projects in `allowed-projects.json`, and the spaces in `allowed-spaces.json` when Confluence is on | | The package and the environment were checked. No sync with a real token has run |

| What | Exact name |
|---|---|
| List of allowed GitLab projects | `allowed-projects.json` |
| List of allowed Confluence spaces | `allowed-spaces.json` |

### The review of the Non-answer check

In order to decide whether to keep the [Non-answer check](../current-decisions.md#answering), run the audit-log count no later than 1 month after go-live (before the 30-day audit log expires) using [Review the Non-answer check](../operations.md#review-the-non-answer-check). Count how often the check runs and how often it refuses over the time range, then judge those 2 numbers and decide whether to reopen the decision to keep the check.

## Results of the dev tests

In order to know what works before production, we ran the tests below in the dev account, including the vague follow-up, the sample-corpus evaluation run and the sync acceptance.

### Answering

In dev tests, with the API in mode `none`, a question, a guardrail block and an unknown session id answered as designed, and a follow-up answered in context with a citation. A stored follow-up and a new conversation after the old one expired also worked as designed. So did the limits: the count of questions asked that day, the Daily question cap, the Spend stop, which blocks questions once it is set, and the warning for a source record older than the stale age, the age after which the chat warns that the index is stale.

The follow-up test had 3 cases:

1. A made-up session id answered 200 with a new conversation and the restart flag set.
2. "What is its escalation path?", asked after a question on the incident process, answered in context with 1 citation. The conversation table held 2 questions and answers, and the audit record said the conversation was not restarted.
3. An expired session id started a new conversation with the restart flag set.

| What | Exact name |
|---|---|
| The session header | `x-rag-session-id` |
| The restart flag | `sessionRestarted` |
| The conversation table | `ConversationTable` |

Hybrid search ran live in dev, and [Why this design](why-this-design.md#evidence-on-answer-accuracy) gives the result of its comparison. The Non-answer check, which refuses a question that the retrieved pages do not answer, refused the out-of-corpus question 3 of 3 times in dev, and the refusal category of the live evaluation run (`eval:live`) passed 2 of 2 across runs. The runs behind 3 of 3 and 2 of 2 are not recorded in the repo.

In a dev test with `dailyCap` set to 10, the cap returned HTTP 429.

Throttling has 2 limits: the API Gateway stage burst limit, which caps how many requests the API accepts in a short burst, and the Lambda throttle, which caps how many query Lambda invocations run at once. In a throttle test, 40 parallel requests passed the stage burst, and 17 of them got HTTP 500, while other dev tests showed the Lambda throttle at 20 and at 10 parallel requests.

From 2026-12-21 00:00 to 2026-12-22 00:00 UTC, the query Lambda ran 11 invocations in 1 short session after a deploy. `Duration` was 2.42 s at p50, 3.07 s at p95 and 3.17 s at maximum (read on 2026-12-22). 11 samples are too few to settle the assumption of about 6 s per answer.

A dev test with the Bruno collection, the 8 requests for calling the API by hand, ran 6 of them. The 2 requests that did not run, the wrong-shared-secret request and the thumbs-down request (the first matters only in mode `secret-header`), are listed under [Outstanding live tests](#outstanding-live-tests).

### Alerts and feedback

The alarm email worked in dev: the ops topic has a policy that lets CloudWatch alarms publish to it, we confirmed the dev subscription and we received the email from a test alarm. In a dev test of the feedback email pipe, 6 thumbs-down reports gave 6 emails with 0 failures, the dead-letter queue stayed empty, and each email arrived in about 1 minute.

### Sync

The sync ran in dev on the source mock, the HTTP API with fixed data that stands in for GitLab and Confluence. Its ingestion is TypeScript on Node.js 24 and runs as 7 Lambda functions described in the table below. Every scenario of the dev check passed, except a live DynamoDB throttle in acceptance, which could not be forced. The queue-driven workflow also passed all 12 acceptance checks of the dev mock.

In the dev mock test, the GitLab sync failed while the Confluence sync succeeded, so the failure of one source did not stop the other. A Map Run, the Step Functions run that executes the per-project iterations of a Map state, ended in the aborted state about 8 s after its parent execution stopped.

The metadata file worked live in dev. The S3 connector of the Bedrock Knowledge Base read the typed metadata file form for the seed corpus. A change to the connector configuration needs a new check of that form.

We also tested withdrawn content live in dev. Withdrawn content is a document removed from its source. We removed 1 page from each source on the mock, and the next sync removed it from the Corpus bucket and the index, so answers no longer used it. The sync did not rewrite the unchanged pages. When the pages came back on the mock, the following sync imported and indexed them again.

Both sync machines ran in dev under their fixed names, with trust policies that accept Step Functions for one named machine only. All 6 import runs and all 6 index runs on the current stacks succeeded, including the Map Run in each import run.

The Knowledge Base also behaved as the design expects. A busy Knowledge Base returned HTTP 409 to a second ingestion job, the Bedrock job that indexes the documents of a source. The job list showed 1 job per IndexSource run, where IndexSource is the step function that starts the Bedrock ingestion job for a source, and in one run the first call got 409 and the retry with the same client token started the job.

One run read a real public gitlab.com project with no token, and no sync has read a real Confluence.

| Lambda | What it does |
|---|---|
| The importers | 1 for GitLab and 1 for Confluence. Each reads one project or space from its source and writes its documents to the Corpus bucket, and each keeps 1 state file per project or space in S3. |
| The cleanup functions | 1 for each source. Each removes the content of projects or spaces that left the configured list. |
| The acceptance Lambda | Guards the source lock, so that only 1 sync of a source runs at a time. |
| The finalisation Lambda | Decides the result of an index run when its Knowledge Base ingestion job ends. |
| The index consumer | Reads the queue of index requests and starts 1 IndexSource run for each one. |

| What | Exact name |
|---|---|
| The Bedrock job reads | `ListIngestionJobs` |
| The state of an ended Map Run | `ABORTED` |
| The public GitLab project read | `pages/plain-html` |
| The workflow and its states | [ADR-0022](../adr/0022-each-source-import-ends-with-a-queued-index-request.md), [ADR-0026](../adr/0026-ingestion-keeps-the-state-of-each-project-or-space-in-1-file.md) |

### Release checks

These [release checks](../release-checks.md) ran against the dev API:

- The dev query log had no `AccessDenied` event in a 30-day window across 62 audited requests.
- The API refused TLS 1.1 when tested with OpenSSL 3.6.4, OpenSSL 4.0.3 and LibreSSL 3.3.6, and TLS 1.2 connects.
- `GetIngestionJob` on both dev data sources returns `numberOfDocumentsFailed`.

| Check | Id |
|---|---|
| No `AccessDenied` event in the dev query log | IAM-3 |
| The TLS 1.1 refusal | API-4 |
| `numberOfDocumentsFailed` on both data sources | META-1 |

### Deploy failures seen in dev

These deploy failures happened in dev, and the [failure modes](failure-modes.md) page describes each one under its id:

- Bedrock refused Claude Sonnet 4.5 as a Legacy model, and the Legacy model check (P2) caught a Legacy model on attempt 2.
- The retrieval stack rolled back.
- A dev deploy without `--yes` stopped at the approval prompt.
- A placeholder token gave HTTP 401.

| Failure | Id |
|---|---|
| A Legacy model on attempt 2 | P2 |
| The retrieval stack rolled back | P3 |
| A dev deploy without `--yes` | P1 |
| A placeholder token | P6 |

### Cost

The `project` cost-allocation tag is active in the dev account. Cost Explorer showed spend under the tag `project` = `rag-system`, split by service, and the split included a Bedrock model line (Claude Haiku 4.5). The tagged spend was 2.63 USD for 2026-11-22 to 2026-12-21 and 1.41 USD for 2026-12-01 to 2026-12-22, read on 2026-12-22 while dev held the sample pages and answered few questions. Cost Explorer can lag by 1 to 2 days, so the last days can be low.

## Outstanding live tests

In order to know what remains before production, we list the tests that have not run yet.

- Nothing has run in the company account. No production deploy has run there, and the CI pipeline has not run in GitLab. GitHub, which holds the repository, does not run it.
- The GitLab importer has not run against the company GitLab, and the Confluence importer has not run against real Confluence pages. The import must run against the selected real GitLab projects and Confluence spaces.
- The 2 Backstage plugins are not installed in a real Backstage host, and a signed-in and a signed-out request through a real host are outstanding.
- Access mode `secret-header` has not run in a deployed account, and neither has the per-user binding of a follow-up in that mode. The Owner kept mode `none` for the company account (row 2.1), so this matters only if the API ever switches to `secret-header`.
- A completed real sync followed by no sync for longer than the age after which the chat warns that the index is stale has not run, so the freshness warning to the reader has not shown on a real index.
- Personal data masking in answers has not run live.
- No budget value has been checked against a real bill, and a real budget notification has not reached the Budget watcher, the Lambda that sets the Spend stop. Tagged spend has not reached the budgets yet. No Spend stop drill has run in production. Rows 4.1 and 4.2 hold the Owner's budget and tag actions.
- In the Bruno collection, the thumbs-down request has not run live. The wrong-shared-secret request has not run either; it matters only if the API ever switches to `secret-header`.
- No failed Map run and no timed-out task of the sync has been observed live. The importer duration alarm is read from the code and not yet seen live. The probe for an expired source lock (R6) has not run on the current sync design.
- The urgent removal procedure needs a live drill in the destination account for each source.
- The metadata limit is not measured against a real corpus, and throughput is not measured. The [Question path reference](question-path-reference.md#limits-on-the-question-path) gives the inferred 3 to 4 questions a second.
- For answer quality on the real corpus, the Evaluation set has only starter cases over the sample corpus, and no company-corpus evaluation run is recorded. The Owner builds the real-corpus Evaluation set after the first sync and sets the pass marks.
- The Owner's spot check of about 30 real questions has not run. Row 5.3 holds a related action: the baseline of retrieval quality on a small real corpus.
- We did not compare the Bedrock Knowledge Base with another retrieval product, such as a Managed Knowledge Base.
- Retrieval after updates and deletions against a real source needs a live test.
- A lost response to the call that starts a Bedrock ingestion job cannot be forced in dev, so only the tests, which run the sync step functions in a local simulator, cover it.
- A follow-up can be refused when the question is vague. In a dev test, "Who should I contact first in that process?" was refused by the Non-answer check (`NO_ANSWER`), although the runbook names the escalation path, while "What is its escalation path?" answered in context. Before production, a person asks a question, then asks a follow-up with the first answer's session id in the `x-rag-session-id` header. The test passes when the second answer is in context and has at least 1 citation.
- We have not measured how long a first GitLab sync at company size takes.
- Confluence spaces, permissions and delete behaviour, and a first GitLab import at company size through ImportSource and IndexSource, have run only on the source mock. The number of documents the company holds is not given yet, and row 6.1 collects the corpus numbers.
- The live Knowledge Base lifecycle must run again in the destination account.
- A review of what the service accounts can read is outstanding.

In order to show which [requirements](requirements.md) have not run against company systems, the table below gives each one and what has not run.

| Id | Requirement | What has not run |
|---|---|---|
| CHAT-5 | The chat must run as a Backstage plugin. | Not installed in a real Backstage host. |
| CHAT-9 | The Backstage backend must check sign-in before a question reaches the API, and must limit the load. | Not run in a real Backstage host. |
| SYNC-1 | The system must import Markdown only from the GitLab projects on an explicit list. | Not run against the company GitLab. |
| SYNC-12 | The system must sync every configured source twice a day. | The schedules are disabled in dev and have not run in the company account. |
| COST-4 | The system must set the Spend stop automatically when the monthly budget is spent. | No real budget notification has reached the Budget watcher, and no Spend stop drill has run in production. |
| COST-5 | Cost alerts must reach the Owner before the monthly stop. | No real budget notification has run, and tagged spend has not reached the budgets yet. |
| EVAL-9 | CI must run the evaluation scorer on every change. | The CI pipeline has not run in GitLab. |
| EVAL-13 | An out-of-corpus question must be refused on every repeated run. | Not run in the company account. |
| OPS-15 | Production must deploy only through CI, after a reviewed diff and a manual approval. Laptops deploy dev only. | The CI pipeline has not run in GitLab, and nothing is deployed to production. |
| OPS-19 | A person or agent new to the repo must be able to deploy to the company account from the deployment guide. | No deploy from the deployment guide has run in the company account. |
| SEC-2 | In the protected mode, the API must accept only callers that send the shared secret, and a conversation must belong to the user who started it. | Mode `secret-header` has not run in a deployed account. |
| SEC-3 | The system must index only GitLab projects and Confluence spaces that every employee can read and that are configured for import. | The review of what the service accounts can read is outstanding. |
| CODE-8 | CI must run the checkpoint on every change. | The CI pipeline has not run in GitLab. |

| What | Exact name |
|---|---|
| The import settings | context `sourceImport.gitlab` (`requestsPerMinute`, `concurrency`) |
| The failure modes behind these limits | D3.10 and Q7.18 in [failure modes](failure-modes.md) |

## Outstanding requirements

In order to show what we have not built or set yet, we list each requirement the system does not meet, in whole or in part, with the ids used on the [requirements](requirements.md) page. A blank cell means the page records nothing for it.

| Id | Requirement | What is missing |
|---|---|---|
| CHAT-10 | Each citation must show how fresh its source is. | The citation shows "updated <date>" when the source carried a date, and no date otherwise. No rule covers a cited source that has no date. The chat also shows the index age. |
| SYNC-15 | A freshness target must set the longest time between an edit and its retrieval. | No number is set. |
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

In order to manage risk before access opens in the company account, the Owner works through the risks below, and the [release checks](../release-checks.md#before-access-opens) list the points that must be checked first. The table gives what we do about each risk, or what closes it, and where it is decided. A risk with no level has not been rated, and a blank cell means the page records nothing for it.

| Level | Risk | What we do about it, or what closes it | Where it is decided |
|---|---|---|---|
| High | A successful CDK deploy shows that the infrastructure exists. It does not show source correctness, the shared-secret check, freshness or answer quality. | Run the checks before access opens. | [Release checks](../release-checks.md#before-access-opens) |
| High | The API runs in the default mode `none`, with no authentication and no IP allowlist, and the Backstage plugin checks the sign-in, not access to each page. | Index only employee-readable content. | [ADR-0020](../adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md), row 2.1 |
| High | The cost tag and the budget can be inactive at first. The `project` cost tag is active in dev, and whether it is active in the company account is not known. Model token rates are estimates until the first real bill. | Activate the tag and verify it, and keep the daily cap and the Spend stop. Cost Explorer evidence of tagged model spend in the company account closes the estimate. Rows 4.1 and 4.2 hold the Owner's actions. | [Cost](cost.md) |
| Medium | Source onboarding can bring stale, withdrawn or mis-scoped content. | Start with few sources, and exercise a pause, a deletion and a re-index. | |
| Medium | The Backstage plugin has not run in the company Backstage. | Install the exact tarball, test that a signed-out request is denied, test the backend, and record the egress. | |
| Deferred | There are no attachments and no per-document access control. | Do not index content that needs them. | |
| | The audit log keeps the raw question and the source IP. Deletion is by automatic expiry, and only the Owner's AWS role reads the audit logs, feedback table and Corpus bucket. A project or space stays indexed while it is configured for import. | The [personal data and retention](data-flow-inventory.md) page lists the remaining constraints. | Row 2.6 |
| | For production, the destination account needs model access, configured sources, a protected GitLab CI run, a run through a real Backstage host and the operational drills. The live Knowledge Base lifecycle must run again there. | A verified deploy in a new account. | |
| | The Evaluation set has no real-corpus cases; [Outstanding live tests](#outstanding-live-tests) gives the detail. | The Owner builds the [company evaluation set](../deploy/company-evaluation-set.md). | |
| | The reranker runs only when `rerankerModelArn` is set, and the production settings file sets none. [Stage 6: Reranking](question-path-reference.md#stage-6-reranking) gives its sizes. | | `rerankerModelArn`, `rerankCandidates` and `passagesToModel` in `contracts/query-settings.ts` |
| | Each data source's `inclusionPrefixes` must stay scoped to its source prefix (`gitlab/`, `confluence/`), so that the connector never crawls `ingestion-state/`. | | |
| | Unmet requirements covering manual sync stop (`COST-8`), deploy role least privilege (`SEC-6`), latency/throughput/freshness targets (`SPEED-3`, `SPEED-8`, `SYNC-15`, `CHAT-10`), CMEK and private Bedrock path (`SEC-12`, `SEC-13`), production model choice (`OPS-18`) and alert address (`OPS-6`). | Tracked in [Outstanding requirements](#outstanding-requirements) and [Owner decisions and actions](#owner-decisions-and-actions) (row 5.1). | |
| | A first import at company size can hit the ImportSource timeout, and the import then resumes from the state files once the source lock expires and the importer calls still running finish, while Confluence keeps syncing in its own execution. | To see how an import resumes after a stop, read [Importing and indexing](importing-and-indexing.md#how-an-importer-call-resumes-after-a-stop). | |
| | Concurrent follow-ups can lose a question and its answer after a second write conflict on the conversation table. The first conflict is retried once. | | |
| | Lock-in, and tuning we cannot see: the Bedrock Knowledge Base owns chunking, embedding and indexing. | The Corpus bucket and the `AnswerGeneration` interface, which hides the answer engine, reduce the lock-in, and the guardrails and the answer steps that the audit record lists give control around the managed service. | |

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

More sources:

- [Amazon Bedrock data source connectors](https://docs.aws.amazon.com/bedrock/latest/userguide/data-source-connectors.html)
- [Amazon S3 Vectors](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors.html)
- [CloudFormation Bedrock KnowledgeBase StorageConfiguration](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-knowledgebase-storageconfiguration.html)

## Claims we have not verified

Each item names the claim, the page it is on and what would settle it.

### Cost estimates

- Tagged model spend in the company account has not been checked ([What the limits do not cover](cost.md#what-the-limits-do-not-cover)). A look at Cost Explorer in the company account after its first month settles it.
- The Knowledge Base counts the 512-token passage size with the embedding tokenizer, not the Claude one ([Token and text sizes](cost.md#token-and-text-sizes)). The AWS docs name no tokenizer for `maxTokens`, so a token count of a stored chunk settles it.
- Personal-data masking stays within 5 text units, which holds only at 6.25 characters an output token or less ([Token and text sizes](cost.md#token-and-text-sizes)). A measure of the characters per output token settles it.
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
- The stage rate assumes about 6 s per answer ([Q2.1](failure-modes-question-path.md#q21-the-stage-throttle-rejects-the-excess)). The p95 of the query Lambda `Duration` after real use in production settles it.
- The exact S3 Vectors error message while the full-text field builds ([Q7.15](failure-modes-question-path.md#q715-the-full-text-field-is-not-active-yet)). A query on a deployed index while a field builds settles it.
- After a GitLab project is renamed, the importer keeps importing under the old keys, because the Node.js HTTP client follows the GitLab redirect ([D3.3](failure-modes-document-path.md#d33-a-gitlab-project-is-renamed-or-moved)). A rename on a deployed system settles it.
- The Confluence `content/labels` call lists the global `deprecated` label ([D3.7](failure-modes-document-path.md#d37-a-confluence-label-change-does-not-change-the-page-version)). Adding the label to a test page and reading its metadata file settles it.
- An `AccessDenied` or `NoSuchBucket` on a state write reaches ImportSource under its own name, and the workflow marks draining, waits and releases ([Writes](sync-reference.md#writes) and [Removal of a scope](sync-reference.md#removal-of-a-scope)). Tests run it in the ASL simulator and against a fake S3 only. A dev run with the importer role's `s3:PutObject` on the state prefix removed, followed by a read of the failure email and of `lock#<source>`, settles it.
- The request timeouts of the AWS clients abort a request that never answers ([Sync reference](sync-reference.md#writes)). A local server that never answers proves the abort in the installed SDK (`@smithy/node-http-handler` 4.14.2). A run in Lambda with a blocked endpoint has not been done. The request timeout covers the time to the response headers only, so a response body that stalls after the headers is not bounded by it. A dev call with a network block mid-body settles it.
- Bedrock ignores a retried `StartIngestionJob` with the same `ClientToken` while a job is already running ([D6.5](failure-modes-document-path.md#d65-a-retried-job-start-relies-on-untested-clienttoken-behaviour)). Replaying a start call with the same token in dev settles it.

### Answering and sync reference

- The short address `/pages/viewpage.action?pageId=<id>` opens the Confluence page that a citation names ([Stage 4: Index](sync-reference.md#stage-4-index)). The importer uses it when a long title and address make the metadata file too big, and only tests with fake pages have run it. Opening the citation of such a page on the real Confluence site settles it.
- Without the non-filterable keys, 8 of 10 seed documents failed on the first ingestion ([Stage 4: Index](sync-reference.md#stage-4-index)). No file in the repo records this dev result, so a new ingestion without the keys settles it.

- GitLab returns `default_branch` as `null` for an empty project ([The GitLab token](../sources-and-tokens.md#the-gitlab-token)). The GitLab Projects API docs do not state it, and issue reports of `null` exist. A call on an empty project settles it.
- A Confluence service-account token works with basic auth on the gateway URL `api.atlassian.com` for the import endpoints ([The Confluence token](../sources-and-tokens.md#the-confluence-token)). Atlassian documents basic auth with a service-account token on that URL. A live call and the scope list for the import endpoints are not verified. The path form of the `Link` header on the gateway URL is not verified either. A first live import settles them.

### Plugin install

- In a real Backstage host, `main`, `types` and each `exports` entry of the plugin packages point at the `src/` files, as the host's other plugins do ([The frontend and backend plugins](chat-widget.md#the-frontend-and-backend-plugins)). Nobody has checked this in a host. Installing the plugins in a real Backstage host settles it.

### Why this design

- Whether a Bedrock Knowledge Base works on an OpenSearch Serverless collection group with 0 OCUs ([Why we did not choose a managed option](why-this-design.md#why-we-did-not-choose-a-managed-option)). A test Knowledge Base settles it.
- An agentic loop puts a question at 1.6 to 3.5 times the current cost, a calculation from the price model ([Why not native AWS agents or a framework](why-this-design.md#why-not-native-aws-agents-or-a-framework)). A measured agent run settles it.
- None of Amazon Quick, Atlassian Rovo, GitLab Duo and Glean documents EU-only model processing for both GitLab and Confluence ([Why not native AWS agents or a framework](why-this-design.md#why-not-native-aws-agents-or-a-framework)). An answer from each vendor settles it.
- How the comparison of semantic and hybrid search scored a case ([Evidence on answer accuracy](why-this-design.md#evidence-on-answer-accuracy)). We did not keep the script, so a new comparison with a kept script settles it.

### Status and risks

- The Lambda concurrency limit of the company account ([What runs where](#what-runs-where)). Dev reads 400 (378 unreserved) on 2026-12-22. The Service Quotas page of the company account settles it.
- The runs behind the Non-answer check refusing 3 of 3 times and the refusal category passing 2 of 2 ([Answering](#answering)). A new `eval:live` run records them.
- The Map Run executions that ImportSource starts for each project run under the trust policy that accepts Step Functions for one named machine only ([Outstanding live tests](#outstanding-live-tests)). A dev deploy that starts both machines settles it.
- How long a first GitLab sync at company size takes ([Outstanding live tests](#outstanding-live-tests)). A first import at company size settles it.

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
- Live replay from `IndexSourceDlq` ([Replay an index request](../operations.md#replay-an-index-request)), and live DynamoDB PITR table cutover ([Recover a table](../operations.md#recover-a-table)) have not run on a deployed stack. Running each procedure in a dev test settles it. Live shared-secret rotation ([Rotate the shared secret](../operations.md#rotate-the-shared-secret)) has not run either; it matters only if the API ever switches to `secret-header`.

### Query the API directly

- The request `Feedback - thumbs down` has not run against a deployed API ([Run the collection in the Bruno app](../call-the-api-by-hand.md#run-the-collection-in-the-bruno-app)). Running the collection against dev settles it. The request `Query - wrong shared secret` has not run either; it matters only if the API ever switches to `secret-header`, where running the collection in that mode settles it.

### Release checks

- The normal AWS CLI output hides `indexMode`, seen with AWS CLI 2.36.43 only ([Release checks](../release-checks.md#meta-2-the-vector-index-has-the-expected-mode)). Running `aws s3vectors get-index` with a later CLI version settles it.

### Probe recipes

- `AcquireSourceLock` takes over an expired lock of an ended ImportSource run with a single conditional write ([Probe recipes](../probe-recipes.md#r6-an-expired-source-lock)). Running R6 on dev and reading the execution history settles it.
- The account concurrency check has not run in the production account ([Probe recipes](../probe-recipes.md#r14-account-concurrency)). Running R14 there settles it.
- The approval prompt row (deploy script with no terminal) has not run in a new account ([Probe recipes](../probe-recipes.md#deploy-and-cost-checks)). Running it in a new account settles it.

### Current decisions

- The Non-answer check costs about 0.1 US cent a question, an estimate ([Current decisions](../current-decisions.md#answering)). The bill or Cost Explorer after the first month settles it.

### Configuration reference

- We have no real request numbers per project or space from the `RAG_INGEST_SCOPE_DONE` lines ([Configuration reference](../deploy/configuration-reference.md#what-one-run-covers)). A real GitLab or Confluence sync settles it.

### 1. Prepare

- The Marketplace subscription after the first model call takes up to 15 minutes; not measured in the company account ([1. Prepare](../deploy/prepare.md#check-the-aws-account)). Timing it in the company account settles it.
- The agreement status of Titan Text Embeddings V2 in the company account has not been read ([1. Prepare](../deploy/prepare.md#check-the-aws-account)). In dev the command prints `AUTHORIZED AVAILABLE AVAILABLE` (2026-12-22). Checking the command output during Prepare settles it.

### 2. Deploy

- The first production deploy takes 15 to 30 minutes, an estimate ([2. Deploy](../deploy/deploy.md#run-the-deploy)). The first production deploy settles it.
- Only Claude Haiku 4.5 has been used, so whether another model answers well is unknown ([Change a running system](../deploy/change-a-running-system.md#change-the-chat-model)). An Evaluation run with another model settles it.

### 3. Verify and go live

- The rights listed for the Owner's AWS role are not checked action by action against the IAM reference, and no policy for the role is in the repository ([3. Verify and go live](../deploy/hand-over.md#create-the-owners-aws-role)). Checking each action and testing the role settles it.

### GitLab CI pipeline

- The template hash in CI matches the hash computed locally ([GitLab CI pipeline](../ci-pipeline.md#how-to-check-the-template-hash)). A real pipeline run settles it.
- The pinned AWS CLI zip passes `sha256sum -c` on the runner, and the runner architecture is `x86_64` or `aarch64` ([GitLab CI pipeline](../ci-pipeline.md)). The hashes come from a download of the official URL: nothing checked AWS's PGP signature. A real pipeline run settles the first part.
- `cdk diff --app cdk.out` and the CDK deploy with `--app cdk.out` act on the synthesized folder with the reviewed context, and the 2 jobs wait for each other in `resource_group: production` ([GitLab CI pipeline](../ci-pipeline.md#rules-for-the-production-jobs)). Only a real pipeline run settles it: a local check shows that `--app <folder>` skips the synth and that stack selection works, and no check there reaches a diff or a deploy.

### Ideas for answer quality

- Whether the S3 Vectors prefix match runs while our code leaves `queryMode` unset is not checked ([Ideas for answer quality](../quality-roadmap.md#r5-metadata-filter-hardening-effort-s)). A test query on an `ENHANCED` index settles it.

### Sources and tokens

- A `null` `default_branch` means an empty repository; GitLab does not document this, and the importer code marks it for checking ([The GitLab token](../sources-and-tokens.md#the-gitlab-token)). A call on an empty project settles it.
- Basic authentication with a scoped Confluence Cloud service-account token on the gateway URL (`https://api.atlassian.com/ex/confluence/<cloudId>`) has not run against a live Confluence site ([Sources and tokens](../sources-and-tokens.md#the-confluence-token)). Running the verification `curl` check against a live Confluence Cloud site settles it.

### Semantic chunking

- The purpose of the second S3 bucket of the rejected overlap Lambda option is not recorded ([ADR-0021](../adr/0021-both-knowledge-base-data-sources-use-semantic-chunking.md#decision)). Finding the source of that option, or dropping the detail settles it.
- A first full ingestion of the estimated corpus costs about 10 USD in embeddings, an estimate ([ADR-0021](../adr/0021-both-knowledge-base-data-sources-use-semantic-chunking.md#consequences)). The bill after the first full ingestion settles it.
- The dev measurements of repeated text in adjacent chunks are recorded only in the ADR table ([ADR-0021](../adr/0021-both-knowledge-base-data-sources-use-semantic-chunking.md#consequences)). Repeating the measurement and keeping the output settles it.
