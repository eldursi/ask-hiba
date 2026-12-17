# Status and risks

On this page we record what HIBA has run in the dev account, what is outstanding and which risks we accept. When a live test passes or a risk closes, we change this page and add the evidence to the decision log, and we leave the pages that describe how HIBA works as they are.

A `[VERIFY]` marker, on this page and the others, marks a claim that no measurement or source supports yet. The marker names what is unknown and what would settle it.

## What runs where

Production is not deployed, and the GitLab CI pipeline that deploys it has not run. The production settings file holds placeholder values, such as the account id, the answer model and the alert email, and it configures no GitLab project and no Confluence space.

The dev account holds no HIBA stack, and only the CDK bootstrap stack exists in `eu-west-1`. There are also 3 log groups of the ingestion stack's custom-resource Lambdas, with no retention set and about 10 KB in total, and the owner checklist holds their removal. The results in the next section come from dev tests of both stacks.

Some account facts were read live in dev and are not known for the company account:

- The dev account has a Lambda concurrency limit of 400, of which 378 are unreserved. The company account's limit is unknown `[VERIFY]`: the Service Quotas page of that account settles it.
- Bedrock model invocation logging has no configuration in dev.
- The deploy role, the CDK CloudFormation execution role, has `AdministratorAccess` in dev.

A dev deploy has this shape:

- It imports from the source mock, not from a real GitLab or Confluence, and both sync schedules are `DISABLED`. A person starts each sync by hand.
- It creates exactly 3 DynamoDB tables: the system state, conversation and feedback tables.
- Answers take one path, the Bedrock `Converse` call. Retrieval is hybrid, with no reranker.
- The API is a REGIONAL API with TLS 1.2 or 1.3 and access mode `BASIC`, and the feedback email pipe is deployed.
- The dev daily cap is the code default, and a plain redeploy keeps it. The production settings file sets its own value.
- It holds the 11 GitLab sample pages and, when a person loads them by hand, the 10 Confluence sample pages.

| What | Exact name |
|---|---|
| Production settings file | `deployment/production.json` |
| Source mock settings | context `sourceMock=true`, `gitlabProjects=meridian/handbook`, `confluenceSpaces=ENG` |
| Daily cap default | `DEFAULT_DAILY_CAP` in `contracts/query-settings.ts` |
| Sample pages | `sample-corpus/` (GitLab) and `sample-confluence/` (Confluence) |

## Results of the dev tests

Each result below comes from a test run in the dev account, and the decision log keeps its record.

### Answering

In dev tests, with the API in mode `none`, a question, a guardrail block and an unknown session answered as designed, and a follow-up answered in context with a citation. The daily counter, a stored follow-up, a new session after expiry, the daily cap, the Spend stop and a stale source record also worked as designed.

The follow-up test had 3 cases:

1. A made-up session id answered 200 with a new session and the restart flag set.
2. "What is its escalation path?", asked after a question on the incident process, answered in context with 1 citation. The conversation table held 2 turns, and the audit record said the session was not restarted.
3. An expired session started a new session with the restart flag set.

| What | Exact name |
|---|---|
| The session header | `x-rag-session-id` |
| The restart flag | `sessionRestarted` |
| The conversation table | `ConversationTable` |
| The Bedrock job reads | `ListIngestionJobs` |
| The state of an ended Map Run | `ABORTED` |

