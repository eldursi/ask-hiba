# Status and risks

This page is the only place that says what has been proven live, what has not, and which risks are still open. The other pages describe how HIBA works and link here for its status. When a live test passes or a risk closes, we change this page and add the evidence to the decision log, and we leave the descriptive pages as they are.

A `[VERIFY]` marker on this page and the others marks a claim that nobody has proven yet with a measurement or a source. A marker names what is unknown and what would settle it.

## What runs where

This section says which accounts hold HIBA.

Production is not deployed, and the GitLab CI pipeline that deploys it has not run. The production settings file still holds placeholder values, such as the account id, the answer model and the alert email, and it configures no GitLab project and no Confluence space.

The dev account holds no HIBA stack, and only the CDK bootstrap stack exists in `eu-west-1`. 3 log groups of the ingestion stack's custom-resource Lambdas exist, with no retention set and about 10 KB in total, and the owner checklist holds their removal. The results in the next section come from dev tests of both stacks.

Some account facts were read live in dev and are not known for the company account:

- The dev account has a Lambda concurrency limit of 400, of which 378 are unreserved. The company account's limit is unknown `[VERIFY]`: the Service Quotas page of that account settles it.
- Bedrock model invocation logging has no configuration in dev.
- The deploy role, the CDK CloudFormation execution role, has `AdministratorAccess` in dev.

A dev deploy has this shape:

- It imports from the source mock, not from a real GitLab or Confluence, and both sync schedules are `DISABLED`. A person starts each sync by hand.
- It creates exactly 3 DynamoDB tables: the system state, conversation and feedback tables.
- Answers take 1 path, the Bedrock `Converse` call. Retrieval is hybrid, with no reranker.
- The API is a REGIONAL API with TLS 1.2 or 1.3 and access mode `BASIC`, and the feedback email pipe is deployed.
- The dev daily cap is the code default, and a plain redeploy keeps it. The production settings file sets its own value.
- It holds the 11 GitLab sample pages and, when a person loads them by hand, the 10 Confluence sample pages.

| What | Exact name |
|---|---|
| Production settings file | `deployment/production.json` |
| Source mock settings | context `sourceMock=true`, `gitlabProjects=meridian/handbook`, `confluenceSpaces=ENG` |
| Daily cap default | `DEFAULT_DAILY_CAP` in `contracts/query-settings.ts` |
| Sample pages | `sample-corpus/` (GitLab) and `sample-confluence/` (Confluence) |

## What we proved in dev

This section lists the behaviour that dev tests showed working. Each result comes from a dev test run, and the decision log keeps its record.

### Answering

In dev tests, we proved that a question, a guardrail block and an unknown session answer as designed, and that a follow-up answers in context with a citation. We also proved the daily counter, a stored follow-up, a new session after expiry, the daily cap, the Spend stop and a stale source record. The API ran in mode `none`.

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

A dev test with Bruno ran 6 of its 8 requests. The 2 requests that did not run are the wrong-shared-secret request and the thumbs-down request (see "What is not proven yet").

### Alerts and feedback

The alarm email works in dev: the owner confirmed the dev subscription and received the email from a test alarm, which the ops topic policy lets CloudWatch alarms publish. Additionally, in a dev test, 6 thumbs-down reports gave 6 emails with 0 failures, the dead-letter queue stayed empty, and each email arrived in about 1 minute.

### Sync

The sync runs in dev on the source mock. Its 7 ingestion Lambdas (2 importers, 2 cleanup functions, acceptance, finalisation and the index consumer) are the TypeScript ingestion on Node.js 24, with 1 state file per project or space. Every scenario of the dev check passed, except a live DynamoDB throttle in acceptance, which could not be forced. The queue-driven workflow also passed all 12 dev mock acceptance checks.

In the dev mock test, the GitLab sync failed while the Confluence sync succeeded, so 1 source's failure did not stop the other. A Map Run ended in the aborted state about 8 s after its parent execution stopped. The metadata file shape is proven live in dev, and the S3 connector's typed metadata file form is live-proven for the seed corpus, which needs a new check if the connector configuration changes. Withdrawn content was tested live in dev.

The Knowledge Base also behaved as the design expects. A busy Knowledge Base returned HTTP 409 to a second ingestion job. the job list showed 1 job per IndexSource run, and in 1 run the first call got 409 and the retry with the same client token started the job.

1 run read a real public gitlab.com project with no token, and no sync has read a real Confluence.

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

The `project` cost-allocation tag is active in the dev account. Cost Explorer shows spend under the tag `project` = `rag-system`, split by service, and the split includes a Bedrock model line (Claude Haiku 4.5). The tagged spend was 1.17 USD over a 30-day window and 0.13 USD over the next 2 days [VERIFY: not recorded in the decision log], while dev held the sample pages and answered few questions. The Spend stop is proven live in dev.

