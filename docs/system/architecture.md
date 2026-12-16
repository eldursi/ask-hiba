# System Architecture

This page is for developers who change the code. It explains how the system is built and why, section by section.
Read [code-tour.md](code-tour.md) first. It follows 1 question through the code. This page then gives the whole shape.
It is also the owner page for 2 topics: the sync design ([The ingestion path, end to end](#the-ingestion-path-end-to-end))
and the [API protection modes](#api-protection-modes).

How to read the citations:

- Each claim names the file by `path` and a symbol (a function, class or constant name), not a line number.
  Line numbers go out of date after each refactor, while a symbol stays correct and grep finds it.
  The prose gives the argument, and a table or list at the end of most sections gives the exact names.
- Where the prose docs and the code disagree, this page reports the code. A claim that nothing in the repo
  proves is marked `[VERIFY]`.
- This page describes the repository, not an AWS account. What runs in dev now is in 1 place:
  [Where it runs](system-map.md#where-it-runs).
- Diagrams live in [diagrams.md](diagrams.md). Languages and dependencies are in [dependencies.md](dependencies.md).
  Decisions are in `docs/adr/` and the [decision log](../decision-log.md).

---

## 1. What the system is

The system is an internal question-answering service. It answers from the configured GitLab Markdown and Confluence pages
(rendered HTML), and it runs on AWS in `eu-west-1`. It has no Jira source, and it does not import Confluence attachments.

A user posts a question to 1 HTTP endpoint, `POST /query`, and gets an answer with numbered citations. When the
corpus cannot support an answer, the user gets an honest refusal instead. The design refuses rather than guesses.
3 checks reduce the risk of a guess: the early citation check, contextual grounding and the Non-answer check.
None of them guarantees it, and 2 limits matter:

- The grounding threshold is provisional and not calibrated. The code default is 0.7. Production sets 0.6, and the dev deploy procedure passes 0.6; a dev deploy without it gets 0.7.
- When the Non-answer check fails, the request continues unchecked. So an outage of that check lets a faithful
  non-answer through.

Amazon Bedrock Knowledge Bases manage chunking, embedding and vector storage. The query Lambda runs retrieval and
generation itself: it embeds the question, calls S3 Vectors `QueryVectors` (vector plus keyword search), then calls
Bedrock `Converse`. There is 1 answer path, no exact lookup and no `related` link. The repository owns import, routing,
the grounding and citation policy, cost control, audit and the API entry. It does not own a hand-built vector pipeline.

Where it lives:

| What | Exact name |
|---|---|
| Refusal and the Non-answer check failure | `src/modules/answering/answer-policy.ts` |
| Grounding threshold | ADR-0008, `infra/constructs/query-guardrails.ts` |
| Generation call | `src/implementations/bedrock/converse-generation.ts` |
| 1 answer path | [D-203](../decision-log.md#d-203) |
| No exact lookup, no `related` link | ADR-0024 |

## 2. Architectural style

4 styles shape the code. Each one has proof in the tree.

**a. Hexagonal (interfaces and implementations), strictly enforced.** The code has 8 interface files, and every one of them is AWS-free: each uses only the domain types and the
`Result` type. All AWS SDK use stays in the implementations. 2 checks enforce the rule, an ESLint
`no-restricted-imports` rule and an architecture test.

The words this page uses for that shape:

- **Module:** a unit of code with an interface (what callers see) and an implementation (what it hides). A **deep**
  module hides a lot behind a small interface. A **shallow** module's interface is nearly as complex as its implementation.
- **Interface:** the part a caller depends on, which means method signatures and types. Here an interface has no AWS types.
  It says what the app needs, not how.
- **Implementation:** the code behind an interface. It holds the AWS specifics. A **fake** is a test double, not a
  production implementation.
- **Swappable:** you can replace 1 implementation with another without a change to callers. This is real only when an
  interface has 2 production implementations, and a fake never counts.

**b. 1 wiring file.** Only 1 file names concrete implementations. It wires the query Lambda and returns the router,
the audit log and the feedback object, plus the trusted browser origins and, in mode `secret-header`, the shared secret.
The same file declares the shape of that object. A second function builds a simplified router on fakes, without the
conversation module and the Non-answer check, so the main query path runs with no AWS.

The feedback email has no code in `src/`. An EventBridge Pipe reads the `FeedbackTable` stream.

**c. Errors are values, not exceptions.** Every interface returns a `Promise` of a `Result`, and the errors are
discriminated unions. Nothing throws across a module boundary. The serving layer maps the whole union to HTTP status
codes and ends with an `assertNever` default arm. So a new error kind is a compile error, not a silent 500.

**d. 2 application stacks with a one-way dependency.** The ingestion stack owns the corpus, and the retrieval stack
owns the answers. The retrieval stack imports 5 values only:

1. SystemStateTable (the source records, the source locks, the Spend stop and the counters);
2. the configured-source list;
3. the shared ops topic;
4. the vector index ARN, for hybrid search;
5. the embedding model ARN, for hybrid search.

It never reads the Corpus bucket or the importer internals, and ingestion never depends on retrieval. The query
Lambda reads SystemStateTable to report the index age. A missing, stale or partial
last complete sync answers and warns through `index`. A failed status read also answers, reports an unknown index age
and records the raw failure in the audit record. The index age never refuses a question.

A third stack, `RagDocsStack`, exists only with `--context docsStack=true`. It serves this site and needs the built
`site/` folder. There is no chat UI stack.

2 more rules shape the design:

- **`eu-west-1` only.** Each stack asserts it at synth time.
- **The implementation rule.** An external-boundary interface has 1 production implementation plus 1 fake, and it is
  swappable for real only with 2 production implementations. No interface meets that rule. `AnswerGeneration` has
  `ConverseGeneration` and a fake ([D-203](../decision-log.md#d-203)).

Where it lives:

| What | Exact name |
|---|---|
| The 8 interface files | `src/modules/interfaces/`: `answer-generation.ts`, `cost-guard.ts`, `freshness-check.ts`, `grounding.ts`, `non-answer-check.ts`, `audit-log.ts`, `conversation-store.ts`, `feedback.ts` |
| Domain types and `Result` | `src/core/entities/entities.ts`, `src/core/result/result.ts` |
| AWS SDK use | `src/implementations/**` |
| The 2 enforcement checks | ESLint `no-restricted-imports`, `tests/architecture/no-aws-in-core.architecture.test.ts` (AGENTS.md rule 3) |
| Fakes | `src/implementations/fake/` |
| Swappable rule | ADR-0012; the fake of `AnswerGeneration` is `FakeAnswerGeneration` |
| Wiring file | `src/compose.ts`: `createProductionApp(env)` returns `{ router, auditLog, feedback, trustedOrigins }` (plus `sharedSecret` in mode `secret-header`) and declares `ProductionApp`; test-only fake wiring lives in `tests/support/fake-router.ts` |
| Feedback Pipe | D-270 |
| Error unions | every interface returns `Promise<Result<T, SomeError>>`; `src/core/errors/errors.ts`; HTTP mapping with `ERROR_PRESENTATION` in `src/modules/serving/handler.ts` (AGENTS.md rule 4) |
| The 2 stacks | `infra/ingestion-stack.ts`, `infra/retrieval-stack.ts` (the 5 values: `RetrievalStackProps`) |
| Region assertion | `infra/app.ts`, `infra/region.ts` `assertEuWest1`, `infra/config.ts` |

## 3. Module-by-module

This section lists each top-level folder and what it owns, so you can find the file for a change.
Each folder also has its own `AGENTS.md`.

```
src/           core/ (result, entities, errors, assert) · modules/ (router, answering, conversation, serving, interfaces)
               implementations/ (bedrock, s3vectors, dynamo, cloudwatch, serving, secrets, fake, test-support) · compose.ts (wiring file, fake and production wiring)
infra/         app.ts, ingestion-stack.ts, retrieval-stack.ts, web-stack.ts, constructs/, lambdas/
               (budget-watcher, eval-runner)
ingestion/     core/ (sync rules, no AWS) · sources/ (HTTP clients) · aws/ (S3, DynamoDB, Step Functions)
               handlers/ (Lambda entry points) · tests/
frontend/      own pnpm workspace: the 2 Backstage plugins
eval/          Evaluation set, pass marks, live runner, offline scorer, opt-in Eval judge
contracts/     contracts that 2 or more folders share: JSON files and pure TS modules (settings, header names, shared keys)
```

### 3.1 `src/` — the application layer (TypeScript, ESM, Node 24 Lambda runtime)

The application layer has 2 halves. The core, the interfaces and the modules hold the rules and know nothing about AWS, and the
implementations hold the AWS calls. The first table gives the layers, and the second gives the folders of the implementations.

| Layer | Path | Owns |
|---|---|---|
| Core | `src/core/` | `result/result.ts` (`Result` and `match`), `entities/entities.ts` (the domain words), `errors/errors.ts` (the `AppError` union), `assert.ts` (`assertNever`) |
| Interfaces | `src/modules/interfaces/` | The 8 AWS-free interface files |
| Router | `src/modules/router/` | `router.ts` (the 1 answer path) |
| Answering | `src/modules/answering/answer-policy.ts` | The 1 check for grounding, refusal and citation numbers |
| Conversation | `src/modules/conversation/conversation.ts` | `Conversation`: `open(sessionId)` before generation, `record` after the Answer policy |
| Serving | `src/modules/serving/` | `handler.ts` (`/query` logic and audit), `feedback-handler.ts` (`/feedback`), `session-binding.ts` (binds a session to `x-rag-user` in mode `secret-header`), `request-deadline.ts` |
| Implementations | `src/implementations/` | The AWS code, 1 folder per service (table below) |

The folders of `src/implementations/`:

| Folder or file | Holds |
|---|---|
| `bedrock/` | `converse-generation.ts` (the answer generation), grounding, the Non-answer check. `client.ts` pins the Rerank client to eu-central-1. |
| `s3vectors/` | `hybrid-retrieval.ts` (`hybridRetriever`, the `Retriever` type, `toPassage`, the default top-k) |
| `dynamo/` | Cost guard, freshness check, feedback, `dynamo-conversation-store.ts` (follow-up turns) |
| `cloudwatch/` | The audit log |
| `serving/` | The API entry and the Lambda entry |
| `secrets/` | `extension-secret.ts` reads the `secret-header` value through the Parameters and Secrets Lambda Extension |
| `fake/`, `test-support/` | Test fakes and shared test helpers |
| 3 shared files | `aws-client-config.ts` (region and retry budgets), `retrieval-error-map.ts` (maps each Bedrock and S3 Vectors SDK error to a `RetrievalError`), `request-deadline.ts` (makes the SDK clients obey the deadline) |

Requests enter through the `handler` export in `src/implementations/serving/entry.ts`. It sends `/feedback` and `/query`
to their handlers on the event's resource. The application builder is in the wiring file; the fake builder lives in test support. The wiring file builds the application and reads the environment through one
settings reader. A missing required variable fails at cold start and names the variable.

The query implementations use 6 AWS SDK v3 packages (the root `package.json` declares 13 for the whole repository), and the application depends on no RAG framework, because none removes more code than it adds for a
1-call path. The implementations share 1 narrow client shape, which makes them mockable without a mocking library.

Where it lives:

| What | Exact name |
|---|---|
| Lambda export | `src/implementations/serving/entry.ts` `handler`, which routes on `event.resource` |
| Wiring | `src/compose.ts` (`compose.ts`) `createProductionApp` |
| Environment reader | `readQuerySettings` (`contracts/query-settings.ts`) |
| SDK packages | the `"dependencies"` block of `package.json`; the table is in [dependencies.md](dependencies.md) |
| No RAG framework | AGENTS.md rule 11 |
| Client shape | `src/implementations/aws-send-client.ts` (`AwsSendClient.send`) |

### 3.2 `ingestion/` — acquisition (TypeScript on Node.js 24, [ADR-0025](../adr/0025-ingestion-runs-on-nodejs.md))

Ingestion has 4 folders. `core/` holds the sync rules and has no AWS code, and
`sources/` holds the HTTP clients. Only `aws/` and `handlers/` touch the AWS SDK or the environment.

The state design rests on 2 terms. A **scope** is 1 GitLab project or 1 Confluence space. The **state file** is the 1 JSON
object per scope in S3 that holds everything the sync remembers about that scope. The comment at the top of the scope-run file
explains the loop, so read it first.

`core/` holds the sync rules:

- The pure planner decides removals, refs to fetch, held-back skips and due retries, and the write order of 1 document.
- The scope run takes the owner mark, recovers the keys of a dead call, and works in batches of 25 documents. In each batch it
  reads, writes the corpus objects and writes the state file.
- The scope worker is 1 importer call for 1 project or space. It checks the event and the source lock, then runs the scope run.
  It returns `more`, `retry`, `complete` or `failed`.
- The state module holds the state file: its types, its strict parser, its serialiser and its key.
- The scope adapter is the port between a source and the scope run, with 2 operations, `list` and `read`. A GitLab adapter and a
  Confluence adapter implement it, and a content module for each source holds the object keys, the rendered body and the metadata file.
- The cleanup module removes the documents and the state file of scopes that left the configured list.
- The metadata module writes the metadata file and checks its budget. Further modules hold the transient-error retries and the
  request rate limit, the shared formats, and every error class with its `name`.
- The index request check validates the 5 keys of the request. The source record and the source lock port hold the source lock.

`aws/` holds the AWS side. It writes the corpus with conditions, keeps the state file and its ETag, and runs the source lock. 3 native
Step Functions states also write the lock: `MarkDraining` and `Release` in ImportSource, and `RecordIndexJob` in IndexSource. The
folder also inspects executions and ingestion jobs, and it loads the allowlist, the secrets, the clients, the freshness metric and
the transient-error test.

`sources/` holds the HTTP clients on the built-in `fetch`, 1 for each source plus a shared helper.

`handlers/` holds the 6 Lambda entry points, and each file wires dependencies and nothing else. The cleanup entry point deploys once per source, so a setup with 2 sources runs 7 Lambdas:

- The 2 importers, 1 per source, both run the same import runner, and a config file reads the environment.
- The cleanup step is the one that ImportSource calls after the projects and spaces.
- The acceptance Lambda serves 2 actions. `acquireImport` serves ImportSource. `acceptIndexRequest` serves IndexSource and moves
  the source lock to `index#<name>`.
- The finalise handler holds `FinaliseResult`, every final index outcome and the freshness metric.
- The index consumer is the SQS consumer that starts IndexSource.

The infrastructure names the entry file of each importer and builds each Lambda with esbuild. The AWS SDK is bundled in the asset,
and `keepNames: true` keeps the error class names, which reach Step Functions.

**Allowlists are bundled files.** Lambda environment variables hold 4 KB in total, and 960 GitLab project paths are about 47 KB.
So the stack writes the allowlist into the package root as a JSON file, `allowed-projects.json` for GitLab or
`allowed-spaces.json` for Confluence. The lists come from the CDK context. On each invocation `runImport` reads the file, and a missing,
empty or malformed file raises. The file is part of the asset hash, so a changed list redeploys the function.

Where it lives:

| What | Exact name |
|---|---|
| State design | [ADR-0026](../adr/0026-ingestion-state-one-file-per-scope.md) |
| Loop comment | top of `ingestion/core/scope-run.ts` |
| Planner | `plan.ts` |
| Scope run | `scope-run.ts` (`runScope`, `BATCH_SIZE`) |
| Scope worker | `scope-worker.ts`; result shapes in `contracts/sync-protocol.contract.json` |
| State file | `state.ts` (types, strict parser, `serializeState`, `stateKey`); `formats.ts` holds `stableJson`, which `serializeState` calls |
| Adapters | `scope-adapter.ts` (`ScopeAdapter`), `gitlab-scope-adapter.ts`, `confluence-scope-adapter.ts`, `gitlab-content.ts`, `confluence-content.ts` |
| Cleanup | `cleanup-by-prefix.ts` |
| Metadata | `metadata.ts` (`serializeMetadata`, `parseEpoch`, `checkBudget`, `fit`) |
| Retries, formats, errors | `retry.ts`, `formats.ts` (`stableJson`, `contentSha`, `utcIso`), `errors.ts` |
| Request and lock | `index-request.ts`, `source-record.ts`, `source-lock-port.ts` (key `lock#<source>`) |
| AWS side | `aws/` holds `corpus-store.ts`, `state-store.ts`, `source-lock.ts` (`acquireImport`, `takeOver`, `commit`, `release`), `inspection.ts` (`DescribeExecution`, and `GetIngestionJob` of a recorded job or `ListIngestionJobs` of the active jobs), `allowlist.ts` (`loadAllowlist`), `secrets.ts`, `clients.ts`, `freshness-metric.ts`, `transient.ts` |
| HTTP clients | the `sources` folder (`sources/`) holds `gitlab-client.ts` (`GitLabHttpSource`), `confluence-client.ts` (`ConfluenceHttpSource`), `http.ts` |
| Importers | `handlers/` holds `gitlab-import.ts`, `confluence-import.ts`, both on `run-import.ts` (`runImport`); `config.ts` |
| Other handlers | `cleanup-removed-content.ts`, `accept-index-request.ts`, `finalise-index.ts` (`FinaliseResult`), `index-consumer.ts` |
| Entry points | 6 exported `handler` functions; `SOURCE_IMPORTS` (`infra/constructs/source-import-construct.ts`) names the importer entry files; the 4 sync Lambdas have their own files |
| Bundling | `ingestionFunction` (`infra/constructs/import-lambda.ts`), with `externalModules: []` |
| Allowlists | [D-121](../decision-log.md#d-121); `addImportLambda` writes the file (`bundledFiles`, `allowlistJson`); context `gitlabProjects` and `confluenceSpaces`; `loadAllowlist` (`ingestion/aws/allowlist.ts`) reads it |

### 3.3 `infra/` — AWS CDK (TypeScript, `cdk.json` → `pnpm exec tsx infra/app.ts`)

The infrastructure code builds up to 3 stacks, and each stack owns one part of the system:

1. `RagIngestionStack` owns the corpus side: the Corpus bucket, SystemStateTable, the S3 Vectors Knowledge Base, 1 importer and
   1 cleanup Lambda per supported source, the 2 sync machines (ImportSource, IndexSource) with 1 schedule per source, the SQS index
   request queue and its consumer, the `SyncNoRedrive` managed policy and the shared `OpsAlerts` SNS topic. The importers and
   cleanup Lambdas always exist. The sync machines, the index queue and its Lambdas, the schedules and `SyncNoRedrive` exist
   only when `gitlabProjects` or `confluenceSpaces` is set.
2. `RagRetrievalStack` owns the answer side: `ConversationTable` and `FeedbackTable`, the audit log group, `QueryApiConstruct`,
   `ObservabilityConstruct` (dashboard and query alarms), cost control and `FeedbackNotifyConstruct` (the feedback email Pipe).
   3 constructs are opt-in: `InvocationLoggingConstruct` (context `invocationLogging`), `EvaluationScheduleConstruct`
   (context `evalSchedule`) and `McpGatewayConstruct` (context `mcpGateway`, dev only).
3. `RagDocsStack` serves this docs site on CloudFront and private S3. Only `--context docsStack=true` adds it, so a build
   folder never changes `cdk synth`.

The constructs that build the sync split the work by machine. One construct holds the fixed facts of each source and builds its
importer Lambda with its grants and alarms. Another builds the importer itself with its log alarms and its source lock grant.
Each machine has its own construct, and 2 more files hold the shared parts, every sync timeout, every retrier and every expiry.

Other parts are smaller. The invocation logging construct turns on Bedrock model invocation logging. It makes a KMS key, the log group
`/rag/bedrock-invocations` (30 days, with a data-protection policy that masks personal data), the role Bedrock uses to write, and
1 `AwsCustomResource`. CloudFormation has no resource type for this setting. The `infra/lambdas/` folder holds the Budget
watcher and the opt-in `eval-runner`. The config file holds the validating context parsers and the corpus prefixes, and 1 file
is the single region check. The API protection registry holds the 2 `apiProtection` modes (see [API protection modes](#api-protection-modes)).

The builders are exported, so architecture tests build stacks without a full synth.

Where it lives:

| What | Exact name |
|---|---|
| App builder | `infra/app.ts` `buildApp()` |
| Stack files | `infra/ingestion-stack.ts`, `infra/retrieval-stack.ts`, `infra/web-stack.ts` (`buildDocsStack`) |
| Sources' fixed facts | `source-import-construct.ts`: `SOURCE_IMPORTS` (handler, allowlist file, the S3 keys it may touch) and `SourceImportConstruct` (1 importer Lambda with its grants and alarms) |
| Importer builder | `import-lambda.ts`: `addImportLambda` (on `ingestionFunction`), `addLogEventAlarms`, `grantSourceLock` |
| Machines | `import-source-construct.ts` (`ImportSource`), `import-batch-steps.ts` (the child of the Map), `cleanup-source-construct.ts` (the cleanup Lambda), `index-source-construct.ts` (`IndexSource`) |
| Shared sync parts | `sync-steps.ts`, `sync-timing.ts` |
| Invocation logging | `invocation-logging-construct.ts` |
| Other Lambdas | `infra/lambdas/` |
| Config | `infra/config.ts`: `CORPUS_PREFIX = 'gitlab/'`, `INDEXED_PREFIXES = ['gitlab/', 'confluence/']` |
| Region check | `infra/region.ts` (`assertEuWest1`) |
| Protection modes | `infra/api-protection.ts` |
| Exports | `buildApp()`, `buildIngestionStack(app, isProd)`, `buildRetrievalStack(app, ingestion, isProd)`, `buildDocsStack` |

(All construct files above are in `infra/constructs/`.)

### 3.4 `frontend/` — the 2 Backstage plugins (separate pnpm workspace)

The frontend is its own workspace root, and 1 lock file covers both plugins.

The first plugin is the chat widget, `RagChatWidget`, which is a global button and a drawer. It renders `<RagChat>` through a MUI v4
theme bridge. The chat code has 5 parts:

- The client (`client.ts`) makes the HTTP calls, validates the wire shape and converts every failure into a value. `query()` and
  `submitFeedback()` never reject. `query()` returns a discriminated `RagResult`, and `submitFeedback()` returns a
  `RagFeedbackResult`, which is `{ ok }`.
- The types (`types.ts`) are the TypeScript copy of the `/query` response v2 and `/feedback` contracts.
- The answer view-model builds the answer and error views, holds all the chat wording, and holds a remark plugin that links each
  `[n]` marker in the answer to source n.
- The hooks run the query, the conversation and the feedback. The conversation hook keeps the turns and the session id in memory only.
- The React components are `RagChat`, `AnswerView`, `CitationCard` and `FeedbackControl`. A `CitationCard` shows its number and its
  title as a link.

The second plugin is the backend plugin. It serves `POST /query` and `POST /feedback` behind Backstage sign-in, and all of it is in 1
router file. For each request it does 6 things:

1. It forwards the body unchanged and adds `x-rag-user` (SHA-256 of the user entity ref).
2. When `rag.sharedSecret` is set, it adds `x-rag-shared-secret` for mode `secret-header`.
3. On `/query` it forwards `x-rag-session-id`.
4. On `/query` it limits each user to 1 question in flight and 10 a minute (burst 5), and all users to 18 in flight.
   Over a limit it returns 429 with `Retry-After: 5`. The counts live in memory, per backend process.
5. A closed browser tab aborts the upstream call. API Gateway does not stop a running Lambda, so the question keeps its
   place in the total of 18 for 30 s.
6. It retries an API Gateway 500 for a throttled Lambda once, after 1 to 2 s. A second 500 returns 503.

A pack check packs both plugins and checks that each imports only what it declares or ships. A real Backstage
host still needs signed-in and signed-out integration proof.

Where it lives:

| What | Exact name |
|---|---|
| Workspace | `frontend/package.json`, `frontend/pnpm-lock.yaml` |
| Chat plugin | `packages/backstage-plugin-rag` (`@internal/plugin-rag`); `ThemedRagChat` is the theme bridge; code in `src/chat/` |
| Client and types | `client.ts` `RagClient`, `types.ts` |
| View-model | `answer-view.ts`: `toAnswerView`, `toErrorView`, remark plugin `citationLinker` (D-271) |
| Hooks | `hooks.ts`: `useRagQuery`, `useRagConversation`, `useRagFeedback` |
| Backend plugin | `packages/backstage-plugin-rag-backend` (`@internal/plugin-rag-backend`), `src/router.ts` (`createRouter`, `createQueryLimiter`) |
| Limits | [D-139](../decision-log.md#d-139); `LAMBDA_MAY_RUN_MS` is the 30 s |
| Pack check | `pnpm run pack:check` |

### 3.5 `eval/` — the Evaluation (Node, no framework)

- The evaluation set has 28 starter cases over the sample corpus, in 4 categories: `factual`, `exact-identifier`, `multi-hop` and
  `refusal`. The real-corpus set is an owner input.
- The pass marks give the minimum pass rate per category, and they are labelled `PLACEHOLDER`.
- The live runner is the only runner. It sends each case to a deployed `/query` and scores Citation recall and Refusal
  correctness per category. It reads each audit record by `traceId`. The scheduled run is a Lambda, opt-in with `--context evalSchedule`.
- The offline scorer is AWS-free, and the CI `eval-gate` job runs it.
- The opt-in Eval judge (`pnpm run eval:score --judge agentcore`) runs the 4 AgentCore Evaluations built-in judges per answered case. A
  Faithfulness score of 0.75 or lower fails the case.
- The drafting tool drafts candidate cases from a local corpus folder. It takes the model from env `DRAFT_MODEL_ARN` (`eu.` only) and
  writes a separate file marked `draft, not approved`. The owner approves each case.
  We sample distinct page-pair indexes directly, so memory for pairs grows with the requested count. A request
  for 0 pairs returns immediately after page selection.

Where it lives:

| What | Exact name |
|---|---|
| Set and marks | `evaluation_set.json`, `pass_marks.json` |
| Live runner | `live-runner.mjs` (`runLiveEval`, `cloudWatchAuditReader`); CLI `run_live_eval.mjs`; scheduled run `infra/lambdas/eval-runner` |
| Offline scorer | `score.ts`, `scoring.ts` (`scoreRun`) |
| Judge | `agentcore-judges.ts` |
| Drafting | `draft-evaluation-set.ts` |

## 4. The RAG pipeline, stage by stage

This section follows 1 document from the source to an answer. Bedrock manages 3 stages: chunking, embedding and vector
storage. The repository owns the others. The query Lambda runs retrieval and generation itself (stages 5 to 7), which means
1 embedding, 1 S3 Vectors `QueryVectors` and then `Converse`. The application owns the Answer policy (stage 8).

### Stage 1 — Ingestion (ours, TypeScript)

Every source runs on 1 shared scope run. Its loop reads the state file, lists, plans, removes, fetches and writes in batches, and saves the
state file. Each source is an adapter with 2 operations, `list` and `read(ref)`. The machines that run the loop are in
[The ingestion path, end to end](#the-ingestion-path-end-to-end).

The scope run keeps 5 rules:

- **I1, SHA-checked writes.** The importer normalizes the text (line endings and trailing whitespace), then hashes it. It
  never rewrites unchanged bytes, so the Knowledge Base never embeds them again. The state file holds the SHA-256 and the ETag of
  each object.
- **Removal of deleted documents.** A key that a finished inventory does not list loses its object and its metadata
  file, body first. After a GitLab compare, a key goes only on an explicit removal. The data source has
  `dataDeletionPolicy: 'DELETE'`, so the vectors follow. The docs call this a "removal marker", but no marker object exists.
- **Stop on a listing error.** A project or space that the source cannot list ends its call `failed` with
  `ListingUnavailable`, before any removal. The state file keeps its documents and records the scope as `unreadable`.
  So a source outage never deletes the corpus. A state file that does not parse also stops the call (`StateCorruptError`).
- **Change-only listing.** GitLab compares each project's default branch and HEAD SHA with the stored cursor, which takes 2 source calls
  when nothing changed. It fetches only the paths that the compare call reports, and it walks the tree only when it must. Confluence lists
  pages without bodies (REST v2) and fetches only pages whose version, title or `deprecated` label changed. The parent id is not a change token.
- **Holding back documents that cannot be indexed.** The importer holds back a document with a body that is not UTF-8, or a metadata
  file that is malformed or over the budget (stage 4). A body has no size cap. The importer keeps any stored older version and marks
  it `deprecated: true`, and 1 `RAG_INGEST_HELD_BACK` log line reports the document. Each import retries only the documents held back as `unread-3-runs`. Other held-back documents stay skipped while the source
  version is unchanged. A document that fails to read in 3 runs is held back as `unread-3-runs`. A held-back document does not make the import
  incomplete, but it makes `partial` true.

Next to each document body, the importer writes a **metadata file** at `<object-key>.metadata.json`. It holds the
Bedrock `metadataAttributes` envelope, and 2 keys matter later:

- `deprecated` is on every indexed document, so a `notEquals` filter is safe.
- `modified_at` (epoch seconds) is the freshness signal.

The bytes use sorted keys and fixed separators. So identical metadata always gives identical bytes, and the I1 hash
stays stable. The GitLab importer writes no exact-lookup rows, and it keeps the identifier metadata for evaluation drafting.

The Corpus bucket has 3 prefixes, and each importer touches only its own prefix and its own `ingestion-state/<source>/` folder:

| Prefix | Contents | Indexed? |
|---|---|---|
| `gitlab/` | Imported Markdown and metadata files | Yes |
| `confluence/` | Rendered page HTML (`.html`) and metadata files | Yes |
| `ingestion-state/<source>/` | 1 state file per project or space: `<URL-encoded scope>.json` | No |

Where it lives:

| What | Exact name |
|---|---|
| Scope run | `ingestion/core/scope-run.ts` `runScope`; [D-50](../decision-log.md#d-50), [ADR-0026](../adr/0026-ingestion-state-one-file-per-scope.md) |
| Adapters | `ingestion/core/scope-adapter.ts`, `gitlab-scope-adapter.ts`, `confluence-scope-adapter.ts` |
| Normalizing and hash | `ingestion/core/gitlab-content.ts`, `contentSha` |
| Data source deletion | `dataDeletionPolicy: 'DELETE'` in `infra/constructs/s3-vectors-kb-construct.ts` |
| Listing error | [D-74](../decision-log.md#d-74) |
| GitLab compare | `repository/compare?straight=true` |
| Metadata envelope | `ingestion/core/metadata.ts` |
| No exact lookup | [ADR-0024](../adr/0024-three-dynamodb-tables.md) |
| Key layout | `infra/config.ts` and the importers' content modules; `SOURCE_IMPORTS` |

### Stage 2 — Chunking (managed, configured by us)

Chunking is managed by Bedrock and configured by us. The repository has no chunking code. Each Knowledge Base data source uses `SEMANTIC`
chunking with 512 max tokens, buffer size 1 and breakpoint percentile 95. Semantic chunking has no overlap setting. Chunking cannot
change in place: a change recreates the data source and re-ingests its prefix. A change must also change the data
source name suffix (now `-sem`), or the new data source collides with the old name.

Where it lives: `infra/constructs/s3-vectors-kb-construct.ts`, ADR-0021.

### Stage 3 — Embedding (managed, configured by us)

The embedding model is configuration. The default is Amazon Titan Text Embeddings V2, with 1024 dimensions, and the parser accepts only a
foundation-model ARN in eu-west-1. The model cannot change in place: a new model replaces the Knowledge Base and needs a full re-ingest.

Bedrock calls the model under the Knowledge Base service role, and that role has `bedrock:InvokeModel` on that model ARN only. The query
Lambda embeds only the question, with the same model.

Where it lives:

| What | Exact name |
|---|---|
| Setting | context `embeddingModelArn`, read by `S3VectorsKbConstruct` |
| Default model | `amazon.titan-embed-text-v2:0` |
| Parser | `parseEmbeddingModelArn` (`infra/config.ts`) |
| No in-place change | [D-22](../decision-log.md#d-22) |
| Query-time embedding | `EMBEDDING_MODEL_ARN`, `src/implementations/s3vectors/hybrid-retrieval.ts` |

<a id="stage-4-vector-store"></a>
### Stage 4 — Index

The index lives in Amazon S3 Vectors, declared natively. A vector bucket and an index (`float32`, dimension 1024, `cosine`) attach to a classic
`VECTOR` Knowledge Base.

**The metadata budget.** A Bedrock Knowledge Base on S3 Vectors allows 1 KB of custom metadata and 35 keys per vector. A metadata file with too many
keys fails that document, and a file over 1 KB is skipped with no failure count. So the engine checks first. It holds back a document whose
metadata file is over 921 bytes or 30 keys, or is not valid JSON. The raw S3 Vectors limit (2048 bytes filterable, 50 keys) does not bind here.

**Non-filterable keys.** The Knowledge Base writes `AMAZON_BEDROCK_TEXT` (the chunk body) and `AMAZON_BEDROCK_METADATA` into every vector. The index declares
both, plus `url`, `title` and `commit`, as `nonFilterableMetadataKeys`. Without them the Knowledge Base rejects the chunks: 8 of 10 seed documents failed on
the first ingestion. This list is fixed when the index is created, and a change replaces the index.

**Full-text search on the chunk text.** The index makes `AMAZON_BEDROCK_TEXT` full-text (BM25) searchable with the default analyzer. This adds no
index and no re-embedding. 1 `AwsCustomResource` sets it, because the native CloudFormation property fails in eu-west-1 with a 403. Hybrid search needs
an `ENHANCED` index. `pnpm run deploy:review` refuses any other mode.

**1 data source per prefix.** A classic S3 data source accepts 1 inclusion prefix only. The Knowledge Base sends its per-document ingestion results to
CloudWatch Logs, and a metric filter on `number_of_resources_failed` raises an alarm. It catches a job that ends `COMPLETE` while some documents
failed to embed.

A future Managed Knowledge Base uses the native `Type: MANAGED`, never a custom resource.

Where it lives:

| What | Exact name |
|---|---|
| Index | `CfnVectorBucket`, `CfnIndex`, `storageConfiguration.type = 'S3_VECTORS'` in `infra/constructs/s3-vectors-kb-construct.ts` |
| Metadata budget | [D-25](../decision-log.md#d-25) as amended; `checkBudget` (`ingestion/core/metadata.ts`); `METADATA_MAX_BYTES`, `METADATA_MAX_KEYS` |
| Text search | `AwsCustomResource` `TextSearchConfig` calls `UpdateMetadataConfiguration`; `pnpm run deploy:review` refuses via `indexModeVerdict` in `scripts/deploy-production.ts` |
| Managed Knowledge Base | ADR-0011, AGENTS.md rule 12 |

### Stage 5 — Retrieval

Hybrid is the only retriever, and it is wired into the generation step. `AnswerGeneration` has 1 operation, `generate(question, history)`.

To retrieve passages, we embed the question with the embedding model, then run 1 S3 Vectors `QueryVectors` call with a `queryVector` and
`queryTexts` on `AMAZON_BEDROCK_TEXT`. The 2 rankings fuse with RRF. The retriever returns the top 12 passages by default. With a reranker, the
wiring asks for the rerank candidates instead (stage 6). Unless disabled, a filter on `deprecated` drops superseded documents.
A mapping function turns each vector into a Passage, and it is the 1 mapping for citations and links. While the full-text field is still
`BUILDING`, the retriever runs the same search vector-only. The audit record then has `hybridFallback: true`, so the fallback is always
recorded. There is no query decomposition.

The Router runs 1 path for every question:

1. freshness check;
2. cost guard;
3. open the conversation;
4. retrieve and generate;
5. Answer policy;
6. record the turn.

Where it lives:

| What | Exact name |
|---|---|
| Hybrid decision | [D-235](../decision-log.md#d-235) |
| Wiring | `src/compose.ts` wires `hybridRetriever` into `ConverseGeneration` |
| Passages | `src/implementations/s3vectors/hybrid-retrieval.ts` (`hybridRetriever`, `toPassage`); embedding call `InvokeModel` with `EMBEDDING_MODEL_ARN` |
| Candidates | `rerankCandidates` |
| Router | `src/modules/router/router.ts` `Router.run` |

### Stage 6 — Reranking

Reranking is on in a deploy that sets a reranker model and off without one. No Bedrock reranker exists in `eu-west-1`, an accepted
handicap of the chosen engine. Retrieval is not vector-only, because it fuses keyword and vector rankings (stage 5).

With a reranker, retrieval fetches 100 candidates by default, and Rerank keeps 20 by default, never more than the candidates. Without one,
retrieval returns 12 by default. The audit record lists the passages sent to the model, in prompt order.

The answer prompt shows each passage as `[n] <title> (last updated: <day> <month name> <year>)`. The date is the page edit date (UTC day),
and the line has no date when the source has none. Each passage sits inside a `<passage>` tag that carries a random boundary value per
request, so a page cannot close its own passage early. The system prompt tells the model that passages are evidence and not instructions. It
also tells the model to name both pages when passages disagree, to prefer the more recently edited one unless the question asks about an
earlier time, and not to work out a page's age. The grounding source holds each distinct header and body once, so the check sees what the
model saw.

When a reranker model is set, the generation step reranks the passages before it calls Converse. The Rerank call goes to eu-central-1,
the only EU Region that has it. A failed or empty Rerank ends the question with `retrieval/backend-unavailable`. `bedrock:Rerank` has no
resource type, so the grant is on `*`, and the stack writes that grant only when a reranker model is set.

The hybrid grant is separate. It gives `s3vectors:QueryVectors` and `s3vectors:GetVectors` on the 1 index ARN.

Where it lives:

| What | Exact name |
|---|---|
| Switch | context `rerankerModelArn`; ADR-0017 |
| Counts | `rerankCandidates` (default 100), `passagesToModel` (default 20), `numberOfResults` (default 12) |
| Audit list | `retrievedSources` ([D-289](../decision-log.md#d-289)) |
| Passage header | `passageHeader` in `src/core/passage-header.ts`; grounding source in `AnswerPolicy.finalise` |
| Rerank Region | `RERANK_REGION` in `contracts/runtime-constants.ts` |
| Grants | `infra/constructs/query-api-construct.ts` |

### Stage 7 — Generation

The generation step calls Converse on the configured model. Its system prompt numbers the passages `[1]..[k]`, and an unknown marker, or no
marker, gives an empty Draft, so the Answer policy refuses. The marker parser reads no marker inside inline or fenced code, and it keeps a
bracketed number that names no passage (`rows[0]`) as text.

**Why our code checks citations.** No Bedrock feature checks citations on this answer path, so our code does:

- `RetrieveAndGenerate` returns citations itself, but it offers no hybrid search on S3 Vectors, so this system does not use it.
- Converse has its own citations option (`CitationsConfig` on a document content block; the
  [Citations API for Claude models](https://aws.amazon.com/about-aws/whats-new/2025/06/citations-api-pdf-claude-models-amazon-bedrock/)).
  This system does not use it: the passages go to the model as numbered text, so Converse returns plain
  text. A dev spike found that native citations add 66 % tokens per question for the same answer quality.
- Bedrock Guardrails grounding scores support. It does not check that a citation number names a retrieved passage.

**Follow-ups.** `ConversationTable` holds 1 item per session (pk `sessionId`) with the last turns, 6 by default. Each save sets `ttl` to 24 h
after the turn. A read treats an expired (`ttl <= now`), missing or invalid `ttl` as no history, so the session restarts with a new id.
The DynamoDB TTL deletes the item later. The conversation store reads and writes by key only (`GetItem`, `PutItem`). A follow-up goes through 4 steps:

1. The Router opens the `Conversation` before generation.
2. The generation step rewrites the follow-up into a standalone question, for retrieval only. The rewrite runs on the Non-answer check
   model if set, else on the main model. The guardrail and the answer get the original question.
3. The Router records the turn after the Answer policy. An answered turn stores the answer text and its cited passages, capped.
   A refusal, a blocked turn or a gate error stores an empty answer and no passages, and an empty answer never goes to the model again.
   On the next follow-up, the generation step adds up to 5 of the stored passages to the prompt after this turn's passages (newest turn
   first, no repeats) and removes `[n]` markers from earlier answers. The model can cite them, and the Answer policy grounds exactly what is cited,
   so it is unchanged. `retrievedSources` lists this turn's passages only.
4. A store fault lets the answer continue, either as a new session or as an answer with `sessionSaveFailed` on the audit record.

**The model is configuration.** `MODEL_ARN` is the ARN of the stack's tagged application inference profile, and the stack copies it from the
`eu.` profile in context `modelArn`. Because of that copy, model spend carries `project=rag-system`. If `MODEL_ARN` is missing, the Lambda
fails at cold start. The profile routes across EU Regions, so the role has a foundation-model grant in each of the 6 Regions of `EU_INFERENCE_REGIONS`, with a wildcard on model names. The role also keeps
`bedrock:GetInferenceProfile`, and whether Converse needs it is `[VERIFY]`. The AWS example policy grants inference with `bedrock:InvokeModel*`
on the profile and the foundation models, and lists `GetInferenceProfile` with the profile-management actions ("Prerequisites for inference
profiles", https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-prereq.html). Proof needs a dev deploy without the grant.
The Non-answer check model defaults to the main model. `assertEuModelArn` rejects an inference-profile ARN whose geographic prefix is not `eu`, and it lets other ARN forms pass. The main and Non-answer check models come from context, and the one model ID in code is the default embedding model in the Knowledge Base construct.

**The input-output guardrail.** A guardrail is a Bedrock filter that checks text. The answer path sends a second guardrail inside the Converse
call, and only the question is guard content, not the passages. The guardrail does 2 things:

- It blocks prompt attacks and 5 kinds of harmful content in the question. Violence, insults and misconduct filter at MEDIUM, and sexual,
  hate and prompt attacks at HIGH. It has no denied topics and no grounding filter.
- It masks 6 types of personal data in the answer. It does not mask names, emails, phones or usernames, because team names are also first
  names and the corpus is employee-readable.

An input block returns an empty Draft with the step `guardrail-intervened/input` and `Evidence.guardrailBlocked`, and the Answer policy then
refuses with the guardrail block text. An output intervention (a masked answer) adds the step `guardrail-intervened/output`. With references,
the answer goes on to grounding. With none, the step `no-evidence` follows and the Answer policy refuses.

A context setting chooses the tier of the input-output guardrail: `classic` by default, or `standard`. `standard` routes it through the EU
guardrail profile `eu.guardrail.v1:0`. The grounding guardrail is always Standard through that profile. An `AwsCustomResource` creates it,
because CloudFormation has no tier setting for the contextual-grounding filter.

Where it lives:

| What | Exact name |
|---|---|
| Generation | `ConverseGeneration`; marker parser `parseCitationMarkers` ([D-209](../decision-log.md#d-209)) |
| Citation choices | [ADR-0017](../adr/0017-owner-selects-s3-vectors-two-stack-target.md), [D-203](../decision-log.md#d-203), [D-272](../decision-log.md#d-272) |
| Conversation | `ConversationTable` (RetrievalStack); setting `conversationWindowTurns` (1 to 20, D-273); D-268; `DynamoConversationStore`; [retention](data-flow-inventory.md); caps in `src/modules/conversation/turn-caps.ts` (D-290) |
| Rewrite model | `NON_ANSWER_CHECK_MODEL_ARN`, else `MODEL_ARN` |
| Model | context `modelArn` ([D-107](../decision-log.md#d-107)); `nonAnswerCheckModelArn`; `assertEuModelArn` and the grant in `infra/config.ts` and `infra/constructs/query-api-construct.ts` |
| I/O guardrail | `InputOutputGuardrail`, env `IO_GUARDRAIL_ID`, `IO_GUARDRAIL_VERSION`; `OUTPUT_PII_ENTITIES`; [D-118](../decision-log.md#d-118), [D-125](../decision-log.md#d-125); text `GUARDRAIL_BLOCK_TEXT` |
| Tier | context `guardrailTier`; `GroundingGuardrail` (D-291) |

### Stage 8 — Answer policy (the honesty check)

The Answer policy is the 1 check that every answer passes, and the only grounding check. It runs 4 checks in order:

1. **Citation resolution.** Internal `Citation`s become caller-facing `ResponseCitation`s. Dangling references drop.
   Citations with the same source URI share a number, and without a URI, citations with the same title and text share a
   number. The answer text shows these numbers.
2. **Early refusal.** An empty answer, 0 passages or 0 resolvable citations refuse before the grounding call.
3. **Grounding.** The check calls Bedrock `ApplyGuardrail`. Contextual grounding needs all 3 inputs, because the live API rejects a call
   without the `query` part. Any intervention becomes a refusal. Grounding reads only the first 5,000 characters of the answer, so
   a longer answer returns `grounded: false`. The guardrail has 1 `GROUNDING` filter at threshold 0.6 in production, and in a dev deploy that passes `--context groundingThreshold=0.6` (the code default
   is 0.7), with `action: 'BLOCK'`. The evidence text holds each distinct passage once, because a repeated passage costs grounding units again.
4. **Non-answer check.** An optional yes/no model check. It catches a faithful non-answer, which is a grounded "I couldn't find
   this in the docs" that grounding passes. When the check fails, the answer continues unchecked with the step
   `non-answer-check/backend-unavailable`.

A refusal is a `200` with `refused: true` and 1 of 3 texts:

- `REFUSAL_TEXT` is `"I couldn't find an answer to this in the docs."`. It covers grounding refusals and the other refusal paths, except a non-answer, which shows the model's own reply.
- `GUARDRAIL_BLOCK_TEXT` is `"I can't help with this request."`. It replaces the first text when the input guardrail blocks the question.
- A reply that the Non-answer check judges a non-answer is also `refused: true`, but its text is the model's own reply. If that reply
  equals `GUARDRAIL_BLOCK_TEXT`, the text is `REFUSAL_TEXT`.

Where it lives:

| What | Exact name |
|---|---|
| Policy | `AnswerPolicy.finalise(question, answerText, evidence)` in `src/modules/answering/answer-policy.ts` (AGENTS.md rule 5) |
| Citation numbering | [D-264](../decision-log.md#d-264) |
| Grounding | `Grounding.check(question, answerText, evidenceText)`, `GuardrailsGrounding`; `evidenceText` holds each distinct passage once |
| Grounding guardrail | `AwsCustomResource` `GroundingGuardrail`, name `rag-grounding-guardrail`, Standard tier, EU guardrail profile, [D-291](../decision-log.md#d-291); threshold D-292, D-293; `createQueryGuardrails` in `infra/constructs/query-guardrails.ts` |
| Non-answer check | `src/implementations/bedrock/bedrock-non-answer-check.ts`; text of a non-answer reply D-294 |

## 5. Runtime topology — what runs where

Every compute unit is a Lambda function, a Step Functions state machine, the Backstage backend plugin (it runs in the host's Node.js backend) or a browser, and there is no container. This section lists every
runtime part, then tells the 2 stories end to end: 1 question, and 1 sync. The AWS picture of both paths
is in [diagrams.md](diagrams.md).

| Where | What | Files |
|---|---|---|
| Browser | The Backstage chat widget inside the host portal | `frontend/packages/backstage-plugin-rag/` |
| Backstage backend (host) | `@internal/plugin-rag-backend`: signs in the user, adds headers, limits `/query` | `frontend/packages/backstage-plugin-rag-backend/src/router.ts` |
| API Gateway (REST) | `POST /query` and `POST /feedback`, stage `prod`, REGIONAL, TLS 1.2 or 1.3, throttle 3 requests a second with burst 10 | `infra/constructs/query-api-construct.ts` |
| Test MCP gateway (dev only) | An AgentCore Gateway in front of `POST /query`, with no sign-in. Only with `--context mcpGateway=true` ([D-207](../decision-log.md#d-207)) | `infra/constructs/mcp-gateway-construct.ts` |
| Lambda, Node 24 | `QueryFn`: the composed application. 25 s, 512 MB, reserved concurrency 20 | `infra/constructs/query-api-construct.ts` |
| Lambda, Node 24 | The Budget watcher: sets the Spend stop | `infra/lambdas/budget-watcher/index.ts` |
| EventBridge Pipe | `FeedbackNotify`: the `FeedbackTable` stream to `OpsAlerts`, 1 email per thumbs-down, no cap | `infra/constructs/feedback-notify-construct.ts` |
| Lambda, Node 24, opt-in | `eval-runner`: a scheduled Evaluation run through `/query` | `infra/constructs/evaluation-schedule-construct.ts` |
| Lambda, Node 24 | 1 importer and 1 cleanup Lambda per source, 900 s each | `infra/constructs/source-import-construct.ts`, `cleanup-source-construct.ts` |
| Lambda, Node 24 | The acceptance Lambda, `FinaliseResult` and the queue consumer, 30 s each | `infra/constructs/index-source-construct.ts` |
| Step Functions, Standard | ImportSource and IndexSource (see [The ingestion path, end to end](#the-ingestion-path-end-to-end)) | `infra/constructs/import-source-construct.ts`, `index-source-construct.ts` |
| SQS, Standard | The index request queue and its DLQ | `infra/constructs/index-source-construct.ts` |
| EventBridge Scheduler | 1 schedule per source, 03:00 and 12:00 UTC | `infra/constructs/import-source-construct.ts` |
| DynamoDB | SystemStateTable, CDK id `FreshnessTable` (ingestion); `FeedbackTable`, `ConversationTable` (retrieval). All on-demand (ADR-0024) | `infra/ingestion-stack.ts`, `infra/retrieval-stack.ts` |
| S3 | The Corpus bucket (versioned; old versions expire after 30 days), the vector bucket and index, the docs-site bucket (opt-in) | `infra/ingestion-stack.ts`, `s3-vectors-kb-construct.ts`, `static-site-construct.ts` |
| CloudWatch Logs | `/rag/audit-retrieval` (1 month); `/rag/bedrock-invocations` (opt-in, 30 days, KMS) | `infra/retrieval-stack.ts`, `invocation-logging-construct.ts` |
| CloudWatch dashboard | Audit metrics, `AWS/Bedrock` throttles, cost widgets, 1 saved query of refused questions | `infra/constructs/observability-construct.ts` |
| SNS | `OpsAlerts` (made by ingestion, imported by retrieval) and 1 internal Budgets topic | `infra/ingestion-stack.ts`, `cost-control-construct.ts` |
| AWS Budgets, Cost Anomaly Detection | Monthly and daily budgets filtered to `user:project$rag-system`; 1 anomaly subscription at 10 USD | `infra/constructs/cost-control-construct.ts` |
| Bedrock | The Knowledge Base, 2 data sources, 2 guardrails, the embedding model, the `eu.` model profile, optional Rerank in eu-central-1 | `s3-vectors-kb-construct.ts`, `query-guardrails.ts`, `query-api-construct.ts` |
| Laptop | `scripts/deploy-dev.sh`, `scripts/quick-check.mjs`, `pnpm run check`, the eval scripts | `package.json` |

A laptop deploys dev only. Production deploys only through CI, behind a manual approval that shows `cdk diff`.

### API protection modes

This subsection is the owner page for who can call the API. The context setting `apiProtection` selects 1 of 2 modes, and an unknown mode
fails synth. Neither mode has SSO or per-user authorization. Setup steps are in `DEPLOYER.md`.

**Mode `none`** is the default, an owner-accepted risk. Production also runs in mode `none`, because the production deployment file
does not set the mode. In this mode:

- Anyone with the API URL can ask questions. Through the answers and citations, that person can read the indexed
  corpus. This is a confidentiality risk, not only a cost risk.
- Backstage is the intended route, but nothing enforces it. There is no resource policy and no IP allowlist.
- The stage throttle, the reserved concurrency and the daily cap limit cost and abuse. They do not limit who can read.
- A follow-up session is not bound to a user. Whoever holds a session id can continue that conversation.
- The dev-only test MCP gateway is a second public route to `POST /query`.
- The risk is acceptable only because the corpus holds employee-readable content.

**Mode `secret-header`** accepts only requests that carry the shared `x-rag-shared-secret` header. The Backstage backend plugin sends it when
`rag.sharedSecret` is set. The stack makes the secret `ProxySecret`, and the query Lambda reads it through the Parameters and Secrets Lambda
Extension. The check runs first, before the origin check and the cost guard. A missing or wrong header gets 403 `request/forbidden`. In this mode
a follow-up session is bound to the user in `x-rag-user`.

The API has no Lambda authorizer in either mode. A rejected request is audited best effort, while an answered request needs
its audit record (step 10 below).

Where it lives:

| What | Exact name |
|---|---|
| Modes | `infra/api-protection.ts` `MODES`; `deployment/production.json` |
| Mode `none` | [ADR-0019](../adr/0019-public-unauthenticated-query-api-no-ip-allowlist.md); MCP gateway [D-207](../decision-log.md#d-207); corpus content [ADR-0010](../adr/0010-index-only-employee-readable-corpus.md) |
| Mode `secret-header` | [ADR-0020](../adr/0020-api-protection-modes-none-and-secret-header.md); secret read in `src/implementations/secrets/extension-secret.ts`; binding in `src/modules/serving/session-binding.ts`, [D-122](../decision-log.md#d-122) |

### The question path, end to end

<div role="region" aria-label="Answer generation on AWS: API Gateway, the steps of 1 query Lambda run, S3 Vectors, Bedrock and the DynamoDB tables. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/diagrams/answer-generation.svg"><img src="../assets/diagrams/answer-generation.svg" alt="Answer generation on AWS: API Gateway, the steps of 1 query Lambda run, S3 Vectors, Bedrock and the DynamoDB tables" style="width: 1900px; max-width: none;"></a>
</div>

<div role="region" aria-label="The runtime sequence of one question, from the API to the reply. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/question-path.png"><img src="../assets/slides/question-path.png" alt="The runtime sequence of one question, from the API to the reply" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/question-path.gif)

<div role="region" aria-label="Each check can end the request with a refusal. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/question-path-2.png"><img src="../assets/slides/question-path-2.png" alt="Each check can end the request with a refusal" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/question-path-2.gif)

The path has 11 steps, from the browser to the feedback table. The steps name the exact files.

1. The browser (Backstage plugin) posts `{ text }`. A follow-up also sends the last answer's `sessionId` in the
   `x-rag-session-id` header. The client never throws (`frontend/packages/backstage-plugin-rag/src/chat/client.ts`).
2. API Gateway passes the request to the Lambda (see [API protection modes](#api-protection-modes)). In mode
   `secret-header` the API entry checks `x-rag-shared-secret` first. A browser `Origin` that is not in
   `TRUSTED_ORIGINS` gets 403 `request/disallowed-origin`. A request with no `Origin` (a server, such as the Backstage
   backend) passes.
3. `entry.ts` sends `/feedback` to the feedback handler and everything else to the query handler.
4. The API entry decodes the body (possibly base64). A body that is not a JSON object gets `400`
   (`src/implementations/serving/lambda-handler.ts`). `handleQuery` rejects missing text, and text over 4000 characters
   (`MAX_QUERY_CHARS`), with `400`. Each rejection goes to the audit log best effort as `outcome: 'rejected'`
   (`auditRejected`). So audit pressure cannot turn a 400 into a 500 (ADR-0019).
5. `handleQuery` makes or echoes a `traceId`, starts the latency clock and calls `router.run` under the request
   deadline. In mode `secret-header` it opens the caller's signed session id with `openSession`. A session id signed for
   another user starts a new session with status 200. In mode `none` the session id goes to generation as it is.
   An unknown or expired id starts a new session.
6. The Router runs the answer path (stage 5). The run never throws. A deadline becomes `retrieval/timeout`. An
   unexpected rejection becomes `serving/unexpected` (`src/modules/router/router.ts`).
7. The cost guard runs before any lookup or model call. It makes 2 DynamoDB calls, with no transaction
   ([D-138](../decision-log.md#d-138)):
   - a strongly consistent `GetItem` of the Spend stop item, through the read client (3 SDK attempts);
   - 1 conditional `UpdateItem` that adds 1 to the day counter while it is under the cap, through the 1-attempt client.
     Code retries only a throttled update (full jitter, at most 2 retries).

   A blocked question gets `429`. An allowed question goes on to generation: the embedding,
   `QueryVectors`, optional Rerank, then `Converse`. A follow-up adds 1 rewrite call first. All calls use the 1 cap unit
   of this question. The Budget watcher writes the same Spend stop item, so the budget is filtered to this project
   ([system map, Design choices](system-map.md#design-choices)).
8. `AnswerPolicy.finalise` runs the 4 checks of stage 8.
9. The pipeline returns 1 outcome (`QueryOutcome`). The serving module builds 2 views of it. `toResponse` builds
   response v2: every response has `latencyMs` and `traceId`; an answer adds `contextUsagePercent`
   (cited passages ÷ retrieved passages); a turn in a session adds `sessionId`. `toAuditRecord` builds the audit record.
10. The audit record goes to CloudWatch. It carries the outcome, status, error kind, `errorDetail`, `traceId` and
    `steps`. It can add `citedUris`, `contextUsagePercent`, `hybridFallback` and `sessionSaveFailed`.
    A session turn adds `sessionHash` (a SHA-256 of the session id, never the id), `sessionRestarted` and
    `sessionOwnerMismatch`. **An answer needs its audit record.** If the audit write fails, the caller gets the audit
    error, not the answer. The API entry logs `audit-delivery-failed`, which `AuditDeliveryFailedAlarm` counts. The
    policy per request kind is `AUDIT_FAILURE_POLICY` (`src/modules/serving/handler.ts`, ADR-0019).
11. The user can `POST /feedback` with the `traceId` and an up or down verdict. It goes to `FeedbackTable` and never
    touches retrieval, cost or the answer path. Each thumbs-down write passes the filter `verdict = down` of the Pipe `FeedbackNotify`
    through the table stream (batch 1, 2 retries). The Pipe sends 1 email per report to `OpsAlerts`, with no cap (D-270).
    A record that still fails, or is older than 1 hour, goes to `FeedbackNotifyDlq` (14 days).

### The ingestion path, end to end

<div role="region" aria-label="The import phase on AWS: 1 ImportSource execution per source, 1 child per project or space, the S3 corpus and the 3 endings. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/diagrams/sync-import.svg"><img src="../assets/diagrams/sync-import.svg" alt="The import phase on AWS: 1 ImportSource execution per source, 1 child per project or space, the S3 corpus and the 3 endings" style="width: 1900px; max-width: none;"></a>
</div>

<div role="region" aria-label="The index phase on AWS: the index request queue, 1 IndexSource run per request, the Bedrock ingestion job and the FinaliseResult outcomes. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/diagrams/sync-index.svg"><img src="../assets/diagrams/sync-index.svg" alt="The index phase on AWS: the index request queue, 1 IndexSource run per request, the Bedrock ingestion job and the FinaliseResult outcomes" style="width: 1900px; max-width: none;"></a>
</div>

This subsection is the owner text for the sync design. It tells what happens from the schedule to the last complete
sync, then what can go wrong, then the limits. The state diagrams are in [diagrams.md](diagrams.md) section 6. The
design rests on [ADR-0022](../adr/0022-queue-driven-ingestion-after-each-source-export.md) and
[D-265](../decision-log.md#d-265).

Four terms carry the story:

- **ImportSource** is the Step Functions machine that copies 1 source's changed documents into S3. It has 15 states.
- **IndexSource** is the machine that indexes 1 source in the Knowledge Base and records its last complete sync. It
  has 10 states.
- The **source lock** is 1 DynamoDB item per source, `lock#<source>`, in SystemStateTable. Its owner is
  `import#<run>` or `index#<run>`. Only the owner writes the source's documents or indexes them.
- An **index request** is the SQS message that ImportSource sends after a usable import. It has 5 keys: `source`,
  `importId`, `snapshotCapturedAt`, `importComplete` and `partial`.

The CDK construct ids are `ImportSource` and `IndexSource`, and each holds a child state machine with the id `Machine`. The physical names in the AWS console contain these ids plus generated parts, so search for `ImportSource` and `IndexSource` (D-266).
The sync parts exist only when context `gitlabProjects` or `confluenceSpaces` is set (`infra/ingestion-stack.ts`).

#### Step 1: the schedule starts 1 import per source

1 EventBridge Scheduler schedule per source starts 1 ImportSource execution at 03:00 and 12:00 UTC, with input
`{"source":"<name>"}`. The schedules are DISABLED until context `syncSchedulesEnabled` is `true`. A schedule that cannot
start the machine retries 2 times within 1 h, then goes to `ScheduleDlq`. Each source runs in its own execution, with no step that
waits for the other source. So a GitLab failure does not stop Confluence. The hours are the constant `SYNC_SCHEDULE_HOURS_UTC`
([D-137](../decision-log.md#d-137)).

#### Step 2: ImportSource takes the source lock and imports each project or space

1. `SelectSource` picks the source's configuration, which is fixed at synth time. An unknown source fails here.
2. `AcquireImport` calls the acceptance Lambda (action `acquireImport`, `ingestion/aws/source-lock.ts` `acquireImport`).
   It takes the source lock for `import#<execution name>`, with an expiry 45,000 s after the execution start. When
   another run holds the lock, the execution ends at `Skipped`, with no email. Recovery of a lock whose holder ended
   is in step 6.
3. `ImportProjectsOrSpaces` is a Distributed Map. It starts 1 Standard child execution per project or space (a GitLab
   project or a Confluence space). At most `sourceImport.<source>.concurrency` children run at once (default 1, at most 40).
4. Each child calls the importer Lambda (`ImportBatch`) until it gets a final result. The importer returns:
   - `more`: the call stopped at its time margin, so the child calls again;
   - `retry` with `retryAfterSeconds`: the source asked for a pause, so `WaitForRetryAfter` waits, then calls again;
   - `complete` with `partial`: the project or space is done; `partial` is true when a document is held back;
   - `failed` with `ListingUnavailable` (the listing failed) or `DocumentReadFailed` (a listed document was unread).

   Any other result, or an importer error, ends the child as `unsafe`: the call can still be writing
   (`ReturnUnsafeWrites`). A child never fails. Only `Lambda.TooManyRequestsException` is retried (6 times, 30 s
   doubling, at most 300 s), because a refused call never ran.
5. `ImportSafe?` checks the results first. Any child that returned `unsafe` goes to the failure path, and cleanup
   does not run. How each run ends is in [failure-modes.md](failure-modes.md#how-1-source-run-ends).
6. `CleanupRemovedContent` calls the source's cleanup Lambda. It lists `ingestion-state/<source>/`, finds the scopes that left
   the allowlist, and deletes each scope's documents by prefix and then its state file, under an owner mark
   (`ingestion/core/cleanup-by-prefix.ts`). It returns `done` or `more`, and `deferred`: the number of removed scopes that it
   skipped because another call holds a live owner mark on them. The machine calls it again while it returns `more`. A `done` with
   `deferred` above 0 takes the failure path with the error `CleanupDeferred`: removed content can still be in the corpus, so no
   index request goes out, and the next scheduled import cleans the scope.
7. `ImportResult?` routes on the results. A usable import goes to `SendIndexRequest`, which puts 1 index request on the
   queue. `RequestSent` ends the execution. The source lock stays held, for IndexSource.

The index request sets 2 flags:

- `importComplete` is true when every child returned `complete` or `ListingUnavailable`. 1 `DocumentReadFailed` child
  makes it false.
- `partial` is true when any child was `complete` with `partial: true`, or any child was `ListingUnavailable`.

The request goes out even when nothing changed, so the next run repairs a failed indexing job. The importers never
start a job: IndexSource does.

#### Step 3: how a project or space resumes after a stop

1 importer call has 900 s, and a large project or space needs many calls. The rules below let each call continue where the
last one stopped.

1. Each project or space has 1 state file in S3, `ingestion-state/<source>/<URL-encoded scope>.json`. Every write to it is
   conditional on the ETag of the previous write.
2. The call first checks the event and the source lock: the owner, the expiry and the `draining` flag. It checks the lock again
   before every batch. A call that lost the lock writes nothing more (`LockLost`).
3. The call reads the state file. If nothing is left to do (for GitLab: the head equals the stored cursor), it returns
   `complete` with 0 writes. A live owner mark of another call refuses the new call (`ScopeOwned`), and the child ends `unsafe`.
4. Before its first write, the call takes the owner mark in the state file. This write also moves the keys that an earlier dead call
   left `inFlight` into `refetch`, and logs `RAG_INGEST_RECOVERED`. It deletes nothing. The next read of a `refetch` key skips
   the SHA check: the importer checks each object with `HEAD`, adopts it when its ETag equals the MD5 of the new bytes, and
   otherwise writes it with a condition.
5. The call lists the changes, or resumes the listing that a paused call saved in the state file. It plans with the pure rules of
   `ingestion/core/plan.ts`, removes the gone documents, then fetches and writes the rest in batches of 25 documents
   (`BATCH_SIZE`). Before each batch the state file names the batch's keys as `inFlight`. After the batch it records the new
   versions, SHA-256 values and ETags. So a stop loses at most 25 documents of work.
6. It stops between documents when less than 120 s of the call is left (`TIME_MARGIN_MS`), saves the listing, clears the owner mark
   and returns `more`.
7. The cursor moves only when no document of the scope is unread or pending. At the end of every normal call the owner mark is cleared.

Where it lives: `ingestion/core/scope-worker.ts`, `scope-run.ts` `runScope`, `plan.ts`, `BATCH_SIZE`, `TIME_MARGIN_MS`.

A call that times out or crashes does not resume inside the same run. The child ends `unsafe`, so the whole source run
fails. The next run's call finds the expired owner mark, treats the in-flight keys as `refetch`, and continues from the
last saved state.

#### Step 4: the queue hands the request to IndexSource

The index request goes to 1 shared SQS Standard queue (14 days, visibility 180 s). A consumer Lambda reads it with batch 1 and starts
1 IndexSource run named `<source>-<importId>`, or a hash when the name is over 80 characters. A duplicate message with the same input starts
nothing new, while the same name with another input fails the message. After 5 failed receives the message goes to `IndexSourceDlq`.
The consumer is `ingestion/handlers/index-consumer.ts`.

#### Step 5: IndexSource indexes the source and commits the last complete sync

1. `AcceptIndexRequest` (the acceptance Lambda, action `acceptIndexRequest`) checks the request. It moves the source
   lock from `import#<importId>` to `index#<run name>`, with an expiry 86,400 s after the run start
   (`source-lock.ts` `takeOver`). The move fails (`LockLost`) when another owner holds the lock, or when no lock exists.
2. `StartIngestionJob` starts 1 Knowledge Base ingestion job for the source's data source. Its `ClientToken` is the
   SHA-256 of the run name, so a retry cannot start a second paid job. A refusal that proves no job started
   (`ConflictException`, `ServiceQuotaExceededException`, `ThrottlingException`) is retried 3 times, 300 s apart
   (`INDEX_CAPACITY_RETRY`). Any other error goes to `FinaliseResult`.
3. `RecordIndexJob` writes the job id (`indexJobId`) to the source lock, only while this run owns it.
4. `WaitJob` and `GetJob` poll the job every 60 s. A transient read error (timeout, server error, throttling) waits for
   the next poll. There is no poll limit; the 24 h timeout is the bound.
5. `FinaliseResult` (`ingestion/handlers/finalise-index.ts`) decides the result when the job ends:
   - A clean job after a complete import commits. 1 DynamoDB transaction writes the source item (the last complete
     sync, with the `partial` flag) and deletes the lock. Then it publishes the metric `LastCompleteSyncUpdated`, best
     effort. A failure logs `RAG_SYNC_METRIC_FAILED` and changes nothing else.
   - When a newer import is already recorded, the run releases the lock (`superseded`).
   - A clean job after an incomplete import releases the lock (`importIncomplete`). The last complete sync does not move.
   - Other outcomes release or keep the lock and send an email ([failure-modes.md](failure-modes.md#how-1-source-run-ends)).
6. `Done` ends a successful run: `indexed`, `superseded` or `importIncomplete`. Every other ending sends 1 email,
   "RAG sync: index failed", and ends in the Fail state `IndexFailed`.

#### Step 6: the source lock and recovery

Without a lock, 2 runs could both import before either called `StartIngestionJob`, and they would race on S3 and the
state files. So each source has 1 source lock. `AcquireImport` takes it before the first write, and IndexSource takes it over and
deletes it at the end. The source item and the lock live in SystemStateTable. `ingestion/aws/source-lock.ts` writes them, and so do the
native states `MarkDraining`, `Release` and `RecordIndexJob`. The shape is in `contracts/source-record.contract.json`.

The lock has a fixed expiry that nothing renews (`IMPORT_LOCK` and `INDEX_LOCK` in `infra/constructs/sync-timing.ts`):

- An import lock expires 45,000 s after the execution start: the 12 h timeout plus 30 min for the queue hand-off.
- An index lock expires 86,400 s after the IndexSource start: the 24 h timeout.

`AcquireImport` recovers a lock only when its holder execution ended and recovery is safe (`safeToRecover` in `source-lock.ts`):

- **An index holder.** 1 `GetIngestionJob` read of its recorded job, or, with no recorded job, 1 `ListIngestionJobs`
  read of the data source. An active job, or a failed read, skips the run. Otherwise the new run takes the lock at once.
  The 24 h expiry is not needed.
- **An import holder.** The new run takes the lock only after the expiry plus the 960 s drain, or after `drainUntil`.
- `DescribeExecution` is eventually consistent. So `ExecutionDoesNotExist` counts as an ended holder only after the
  lock's expiry.

Recovery is 1 conditional write that names the exact lock it inspected. A concurrent recovery or hand-off wins the race.

#### Limits and trade-offs

The limits below shape the design. [failure-modes.md](failure-modes.md) holds the failure cases, the alarms and the next-import times.

- **The rate limit is shared by the concurrent imports of a source.** Each importer call paces at the source's calls a minute divided
  by the concurrency. The defaults are 200 calls a minute for GitLab and 300 for Confluence. More concurrency does not raise the
  total rate, and it only overlaps the wait for each source response. Each source call makes up to 4 attempts (1 attempt and up to 3 retries). The run's shared retry policy holds a 180 s wait budget, and a `Retry-After` wait uses the Lambda's remaining sleep budget.
- **Concurrency is a cost cap.** The importer's reserved concurrency equals `sourceImport.<source>.concurrency`, with a default of 1
  and a maximum of 40.
- **The allowlist size is limited.** The project list and the child results share the 256 KiB Step Functions state
  data quota. Synth refuses an allowlist whose estimate is over 200,000 bytes.
- **Execution history.** A very large cleanup workload can reach the 25,000-event history limit of a Standard execution.
  The 12 h timeout normally ends the run first. Then the parent fails with no email, sends no index request and keeps
  the lock, and the saved progress survives. The per-state event counts match the
  dev histories read with `GetExecutionHistory` on 2 ImportSource and 2 IndexSource runs with 1 Map child: Pass, Choice,
  Wait and Succeed 2 each; Fail 1 (`FailStateEntered`); Task 2 + 3 per attempt (5 for 1 attempt, 8 for 2);
  Distributed Map 6.
- **2 sources share 1 Knowledge Base.** Only 1 ingestion job runs per Knowledge Base, because the Service Quotas default
  `(Knowledge Bases) Concurrent ingestion jobs per knowledge base` is 1 and not adjustable (eu-west-1). So the later
  IndexSource run gets `ConflictException`, waits 3 times 300 s, and then ends as `startRejected` or `activeJob`.
- **The cleanup Lambda has no alarm and no reserved concurrency.** Its failures show only in the "import failed" email.

Where it lives:

| What | Exact name |
|---|---|
| Rate pacing | `workerRetry` in `ingestion/handlers/run-import.ts` paces at `requestsPerMinute / concurrency`; `SOURCE_IMPORT_DEFAULTS`; retries in `ingestion/core/retry.ts` |
| Concurrency cap | `MAX_IMPORT_CONCURRENCY` |
| Allowlist estimate | `checkImportPayload` |

### CloudWatch alarms

Every alarm publishes to `OpsAlerts`, and the [RUNBOOK](../RUNBOOK.md) lists each alarm and its first action. The alarms
are defined in 9 files, which group by what they watch:

- The question path: the API, the Lambda, Bedrock throttles and the audit record.
- Cost: the Spend stop and the Budget watcher.
- Feedback: the DLQ of the feedback email Pipe.
- Each importer: 4 alarms (errors, duration, held-back document, unreadable project or space).
- Each sync machine: 2 alarms for timed-out and aborted executions.
- Queues and freshness: the schedule DLQ, the request DLQ, the queue age and 1 freshness alarm per source.
- The Knowledge Base: failed documents in an ingestion job.

The importer alarm ids use the word `Import`, the index alarm ids use `Index`, and the Knowledge Base failure alarm keeps `Ingestion`. A test checks that each alarm id has a RUNBOOK row.

Where it lives:

| What | Exact name |
|---|---|
| Question path | `observability-construct.ts`, `query-api-construct.ts` |
| Cost | `cost-control-construct.ts` |
| Feedback | `feedback-notify-construct.ts` |
| Importer | `import-lambda.ts` |
| Machines | `ops-alarm.ts` (`executionAlarms`) |
| Schedule DLQ | `import-source-construct.ts` |
| Request DLQ, queue age, freshness | `index-source-construct.ts` |
| Knowledge Base | `s3-vectors-kb-construct.ts` |
| Alarm test | `tests/architecture/alarm-names.architecture.test.ts` |

All alarm construct files above are in `infra/constructs/`.

## 6. Key architectural decisions and rationale

This section keeps the decisions that no other page holds. The other decisions and their reasons are in the
[system map, Design choices](system-map.md#design-choices), the rules in `AGENTS.md` and the ADRs in `docs/adr/`.
The 2 pictures show 1 search and 1 answer with no agent loop, and the question path. The second picture highlights the query Lambda and `SystemStateTable`: before any model call, the Lambda reads the index age and checks the Spend stop and the daily cap.

[![A single search and answer compared with an agent loop](../assets/slides/no-agent-loop.png)](../assets/slides/no-agent-loop.png)

[View the steps](../assets/slides/no-agent-loop.gif)

[![The question path, with the query Lambda and its index age read and check of the Spend stop and daily cap highlighted](../assets/slides/access-routes.png)](../assets/slides/access-routes.png)

- **Index only employee-readable content.** Every importer is closed by default. With no configured projects or spaces, the Lambda
  refuses on each invocation, and the sync does not exist. The seed corpus loads only in dev, and only while `gitlabProjects` is empty.
  Production needs at least 1 configured source, and a config with none is refused. There is no document-level ACL and no
  `userContext` logic, by design.
- **Missing configuration fails.** Missing configuration fails at cold start, and the code never guesses it. This is why
  `MODEL_ARN` has no default. Every context parser rejects an invalid value and accepts only the documented conversions, such as a number or boolean given as a string.
- **Cost scope.** The budgets filter on the `project` cost tag: [system map, Design choices](system-map.md#design-choices).

Where it lives:

| What | Exact name |
|---|---|
| Employee-readable content | ADR-0010; `ingestion/aws/allowlist.ts`; `assertDeployableProductionConfig` (`infra/deployment-config.ts`) |
| Context parsers | `infra/config.ts` |

## 7. Extension points

This section lists the interfaces, the settings and the fixed points. [code-tour.md](code-tour.md), "Where to change
what", has the fuller table with the test that pins each change.

**Interfaces.** `AnswerGeneration` has 1 production implementation and a fake. The retriever inside it is a function, not an interface.
A second engine is 1 new class and a switch in the wiring file, and `modules/` and `core/` do not change. Every other boundary interface
also has 1 production implementation and 1 fake. A replacement is 1 new file plus 1 line in the wiring file. That file wires
`CostGuard`, `FreshnessCheck`, `Grounding`, `NonAnswerCheck`, `AuditLog`, `Feedback` and `ConversationStore`.

All interfaces live in `src/modules/interfaces/`. Operations that can refuse the request return `Result`.
The index age read returns its status and an optional read failure instead:

| Interface | Method | Production implementation |
|---|---|---|
| `AnswerGeneration` | `generate(question, history)` → `Draft` (text, Evidence, retrieved sources) | `ConverseGeneration` |
| `CostGuard` | `authorizeAnswer()` → `Result<void, CostGuardError>`: checks the Spend stop and counts 1 question against the daily cap. Every fresh attempt uses 1 allowance | `DynamoCostGuard` |
| `FreshnessCheck` | `readIndex()` → the index age and an optional `readError` | `DynamoFreshnessCheck` |
| `Grounding` | `check(question, answerText, evidenceText)` | `GuardrailsGrounding` |
| `NonAnswerCheck` | the yes/no check on a grounded answer | `BedrockNonAnswerCheck` |
| `AuditLog` | `recordQuery(event)`: source IP, time, Question text, outcome, status, error kind | `CloudWatchAuditLog` |
| `Feedback` | stores 1 verdict per answer | `DynamoFeedback` |
| `ConversationStore` | `recent(sessionId)`, `save(sessionId, turns)` | `DynamoConversationStore` |

**Query Lambda settings.** The wiring file reads every setting through one reader, which lists each variable with its context key,
parser and default. The construct writes them to the Lambda environment. There are 28 variables: 15 have their own context key,
5 follow from other context, and 8 are fixed by the stack.

| Kind | Settings | How to change |
|---|---|---|
| Context values | `DAILY_CAP` (`dailyCap`), `INDEX_WARN_AFTER_HOURS` (`indexWarnAfterHours`), `CONVERSATION_WINDOW_TURNS` (`conversationWindowTurns`), `TRUSTED_ORIGINS` (`allowedOrigins`), `FRESHNESS_REQUIRED_SOURCES` (`gitlabProjects`, `confluenceSpaces`), `NUMBER_OF_RESULTS`, `RERANK_CANDIDATES`, `PASSAGES_TO_MODEL`, `SUPPRESS_DEPRECATED`, `MODEL_ARN`, `NON_ANSWER_CHECK_MODEL_ARN`, `NON_ANSWER_CHECK`, `GENERATION_TEMPERATURE`, `GENERATION_MAX_TOKENS`, `RERANKER_MODEL_ARN`, `GUARDRAIL_VERSION` (`groundingThreshold`), `IO_GUARDRAIL_VERSION` (`guardrailTier`), `API_PROTECTION` and its secret ARN (`apiProtection`), `EMBEDDING_MODEL_ARN` (`embeddingModelArn`, or the default Titan model) | A deploy with a context value |
| Fixed by the stack | `SYSTEM_STATE_TABLE_NAME`, `FEEDBACK_TABLE_NAME`, `CONVERSATION_TABLE_NAME`, `GUARDRAIL_ID`, `IO_GUARDRAIL_ID`, `AUDIT_LOG_GROUP`, `AUDIT_LOG_STREAM`, `VECTOR_INDEX_ARN` | A code change in `infra/` |

The context `embeddingModelArn` sets the Knowledge Base embedding model, and the stack passes the ARN to the query Lambda as `EMBEDDING_MODEL_ARN`. Changing it replaces the resource, because the embedding model cannot change in place. An architecture test
checks that the Lambda reads no variable that infrastructure cannot set.

**CDK.** `IndexSource` takes 1 branch per source, with its name and data source id. `ImportSource` takes 1 entry per source. A source's
fixed facts are 1 entry in a registry, and a list of indexed prefixes drives data-source creation, Knowledge Base role grants and the seed path. A third
source needs more than 1 array entry, and the checklist is in `ingestion/AGENTS.md`, "Adding a source". A static-site construct serves
the docs site.

**Ingestion.** `core/` depends only on interfaces. A new source is 1 `ScopeAdapter` (`list`, `read`) plus a wiring file in `handlers/` that calls
the import runner. No source imports another.

**Router.** There are no extension points. Every question takes the same steps.

**Fixed at creation.** A change to any of these replaces a resource: the chunking settings (the data source), the
`nonFilterableMetadataKeys` (the index) and the embedding model (the Knowledge Base). The region is `eu-west-1`,
asserted per stack.

Where it lives:

| What | Exact name |
|---|---|
| Wiring | `src/compose.ts`; engine in `src/implementations/bedrock/` |
| Retriever | `Retriever`, `hybridRetriever` |
| Settings | `readQuerySettings`; `contracts/query-settings.ts` ([D-104](../decision-log.md#d-104)); `toQueryLambdaEnv` |
| Env test | `tests/architecture/env-contract.architecture.test.ts` |
| CDK | `SyncBranch` in `sync-steps.ts`; `{source, importFn, cleanupFn, projectsOrSpaces, settings}` in `infra/ingestion-stack.ts`; `SOURCE_IMPORTS`; `INDEXED_PREFIXES` in `infra/config.ts`; `StaticSiteConstruct` |
| Source isolation | `ingestion/tests/source-isolation.test.ts`; `runImport` |
| Router | [D-212](../decision-log.md#d-212) |