Hybrid search ran live in dev, and [Why this design](why-this-design.md#evidence-on-answer-accuracy) gives the result of its comparison. The Non-answer check refused the out-of-corpus question 3 of 3 times in dev, and the refusal category of `eval:live` passed 2 of 2 across runs. The runs behind 3 of 3 and 2 of 2 are not recorded in the repo `[VERIFY]`: a new `eval:live` run records them. A live evaluation run on the sample corpus is recorded in the decision log.

In a dev test with `dailyCap` set to 10, the cap returned HTTP 429. In a throttle test, 40 parallel requests passed the stage burst, and 17 of them got HTTP 500. Other dev tests showed the Lambda throttle at 20 and at 10 parallel requests. Over 81 test invocations, the query Lambda took 1.38 s at p50, 4.37 s at p95 and 5.3 s at p99. The time window and the latency figures are not recorded in the decision log `[VERIFY]`: the query Lambda metrics of a new dev deploy settle them.

A dev test with the Bruno collection, the 8 requests for calling the API by hand, ran 6 of them. The 2 requests that did not run, the wrong-shared-secret request and the thumbs-down request, are listed under [Outstanding live tests](#outstanding-live-tests).

### Alerts and feedback

The alarm email works in dev: we confirmed the dev subscription and received the email from a test alarm, which the ops topic policy lets CloudWatch alarms publish. In a dev test, 6 thumbs-down reports gave 6 emails with 0 failures, the dead-letter queue stayed empty, and each email arrived in about 1 minute.

### Sync

The sync runs in dev on the source mock. Its 7 ingestion Lambdas (2 importers, 2 cleanup functions, acceptance, finalisation and the index consumer) are the TypeScript ingestion on Node.js 24, with one state file per project or space. Every scenario of the dev check passed, except a live DynamoDB throttle in acceptance, which could not be forced. The queue-driven workflow also passed all 12 dev mock acceptance checks.

In the dev mock test, the GitLab sync failed while the Confluence sync succeeded, so the failure of one source did not stop the other. A Map Run ended in the aborted state about 8 s after its parent execution stopped. The metadata file shape works live in dev, and the S3 connector reads the typed metadata file form for the seed corpus. A change to the connector configuration needs a new check of that form. We also tested withdrawn content live in dev.

The Knowledge Base also behaved as the design expects. A busy Knowledge Base returned HTTP 409 to a second ingestion job. The job list showed 1 job per IndexSource run, and in one run the first call got 409 and the retry with the same client token started the job.

One run read a real public gitlab.com project with no token, and no sync has read a real Confluence.

### Release checks

These [release checks](../release-checks.md) ran against the dev API:

- IAM-3: the dev query log had no `AccessDenied` event in a 30-day window across 62 audited requests.
- API-4: the TLS 1.1 refusal was tested with OpenSSL 3.6.4, OpenSSL 4.0.3 and LibreSSL 3.3.6, and TLS 1.2 connects.
- META-1: `GetIngestionJob` on both dev data sources returns `numberOfDocumentsFailed`.

### Deploy checks

These deploy failures happened in dev, and the [failure modes](failure-modes.md) page describes each one under its id:

- Bedrock refused Claude Sonnet 4.5 as a Legacy model, and P2 caught a Legacy model on attempt 2.
- P3: the retrieval stack rolled back.
- P1: a dev deploy without `--yes` stopped at the approval prompt.
- P6: a placeholder token gave HTTP 401.

### Cost

The `project` cost-allocation tag is active in the dev account. Cost Explorer shows spend under the tag `project` = `rag-system`, split by service, and the split includes a Bedrock model line (Claude Haiku 4.5). The tagged spend was 1.17 USD over a 30-day window and 0.13 USD over the next 2 days [VERIFY: not recorded in the decision log], while dev held the sample pages and answered few questions. The Spend stop also worked in a dev test.

| What | Exact name |
|---|---|
| The public GitLab project read | `pages/plain-html` |
| Records of these tests | [Decision log](../decision-log.md), Entries; the vague follow-up is [D-205](../decision-log.md#d-205); the sample-corpus evaluation run is [D-19](../decision-log.md#d-19); the sync acceptance is [D-265](../decision-log.md#d-265) |
| Dev account facts | `GetAccountSettings` (Lambda), `GetModelInvocationLoggingConfiguration` (Bedrock), `ListAttachedRolePolicies` on `cdk-hnb659fds-cfn-exec-role-<account>-eu-west-1` |
| The workflow and its states | [ADR-0022](../adr/0022-each-source-import-ends-with-a-queued-index-request.md), [ADR-0026](../adr/0026-ingestion-keeps-the-state-of-each-project-or-space-in-1-file.md) |

## Outstanding live tests

No live test has shown the following yet.

- Nothing has run in the company account. No Deployer has deployed there, and the CI pipeline has not run in GitLab. GitHub, which holds the repository, does not run it.
- The GitLab importer has not run against the company GitLab, and the Confluence importer has not run against real Confluence pages. The import must run against the selected real GitLab projects and Confluence spaces.
- The 2 Backstage plugins are not installed in a real Backstage host, and a signed-in and a signed-out request through a real host are outstanding.
- Access mode `secret-header` has not run in a deployed account, and neither has the per-user binding of a follow-up in that mode.
- A completed real sync followed by no sync for longer than the stale age has not run, so the freshness warning to the reader has not shown on a real index.
- Personal data masking in answers has not run live.
- No budget value has been checked against a real bill, and a real budget notification has not reached the Budget watcher. Tagged spend has not reached the budgets yet. No Spend stop drill has run in production.
- In the Bruno collection, the wrong-shared-secret request (mode `secret-header`) and the thumbs-down request have not run live.
- No failed Map run and no timed-out task of the sync has been observed live. The importer duration alarm is read from the code and not yet seen live. The expected result of probe R6 has not run on the current sync design.
- The fixed sync machine names and the trust policies that accept Step Functions for one named machine only are not deployed to dev yet. A dev deploy must show that both machines start and that the ImportSource Map children run under that trust policy `[VERIFY]`.
- The urgent removal procedure needs a live drill in the destination account for each source.
- The metadata limit is not measured against a real corpus, and throughput is not measured. The [architecture reference](architecture.md) gives the inferred 3 to 4 questions a second.
- For answer quality on the real corpus, the Evaluation set has only starter cases over the sample corpus, and no company-corpus evaluation run is recorded. The Deployer builds the real-corpus Evaluation set after the first sync, and the Owner then sets the pass marks. The Owner's spot check of about 30 real questions has not run. We did not measure the chosen engine against another engine.
- Retrieval after updates and deletions against a real source needs a live test. The sync workflow was deployed to dev and tested live there, and it is not deployed to production. A lost start answer cannot be forced live, so only the simulator covers it.
- A follow-up can be refused when the question is vague. In a dev test, "Who should I contact first in that process?" was refused by the Non-answer check (`NO_ANSWER`), although the runbook names the escalation path, while "What is its escalation path?" answered in context. Before production, the check asks a question, then a follow-up with the first answer's session id in the `x-rag-session-id` header. The test passes when the second answer is in context and has at least 1 citation.
- A first GitLab sync at company size is slow, and we have not measured how long it takes. ImportSource runs a separate child execution for each project, and each one calls the importer until its project is done. A first import that hits the ImportSource timeout resumes from the saved state files after the lock expiry plus the drain. Confluence runs in its own execution, so it keeps syncing.
- Concurrent follow-ups can lose a turn after a second write conflict. The store retries the first conflict once.
- Confluence spaces, permissions and delete behaviour, and a first GitLab import at company size through ImportSource and IndexSource, have run only on the source mock. The company holds about 960 GitLab projects and 127 Confluence spaces, and the number of documents is unknown.
- The live Knowledge Base lifecycle must run again in the destination account.
- A review of what the service accounts can read is outstanding.
- These [requirements](requirements.md) are built and tested, but have not run against the company GitLab or Confluence, in the company account or in a real Backstage host: CHAT-5, CHAT-9, SYNC-1, SYNC-12, COST-4, COST-5, EVAL-9, EVAL-13, OPS-15, OPS-19, SEC-2, SEC-3 and CODE-8.

| What | Exact name |
|---|---|
| The import settings | context `sourceImport.gitlab` (`requestsPerMinute`, `concurrency`) |
| The failure modes behind these limits | D3.10 and Q7.18 in [failure modes](failure-modes.md) |
| The importer duration alarm | [D-266](../decision-log.md#d-266) |

## Outstanding requirements

The system does not meet the requirements below, in whole or in part, and each note says what is missing. They use the same ids as the [requirements](requirements.md).

| Id | Requirement | What is missing |
|---|---|---|
| CHAT-10 | Each citation must show how fresh its source is. | The citation shows "updated <date>" when the source carried a date, and no date otherwise. The chat also shows the index age. |
| SYNC-15 | A freshness target must set the longest time between an edit and its retrieval. | No number is set. |
| COST-6 | The cost estimates must be checked against the first real bill before the budget is approved. | |
| COST-7 | The cost per ingested document or per GB indexed must be known. | |
| COST-8 | The Owner must be able to stop all spend within minutes. | The Spend stop blocks questions. Sync keeps running until someone stops it by hand. |
| EVAL-1 | We must keep an evaluation set of real company questions in 4 categories, each with its expected source. | The repo holds 28 starter cases over sample pages. The Deployer drafts the real set and the Owner approves each case. |
| EVAL-5 | The pass marks must be calibrated on the company evaluation set. | Factual 0.8, exact identifier 0.9, multi-hop 0.6 and refusal 1.0, all placeholders. |
| EVAL-8 | We must score answer quality: faithfulness, relevance, context precision and context recall. | Opt-in judges score faithfulness, correctness and relevance, uncalibrated. Nothing scores context precision or recall. |
| EVAL-12 | A live run must meet an overall pass rate. | No overall floor exists. |
| EVAL-14 | We must measure how precisely and how completely the system refuses out-of-corpus questions. | |
| SPEED-3 | Questions must meet a stated end-to-end time budget. | Every response measures its time, but no budget exists. |
| SPEED-4 | A new retrieval step must not multiply time and cost unnoticed. | No target. |
| SPEED-8 | The system must handle a stated corpus size and throughput. | No target. The company holds about 960 GitLab projects and 127 Confluence spaces. |
| OPS-6 | A person must receive the alerts. | The production file holds a placeholder address. |
| OPS-18 | Answers must come from a model the Owner approved, set as configuration and inside the EU. | The production model is not chosen. |
| SEC-6 | Each permission must be the smallest that works and must name its resource. | The deploy role has administrator access. Reranking is granted on all resources, because it has no resource type. |
| SEC-9 | Personal data in the pages, the questions and the feedback must be kept to a minimum, masked where we built masking, and deleted by expiry. | The full question text goes to the audit log unchanged. |
| SEC-12 | The stored pages and the index must use customer-managed encryption keys. | |
| SEC-13 | Calls to Bedrock must go over a private network path. | |
| CODE-11 | The documents must build with no broken links, state the numbers the code uses and use plain words. | No automatic check covers plain words. |

## Risks and what we do about them

The Deployer and the Owner manage these risks before access opens in the company account, and the [release checks](../release-checks.md#before-access-opens) list the points that must be checked first. Each row says what we do about the risk, or what closes it, and where it is decided. A risk with no level has not been rated.

| Level | Risk | What we do about it, or what closes it | Where it is decided |
|---|---|---|---|
| High | A successful CDK deploy shows that the infrastructure exists. It does not show source correctness, the shared-secret check, freshness or answer quality. | Run the checks before access opens. | [Release checks](../release-checks.md#before-access-opens) |
| High | The API runs in the default mode `none`, with no authentication and no IP allowlist, and the Backstage plugin checks the sign-in, not access to each page. | Index only employee-readable content. | [ADR-0020](../adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) |
| High | The cost tag and the budget can be inactive at first. The `project` cost tag is active in dev, and whether it is active in the company account is not known. Model token rates are estimates until the first real bill. | Activate the tag and verify it, and keep the daily cap and the Spend stop. Cost Explorer evidence of tagged model spend in the company account closes the estimate. | [Cost](cost.md) |
| Medium | Source onboarding can bring stale, withdrawn or mis-scoped content. | Start with few sources, and exercise a pause, a deletion and a re-index. | |
| Medium | The Backstage plugin has not run in the company Backstage. | Install the exact tarball, test that a signed-out request is denied, test the backend, and record the egress. | |
| Deferred | There are no attachments and no per-document access control. | Do not index content that needs them. | |
| | The audit log keeps the raw question and the source IP. Deletion is by automatic expiry, and only the Owner's AWS role reads the audit logs, feedback table and Corpus bucket. A project or space stays indexed while it is configured for import. | The [personal data and retention](data-flow-inventory.md) page lists the remaining constraints. | [D-236](../decision-log.md#d-236), [D-269](../decision-log.md#d-269) |
| | For production, the destination account needs model access, configured sources, a protected GitLab CI run, a run through a real Backstage host and the operational drills. The live Knowledge Base lifecycle must run again there. | A verified deploy in a new account. | |
| | Only starter cases exist in the Evaluation set, and there is no real-corpus set. | The Deployer builds the [company evaluation set](../deploy/company-evaluation-set.md). | [D-226](../decision-log.md#d-226) |
| | The reranker runs only when `rerankerModelArn` is set, and the production settings file sets none. [Stage 6: Reranking](architecture.md#stage-6-reranking) gives its sizes. | | [D-289](../decision-log.md#d-289); `rerankerModelArn`, `rerankCandidates` and `passagesToModel` in `contracts/query-settings.ts` |
| | Each data source's `inclusionPrefixes` must stay scoped to its source prefix (`gitlab/`, `confluence/`), so that the connector never crawls `ingestion-state/`. | | |
| | The Owner cannot stop all spend in 1 step. The Spend stop blocks questions only, and stopping sync is a manual procedure. This is not decided. | | |
| | The deploy role has administrator access, so IAM is not least privilege everywhere. This is not decided. | | |
| | There is no latency budget, no corpus size or throughput target, no freshness target, and no rule for a cited source that has no date. This is not decided. | A stated number for each, and a rule for a source with no date. | |
| | Customer-managed encryption keys and a private network path to Bedrock are not built. | | |
| | The production model is not chosen. | The Owner chooses the model. | |
| | Alarms reach nobody until a real email address is set and its subscription confirmed. | A real alert address in the production file and a confirmed subscription. | |
| | The managed service owns chunking, embedding and indexing, which brings lock-in and tuning we cannot see inside. | The Corpus bucket and the generation interface reduce the lock-in, and the guardrails and the steps in the audit record give control around the managed service. | |

## AWS limits the design depends on

The design relies on these AWS facts, and a change to any of them means we review the design.

A Bedrock Knowledge Base on S3 Vectors caps custom metadata per vector below the raw S3 Vectors limits, as the [architecture reference](architecture.md#stage-4-index) shows. It has no `startsWith` or `stringContains` filter. Amazon Rerank and Cohere Rerank do not list eu-west-1. Titan Text Embeddings V2 is supported for Knowledge Base embeddings in eu-west-1, and the `eu.` inference profiles route only across EU Regions. Contextual grounding in `ApplyGuardrail` needs the source, the query and the content to check. Model calls are metered by token, so the budget still needs a real bill to confirm the estimate.

- [Amazon Bedrock data source connectors](https://docs.aws.amazon.com/bedrock/latest/userguide/data-source-connectors.html)
- [Amazon S3 Vectors](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors.html), [S3 Vectors with a Bedrock Knowledge Base](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-bedrock-kb.html) and [S3 Vectors limitations](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-limitations.html)
- [CloudFormation Bedrock KnowledgeBase StorageConfiguration](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-knowledgebase-storageconfiguration.html)
- [Reranking Regions](https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-supported.html), [Knowledge Base supported models and Regions](https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-base-supported.html) and [inference profiles](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-support.html)
- [Amazon Bedrock pricing](https://aws.amazon.com/bedrock/pricing/)
