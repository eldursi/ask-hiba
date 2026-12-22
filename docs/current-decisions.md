# Current decisions

In order to let you check a choice before arguing it again, we list each rule in force in 1 row with a link to its home page or ADR. The [ADR index](adr/index.md) groups the long-term decision records by theme.

## Product and scope

| Topic | Rule today | ADR |
|---|---|---|
| Product name | User-visible text uses HIBA (Home of Intelligent Business Answers); code identifiers and AWS resource names use `rag-system` and `Rag*`. | |
| Release | HIBA opens directly to all employees; the Evaluation reports quality without blocking releases. | |
| Corpus | We index only employee-readable GitLab projects and Confluence spaces configured for import (at least 1 text source in production). No Jira, attachments, images or video; attachments are future work. | [ADR-0010](adr/0010-the-corpus-holds-only-content-that-every-employee-can-read.md) |
| Closed options | Managed Knowledge Base and Amazon Q Business are closed ([Why this design](system/why-this-design.md)). | |
| MCP server | HIBA has no MCP server or test gateway today; our own production MCP server on AgentCore Gateway is future work ([Future work](system/requirements.md#future-work)). | |
| Agentic loop | No answer path runs an agentic loop; reopening requires Evaluation evidence and a new ADR. | |
| Libraries | A library must remove more code than it adds and needs Owner approval. | [ADR-0014](adr/0014-a-library-must-remove-more-code-than-it-adds.md) |

## Answering

| Topic | Rule today | ADR |
|---|---|---|
| Answer path | Every question runs hybrid search on S3 Vectors (which also matches exact identifiers), optional Rerank in `eu-central-1`, randomised passage boundaries, and Bedrock `Converse` ([Answering](system/answering.md)). | [ADR-0016](adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md), [ADR-0024](adr/0024-the-application-keeps-its-data-in-3-dynamodb-tables.md) |
| Models | Model ARNs live only in CDK context (`embeddingModelArn` required in production), and CDK creates a cost-tagged application inference profile ([Configuration reference](deploy/configuration-reference.md)). | |
| Follow-up questions | Conversations keep the last 6 turns (configurable 1 to 20 via `conversationWindowTurns`) plus cited passages, expire after 24 h, and bind to `x-rag-user` in mode `secret-header` ([Question path reference](system/question-path-reference.md)). | |
| Grounding | Every answer passes 1 Grounding check in `AnswerPolicy.finalise` on the Standard tier via the EU guardrail profile; thresholds live in the [Configuration reference](deploy/configuration-reference.md). | [ADR-0008](adr/0008-every-answer-passes-1-grounding-check-and-a-refusal-is-a-normal-reply.md) |
| Non-answer check | The Non-answer check stays enabled (estimated ~0.1 US cent per question, unverified against a bill) and is reviewed 1 month after go-live ([Review the Non-answer check](operations.md#review-the-non-answer-check)). | |
| Guardrail | The input-output Guardrail checks questions for harmful content and prompt attacks and masks personal data on answers ([AWS resources](system/aws-resources.md#2-amazon-bedrock-guardrails)). | [ADR-0008](adr/0008-every-answer-passes-1-grounding-check-and-a-refusal-is-a-normal-reply.md) |
| Citations | The model writes `[n]` markers verified by our code (rather than Converse native citations); chips link only to the page URL. | |
| Freshness | A stale or unreadable index still answers, warns in the chat, and logs `indexReadError` on a failed read. | [ADR-0027](adr/0027-a-stale-or-unreadable-index-still-answers-and-says-so.md) |
| Errors users see | Spend stop returns 429 `cost/spend-stop` ("Paused: spending limit"), busy responses return `request/rate-limited`, and all user-facing messages live on [Chat messages](system/chat-messages.md). | |

## Cost

| Topic | Rule today | ADR |
|---|---|---|
| Daily cap and Spend stop | One org-wide Daily question cap (no per-team logic) and Spend stop item (`pk=spend-stop`) in `SystemStateTable` guard every question ([Cost](system/cost.md#daily-question-cap-spend-stop-and-monthly-budget)). | [ADR-0007](adr/0007-3-independent-layers-control-the-cost-of-the-whole-project.md) |
| AWS retries | Retry budgets live in `src/implementations/aws-client-config.ts`: 1 attempt for writes and model calls, 3 for token-free reads, audit writes and ops emails. | |
| Budget | A monthly AWS Budget filtered on `user:project$rag-system` triggers the Budget watcher to set the Spend stop at 100 % actual spend ([Cost](system/cost.md)). | [ADR-0007](adr/0007-3-independent-layers-control-the-cost-of-the-whole-project.md) |
| Cost visibility | The CloudWatch dashboard shows cost widgets; Bedrock invocation logging is opt-in (`invocationLogging`, off by default) and off in dev. | |

## Sync and corpus

| Topic | Rule today | ADR |
|---|---|---|
| Ingestion code | GitLab and Confluence share 1 TypeScript/Node.js 24 engine in `ingestion/` behind per-source adapters. | [ADR-0025](adr/0025-ingestion-runs-on-nodejs.md) |
| Sync machines | `ImportSource` runs per source on schedule (`syncSchedulesEnabled`), locks the source, imports each scope and queues an index request for `IndexSource` ([Sync reference](system/sync-reference.md)). | [ADR-0022](adr/0022-each-source-import-ends-with-a-queued-index-request.md) |
| Sync timing and alarms | Alarm thresholds and synth pacing checks guard sync duration and freshness ([Alarms](RUNBOOK.md), [Configuration reference](deploy/configuration-reference.md#import-rate-and-concurrency)). | |
| Sync failures and lock recovery | Sources fail independently with 1 ops email per failed run; the next schedule recovers an ended run's lock when safe ([The source lock and its recovery](system/sync-reference.md#the-source-lock-and-its-recovery)). | [ADR-0022](adr/0022-each-source-import-ends-with-a-queued-index-request.md) |
| Sync state | Each project or space keeps 1 conditional-write state file (`ingestion-state/<source>/<scope>.json`) with an Owner mark; each importer accesses only its own prefix. | [ADR-0026](adr/0026-ingestion-keeps-the-state-of-each-project-or-space-in-1-file.md) |
| Held-back and removed content | A document that fails to read in 3 import runs in a row is held back and retried once per schedule, and its stored older version is marked deprecated so answers do not cite it; removed Confluence pages get removal markers via full listing comparison; removed scopes clean up under an Owner mark ([Sync reference](system/sync-reference.md)). | |
| Document and metadata limits | No document body size cap (Bedrock per-file quota 50 MB, from the Service Quotas description); importer holds back metadata at 921 bytes against Bedrock's 1 KB / 35-key vector cap ([Stage 4: Index](system/sync-reference.md#stage-4-index)). | |
| Source formats | GitLab imports `.md` files using a bundled allowlist; Confluence stores rendered HTML (`export_view`), which Bedrock keeps as tables but without the indentation of code (we accept that loss), and reads deprecated flags from the complete label listing ([Sources and tokens](sources-and-tokens.md)). | |
| Index and chunking | Semantic chunking (512 tokens), the S3 Vectors index settings and the non-filterable metadata keys cannot change in place: changing them replaces the data source or index. | [ADR-0021](adr/0021-both-knowledge-base-data-sources-use-semantic-chunking.md) |
| Knowledge Base | Every Knowledge Base is declared as a native CloudFormation resource. | [ADR-0028](adr/0028-every-knowledge-base-is-a-native-cloudformation-resource.md) |

## Infrastructure and access

| Topic | Rule today | ADR |
|---|---|---|
| Region | Stacks deploy only to `eu-west-1`; model calls use `eu.` inference profiles across 6 EU Regions (Rerank in `eu-central-1`), enforced at synth and review. | |
| API access | Mode `none` (default, accepted risk because corpus is employee-readable) has no authentication; mode `secret-header` requires `x-rag-shared-secret` and binds conversations to `x-rag-user` ([Answering](system/answering.md#api-protection-modes)). | [ADR-0020](adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md), [ADR-0010](adr/0010-the-corpus-holds-only-content-that-every-employee-can-read.md) |
| API endpoint | Always a `REGIONAL` REST API with enhanced TLS 1.2/1.3, `POST` methods (plus `OPTIONS` for CORS when origins are configured) and explicit CORS origins. | |
| Backstage limits | Backstage backend enforces per-user and in-flight limits; API Gateway sets the stage throttle; plugins pin Backstage 1.51.0 ([Limits on the question path](system/question-path-reference.md#limits-on-the-question-path)). | |
| Shared contracts | `contracts/query-settings.ts` owns all query Lambda settings (validated at synth and cold start), and `contracts/runtime-constants.ts` owns shared constants. | |
| Least-privilege resources | Every resource and IAM grant has an active caller, and the importers get only the S3 actions they call; the stacks add no `CDKMetadata`; account-wide security services (CloudTrail, GuardDuty, Security Hub, IAM Access Analyzer) protect a whole AWS account, so whoever runs the account decides on them. | |

## Frontend

| Topic | Rule today | ADR |
|---|---|---|
| Chat UI | Two Backstage plugins in `frontend/` render the chat widget (React `^18`); `answer-view-model.ts` owns all user-facing wording and the chat renders no images from answers ([Chat widget](system/chat-widget.md)). | |

## Operations and data

| Topic | Rule today | ADR |
|---|---|---|
| Alarms | Architecture tests pin all alarm names and require 1 row per alarm in [Alarms](RUNBOOK.md); all alarms publish to `OpsAlerts`. | |
| Audit | Audit records distinguish input blocks, answer-side blocks and empty evidence via `steps`, keep the steps of the draft answer (the answer before the Answer policy checks it) ahead of the policy's own steps on every path, and record `contextUsagePercent` (the cited passages over all retrieved passages, times 100 and rounded; 0 on refusals). | |
| Personal data | Automatic expiry deletes audit and operational logs after 30 days, feedback after 30 days and conversations after 24 h; only the Owner's AWS role reads audit logs ([Personal data and retention](system/data-flow-inventory.md)). | |
| Feedback | Thumbs-down items send 1 email to `OpsAlerts` via `FeedbackNotify` Pipe with no daily cap ([Feedback emails](RUNBOOK.md#feedback-emails)). | |
| Withdrawal procedure | Delete at source for routine removal; urgent removal deletes S3 objects and runs a manual sync ([Withdrawn content](operations.md#withdrawn-content)). Removing the last scope of a source is unsupported. | |

## Evaluation

| Topic | Rule today | ADR |
|---|---|---|
| Evaluation | Evaluation calls `/query` directly, grades refusals by `refused`, supports opt-in AgentCore Eval judges, exits 2 when inconclusive, and never blocks releases ([GitLab CI pipeline](ci-pipeline.md)). | |
| Evaluation set | The Owner builds `eval/company/evaluation_set.json` and `pass_marks.json` in the company repo copy; the sample set stays in this repo ([Company evaluation set](deploy/company-evaluation-set.md)). | |

## Code, docs and process

| Topic | Rule today | ADR |
|---|---|---|
| Repo layout | One top-level folder per deployable unit, shared contracts in `contracts/`, unit tests beside code and shared helpers in `tests/support/`. | |
| Toolchain and CI | Pinned pnpm via Corepack, dependencies at least 7 days old, 5 CI validation jobs, and production deploys only through reviewed GitLab CI ([GitLab CI pipeline](ci-pipeline.md)). | |
| Docs and terms | One home per fact ([When you change something](when-you-change-something.md#where-each-fact-is-written)), two-tier glossary in `GLOSSARY.md` and [Glossary](glossary.md), 7 task-oriented menu sections, offline [Repo explorer](system/repo-explorer.html) rebuilt by script, and greenfield prose and ADRs ([Writing style](writing-style.md)). | |