| What | Exact name |
|---|---|
| The public GitLab project read | `pages/plain-html` |
| Records of these tests | [Decision log](../decision-log.md), Entries; the vague follow-up is [D-205](../decision-log.md#d-205); the sample-corpus evaluation run is [D-19](../decision-log.md#d-19); the sync acceptance is [D-265](../decision-log.md#d-265) |
| Dev account facts | `GetAccountSettings` (Lambda), `GetModelInvocationLoggingConfiguration` (Bedrock), `ListAttachedRolePolicies` on `cdk-hnb659fds-cfn-exec-role-<account>-eu-west-1` |
| The workflow and its states | [ADR-0022](../adr/0022-each-source-import-ends-with-a-queued-index-request.md), [ADR-0026](../adr/0026-ingestion-keeps-the-state-of-each-project-or-space-in-1-file.md) |

## What is not proven yet

This section lists what no live test has shown yet.

- Production: nothing has run in the company account. No Deployer has deployed there, and the CI pipeline has not run in GitLab. GitHub, which holds the repository, does not run it.
- Real sources: the GitLab importer has not run against the company GitLab, and the Confluence importer has not run against real Confluence pages. The import must run against the selected real GitLab projects and Confluence spaces.
- Backstage: the 2 plugins are not installed in a real Backstage host. A signed-in and a signed-out request through a real host still need to be proven.
- Access mode `secret-header` is not proven in a deployed account, and neither is the per-user binding of a follow-up in that mode.
- Freshness: a completed real sync followed by no sync for longer than the stale age is not proven, so the reader warning has not shown on a real index.
- Personal data masking in answers is not proven live.
- Cost: no budget value has been checked against a real bill, and a real budget notification has not reached the Budget watcher. Tagged spend has not reached the budgets yet. No Spend stop drill has run in production.
- Bruno: the wrong-shared-secret request (mode `secret-header`) and the thumbs-down request have not run live.
- Sync: no failed Map run and no timed-out task has been observed live. The importer duration alarm is read from the code and not yet seen live. The expected result of probe R6 has not run on the current sync design.
- Sync machine trust: the fixed machine names and the trust policies that accept Step Functions for 1 named machine only are not deployed to dev yet. A dev deploy must show that both machines start and that the ImportSource Map children run under that trust policy `[VERIFY]`.
- Urgent removal: the procedure needs a live drill in the destination account for each source.
- Scale: the metadata limit is not measured against a real corpus, and throughput is not measured. [Architecture](architecture.md) gives the inferred 3 to 4 questions a second.
- Answer quality on the real corpus: the Evaluation set has only starter cases over the sample corpus, and no company-corpus evaluation run is recorded. The Deployer builds the real-corpus Evaluation set after the first sync, and the owner then sets the pass marks. The owner spot check of about 30 real questions has not run. We did not measure the chosen engine against another engine.
- Retrieval after updates and deletions against a real source needs a live check. The sync workflow was deployed to dev and live-checked there, and it is not deployed to production. A lost start answer cannot be forced live, so only the simulator covers it.
- A follow-up can be refused when the question is vague. In a dev test, "Who should I contact first in that process?" was refused by the Non-answer check (`NO_ANSWER`), although the runbook names the escalation path, while "What is its escalation path?" answered in context. Before production, the check asks a question, then a follow-up with the first answer's session id in the `x-rag-session-id` header. The test passes when the second answer is in context and has at least 1 citation.
- A first GitLab sync at company size is slow, and we have not measured how long it takes. ImportSource runs 1 child execution per project, and each child calls the importer until its project is done. A first import that hits the ImportSource timeout resumes from the saved state files after the lock expiry plus the drain. Confluence runs in its own execution, so it keeps syncing.
- Concurrent follow-ups can lose a turn after a second write conflict. The store retries the first conflict once.
- Company scale: Confluence spaces, permissions and delete behaviour, and a first GitLab import at company size through ImportSource and IndexSource, have run only on the source mock. The owner has still to give the number of GitLab projects, Confluence spaces and documents.
- The live Knowledge Base lifecycle must be proven again in the destination account.

| What | Exact name |
|---|---|
| The import settings | context `sourceImport.gitlab` (`requestsPerMinute`, `concurrency`) |
| The failure modes behind these limits | D3.10 and Q7.18 in [failure modes](failure-modes.md) |
| The importer duration alarm | [D-266](../decision-log.md#d-266) |

## Open risks

This section lists the risks we accept or still have to close, what we do about each one, and where it is decided. The Deployer and the Owner manage these risks before access opens in the company account, and the [release checks](../release-checks.md#before-access-opens) list the points that must be proven first. A risk with no level has not been rated.

| Level | Risk | What we do about it, or what closes it | Where it is decided |
|---|---|---|---|
| High | A successful CDK deploy proves that the infrastructure exists. It does not prove source correctness, the shared-secret check, freshness or answer quality. | Run the checks before access opens. | [Release checks](../release-checks.md#before-access-opens) |
| High | Access: the API runs in the default mode `none`, with no authentication and no IP allowlist, and the Backstage plugin checks the sign-in, not access to each page. | Index only employee-readable content. | [ADR-0020](../adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) |
| High | Cost: the cost tag and the budget can be inactive at first. The `project` cost tag is active in dev, and whether it is active in the company account is still open. Model token rates are estimates until the first real bill. | Activate the tag and verify it, and keep the daily cap and the Spend stop. Cost Explorer evidence of tagged model spend in the company account closes the estimate. | [Cost](cost.md) |
| Medium | Source onboarding can bring stale, withdrawn or mis-scoped content. | Start with few sources, and exercise a pause, a deletion and a re-index. | |
| Medium | The Backstage plugin has not run in the company Backstage. | Install the exact tarball, test that a signed-out request is denied, test the backend, and record the egress. | |
| Deferred | There are no attachments and no per-document access control. | Do not index content that needs them. | |
| | Data governance: the audit log keeps the raw question and the source IP. Deletion is by automatic expiry, and only the Owner's AWS role reads the audit logs, feedback table and Corpus bucket. A project or space stays indexed while it is configured for import. | The [personal data and retention](data-flow-inventory.md) page lists the remaining constraints. | [D-236](../decision-log.md#d-236), [D-269](../decision-log.md#d-269) |
| | Production readiness: the destination account needs model access, configured sources, a protected GitLab CI run, Backstage-host proof and the operational drills. The live Knowledge Base lifecycle must be proven again there. | A verified deploy in a new account. | |
| | Real-corpus Evaluation set: only starter cases exist. | The Deployer builds the [company evaluation set](../deploy/company-evaluation-set.md). | [D-226](../decision-log.md#d-226) |
| | Reranking: the reranker runs only when `rerankerModelArn` is set, and the production settings file sets none. [Stage 6: Reranking](architecture.md#stage-6-reranking) gives its sizes. | | [D-289](../decision-log.md#d-289); `rerankerModelArn`, `rerankCandidates` and `passagesToModel` in `contracts/query-settings.ts` |
| | Connector scope: each data source's `inclusionPrefixes` must stay scoped to its source prefix (`gitlab/`, `confluence/`), so that the connector never crawls `ingestion-state/`. | | |
| | Not decided: the Owner cannot stop all spend in 1 step. The Spend stop blocks questions only, and stopping sync is a manual procedure. | | |
| | Not decided: the deploy role has administrator access, so IAM is not least privilege everywhere. | | |
| | Not decided: no latency budget, no corpus size or throughput target, no freshness target, and no rule for a cited source that has no date. | A stated number for each, and a rule for a source with no date. | |
| | Not built: customer-managed encryption keys and a private network path to Bedrock. | | |
| | The production model is not chosen. | An owner decision on the model. | |
| | Alarms reach nobody until a real email address is set and its subscription confirmed. | A real alert address in the production file and a confirmed subscription. | |
| | Lock-in and black-box tuning: the managed service owns chunking, embedding and indexing. | The Corpus bucket and the generation interface reduce the lock-in, and the guardrails and the steps in the audit record give control around the box. | |

## AWS limits the design depends on

This section lists the AWS facts that the design relies on. If AWS changes one of them, the design needs another look.

A Bedrock Knowledge Base on S3 Vectors caps custom metadata per vector below the raw S3 Vectors limits, as the [architecture reference](architecture.md#stage-4-index) shows. It has no `startsWith` or `stringContains` filter. Amazon Rerank and Cohere Rerank do not list eu-west-1. Titan Text Embeddings V2 is supported for Knowledge Base embeddings in eu-west-1, and the `eu.` inference profiles route only across EU Regions. Contextual grounding in `ApplyGuardrail` needs the source, the query and the content to check. Finally, model calls are metered by token, so the budget still needs a real bill to confirm the estimate.

- [Amazon Bedrock data source connectors](https://docs.aws.amazon.com/bedrock/latest/userguide/data-source-connectors.html)
- [Amazon S3 Vectors](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors.html), [S3 Vectors with a Bedrock Knowledge Base](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-bedrock-kb.html) and [S3 Vectors limitations](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-limitations.html)
- [CloudFormation Bedrock KnowledgeBase StorageConfiguration](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-knowledgebase-storageconfiguration.html)
- [Reranking Regions](https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-supported.html), [Knowledge Base supported models and Regions](https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-base-supported.html) and [inference profiles](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-support.html)
- [Amazon Bedrock pricing](https://aws.amazon.com/bedrock/pricing/)

## Related pages

- [Owner checklist](../owner-checklist.md): the open decisions only the Owner can take.
- [Release checks](../release-checks.md): the checks that call the API after a deploy.
- [Requirements](requirements.md): the entry page of Decide.

All pages: [docs home](../index.md).
