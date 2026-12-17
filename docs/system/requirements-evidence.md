# Requirements evidence

This page backs each row of the [requirements](requirements.md) page with how we meet it and where that lives: the code, the settings, the tests, the decisions and the ADRs. Developers and agents read it to find the code and the test behind a rule. A path in a test name is relative to the package that holds the test when the full path is not given.

## Answering

The answering rows rest on the answer path in `src/` and the 2 guardrails in `infra/constructs/query-guardrails.ts`.

| Id | How we meet it | Where it lives |
|---|---|---|
| ANS-1 | The answer path calls `AnswerPolicy.finalise` for every answer. It is the only grounding check. | `src/modules/answering/answer-policy.ts`, `src/modules/answer-path/answer-path.ts`; `answer-policy.test.ts`, `src/modules/serving/query-handler.test.ts`; AGENTS.md rule 5, D-49 |
| ANS-2 | A refusal is HTTP 200 with `refused: true`, an empty `citations` array and the fixed text `REFUSAL_TEXT`. An empty answer, zero passages or zero resolvable citations refuse before any guardrail call. A reply the Non-answer check judges a non-answer is also `refused: true`, with the model's own reply as its text and no citations. A guardrail block of the question is a 200 with `refused: true` and `GUARDRAIL_BLOCK_TEXT`; the chat shows that text under "Outside what I can answer", chosen by an exact match on the contract field `guardrailBlockText`. | `REFUSAL_TEXT`, `GUARDRAIL_BLOCK_TEXT` in `answer-policy.ts`; `answer-policy.test.ts`, `query-handler.test.ts`, `scripts/quick-check.mjs`; D-294 |
| ANS-3 | The grounding guardrail carries a `GROUNDING` filter with `action: 'BLOCK'` and `enabled: true`. `Grounding.check` sends the source, the question (Bedrock's `query` qualifier) and the answer; Bedrock rejects a contextual grounding call without the `query` qualifier. The threshold has a code default, production sets its own value, and a dev deploy gets the production value only with `--context groundingThreshold`. | `groundingThreshold` in `contracts/query-settings.ts`; `deployment/production.json`; `infra/constructs/query-guardrails.ts`; `src/implementations/bedrock/guardrails-grounding.ts`; `tests/architecture/guardrail-version.architecture.test.ts` ("creates, updates and deletes the grounding guardrail by AwsCustomResource, Standard tier, GROUNDING only"), `guardrails-grounding.test.ts`; ADR-0008, D-292, D-293 |
| ANS-4 | After grounding passes, the Non-answer check classifies the reply as ANSWERED or NO_ANSWER. Only an explicit NO_ANSWER refuses. It runs on every grounded answer. When its backend fails, the grounded answer returns unchecked. | `src/implementations/bedrock/bedrock-non-answer-check.ts`, `answer-policy.ts`; `bedrock-non-answer-check.test.ts`, `answer-policy.test.ts`; ADR-0008, D-294 |
| ANS-5 | `resolveCitations` drops a citation whose `passageRef` has no passage. Citations from the same `sourceUri` share 1 number; a passage with no source URI is keyed by its title and text. `addMarkers` writes ` [n]` into the answer text. No resolvable citation means a refusal. | `answer-policy.ts`; `answer-policy.test.ts`, `query-handler.test.ts`; invariant C1 in `docs/domain-model.md`; D-264 |
| ANS-6 | A follow-up sends `x-rag-session-id`. We read the last `conversationWindowTurns` turns from `ConversationTable` and rewrite the question into a standalone question for retrieval. A session expires `TTL_SECONDS` after its last saved turn. A stale id starts a new session with `sessionRestarted: true`. The save is conditional on the last turn number, and a conflict reads again and retries once. | `SESSION_HEADER` in `contracts/http-headers.ts` (imported by `src/implementations/serving/lambda-handler.ts`; the Backstage backend has its own constant in `router.ts`); `converse-generation.ts`, `src/implementations/dynamo/dynamo-conversation-store.ts`; `frontend/packages/backstage-plugin-rag/src/chat/conversation.ts`; `answer-path.test.ts` ("continues the caller session: generation gets its history, and the answer returns the session"), `conversation-expiry.test.ts`, `useRagConversation.test.tsx` in the plugin; ADR-0024, D-234; failure modes Q7.18 |
| ANS-7 | Every answer and refusal carries `index: { updatedAt, stale, partial }`. `stale` is true when the oldest Last complete sync is `null` or older than `indexWarnAfterHours` (default 48). A failed status read returns an unknown index age and records `indexReadError` in the audit record. | `src/implementations/dynamo/dynamo-freshness-check.ts`; `contracts/query-response.contract.json` (`indexFields`); `answer-view-model.ts` in the plugin; `query-handler.test.ts`, `dynamo-freshness-check.test.ts`, `tests/architecture/query-response-contract.architecture.test.ts`, `tests/architecture/sync-cadence.architecture.test.ts`, `frontend/packages/backstage-plugin-rag/test/chat/answer-view-model.test.ts`; ADR-0027 |
| ANS-8 | The input-output guardrail runs inside the model call. It blocks prompt attacks and masks `OUTPUT_PII_ENTITIES`: address, password, AWS access key, AWS secret key, card number and UK National Insurance number. A block is a 200 with `refused: true` and `GUARDRAIL_BLOCK_TEXT`. | `InputOutputGuardrail`, `OUTPUT_PII_ENTITIES` in `infra/constructs/query-guardrails.ts`; `query-handler.test.ts`, `converse-generation.test.ts`, `tests/architecture/guardrail-version.architecture.test.ts`; ADR-0008 |
| ANS-9 | The hybrid retriever sends 1 `QueryVectors` call with a vector part and a keyword (BM25) part, fused by reciprocal rank fusion. | `hybridRetriever` in `src/implementations/s3vectors/hybrid-retrieval.ts`; `src/modules/interfaces/retriever.ts`; `hybrid-retrieval.test.ts`, `tests/hybrid-search-index.test.ts`; ADR-0016 |
| ANS-10 | Context `numberOfResults` sets `NUMBER_OF_RESULTS`. `QUERY_SETTINGS.numberOfResults` gives a cold-start default, and production sets its own value. | `contracts/query-settings.ts`; `deployment/production.json`; `tests/architecture/stack-ownership.architecture.test.ts`; `docs/quality-roadmap.md` |
| ANS-11 | The query filter `deprecated: { $ne: true }` drops deprecated documents unless `SUPPRESS_DEPRECATED=false`. Every indexed document carries a `deprecated` attribute, so the filter never drops a live document for a missing key. | `hybrid-retrieval.ts`; `src/compose.ts`; `ingestion/core/metadata.ts`; `hybrid-retrieval.test.ts`, `ingestion/core/formats.test.ts` |
| ANS-12 | Bedrock Rerank runs in `RERANK_REGION` (eu-central-1), only when `rerankerModelArn` is set. | `converse-generation.ts`; `src/implementations/bedrock/client.ts`; `contracts/runtime-constants.ts`; context `rerankerModelArn`; D-289, ADR-0016 |

## Chat and API

The chat and API rows rest on the handlers in `src/modules/serving/` and the 2 Backstage plugins in `frontend/packages/`.

| Id | How we meet it | Where it lives |
|---|---|---|
| CHAT-1 | Every routed `/query` response carries `latencyMs` and `traceId`. Answers add `refused`, `index` and `contextUsagePercent`. The percent is this turn's retrieved passages marked cited, divided by this turn's retrieved passages, times 100 and rounded; it is 0 on a refusal or when this turn retrieved or cited nothing. An API-entry rejection (bad secret, origin, content type or JSON) returns only `error` and `kind`. | `src/modules/serving/query-handler.ts`; `query-handler.test.ts`, `scripts/quick-check.mjs` |
| CHAT-2 | The API entry checks for a JSON object with a non-empty `text` of at most `MAX_QUERY_CHARS` characters. The grounding check sees at most the first 1,000. A feedback `comment` has at most 2,000 characters and a `traceId` at most 256. | `MAX_QUERY_CHARS` in `query-handler.ts`; `QUERY_MAX_CHARS` in `guardrails-grounding.ts`; `MAX_COMMENT_CHARS`, `MAX_TRACE_ID_CHARS` in `feedback-handler.ts`; `src/implementations/serving/lambda-handler.ts`; `lambda-handler.test.ts`, `query-handler.test.ts`, `feedback-handler.test.ts` |
| CHAT-3 | Fallible interfaces return a `Result`, and `ERROR_PRESENTATION` maps each error kind to a status; `assertNever` covers the union. | `query-handler.ts`; `src/core/result/result.ts`; `src/core/errors/errors.ts`; `tests/architecture/no-aws-in-core.architecture.test.ts`; AGENTS.md rule 4 |
| CHAT-4 | The plugin's client for `/query` and `/feedback` returns a discriminated result and never throws. | `frontend/packages/backstage-plugin-rag/src/chat/client.ts`; `frontend/packages/backstage-plugin-rag/test/chat/client.test.ts` |
| CHAT-5 | The plugin package holds the chat. | `frontend/packages/backstage-plugin-rag/`; `frontend/packages/backstage-plugin-rag/test/plugin.test.ts`; `frontend/packages/backstage-plugin-rag/README.md` |
| CHAT-6 | Each source is a chip under the answer, and a ` [n]` marker in the answer text links to source n. The chip also shows "updated <date>" when the citation carries a modified time. The snippet stays in the wire type and is not shown. | Remark plugin `citationLinker`; `CitationCard.tsx`, `toCitationView` in `answer-view-model.ts`; `frontend/packages/backstage-plugin-rag/test/chat/answer-view-model.test.ts`, `frontend/packages/backstage-plugin-rag/test/chat/RagChat.test.tsx`; D-271 |
| CHAT-7 | A feedback control sits with each answer. A thumbs down offers 1 of 4 categories. | `FeedbackControl.tsx`; `frontend/packages/backstage-plugin-rag/test/chat/RagChat.test.tsx` |
| CHAT-8 | The plugin maps the Spend stop error to the title "Paused: spending limit", not "Daily limit reached". | `errorTitle`, `errorTone` in `answer-view-model.ts`; `frontend/packages/backstage-plugin-rag/test/chat/contract.test.ts`, `frontend/packages/backstage-plugin-rag/test/chat/answer-view-model.test.ts` |
| CHAT-9 | The backend plugin checks sign-in, and it limits questions in flight per user, questions a minute per user, and questions in flight in total. It retries a gateway 500 once, then returns 503. It has its own deadline. | `MAX_IN_FLIGHT_PER_USER`, `MAX_IN_FLIGHT_TOTAL`, `DEFAULT_TIMEOUT_MS` in `frontend/packages/backstage-plugin-rag-backend/src/router.ts`; `frontend/packages/backstage-plugin-rag-backend/test/router.test.ts` |
| CHAT-10 | A citation carries `modifiedAt` only when the source carried a date. The citation card then shows "updated <date>" (`toCitationView`, `CitationCard.tsx`). | `ingestion/core/metadata.ts`, `answer-policy.ts`, `frontend/packages/backstage-plugin-rag/src/chat/types.ts` |

## Sync

The sync rows rest on the scope run in `ingestion/core/` and the 2 Step Functions machines, ImportSource and IndexSource, in `infra/constructs/`.

| Id | How we meet it | Where it lives |
|---|---|---|
| SYNC-1 | The importer reads the project list from `allowed-projects.json`, which synth writes into the deployment package from context `gitlabProjects`. An empty list is a hard error. | `gitlabConfig` in `ingestion/handlers/importer-config.ts`; `loadAllowlist` in `ingestion/aws/allowlist.ts`; `ingestion/aws/allowlist.test.ts`, `infra/constructs/importer-lambda.test.ts` |
| SYNC-2 | `ConfluenceScopeAdapter` applies the same rules to `allowed-spaces.json`, written from context `confluenceSpaces`, and stores pages as rendered HTML under `confluence/`. With no spaces set, the Confluence importer, its secret, its alarms and its data source exist, but no sync runs. | `ingestion/core/confluence-scope-adapter.ts`; `infra/ingestion-stack.ts`; `confluence-scope-adapter.test.ts`, `ingestion/core/confluence-content.test.ts` |
| SYNC-3 | The planner and the scope run compare a content SHA per object. The body SHA and the metadata SHA each decide that object's own write. An unchanged document reports `unchanged` and issues no `PutObject`. A cosmetic change (CRLF, trailing whitespace, a front-matter-only edit) does not rewrite the body. | `ingestion/core/plan.ts`, `ingestion/core/scope-run.ts`; `plan.test.ts`, `scope-run.test.ts`, `scope-run.batches.test.ts`; invariant I1 in `docs/domain-model.md` |
| SYNC-4 | When a document is in the previous state and absent from a complete listing, the scope run deletes its S3 object and its metadata file. A document that failed to fetch in this run is kept. | `scope-run.ts`; `scope-run.test.ts`, `plan.test.ts`, `ingestion/core/gitlab-scope-adapter.test.ts`; invariant F1 in `docs/domain-model.md` |
| SYNC-5 | A project or space that cannot be listed is marked unreadable and keeps its documents, and the import ends `partial: true`. | `ListingUnavailable` in `ingestion/core/errors.ts`; `scope-run.test.ts`, `ingestion/source-isolation.test.ts`; D-74 |
| SYNC-6 | The scope run and the Confluence adapter mark the document `deprecated: true`, and retrieval drops it (ANS-11). A stored document whose new version is held back, for any reason including 3 failed reads, also gets `deprecated: true`. | Planner rule 7 in `plan.ts`; `plan.test.ts` (rule 7), `gitlab-scope-adapter.test.ts`, `confluence-scope-adapter.test.ts`; `docs/operations.md` "Withdrawn content" |
| SYNC-7 | We hold back a document that is not UTF-8, has a malformed metadata file, has a metadata file over the cap, or fails to read in 3 runs. The event `RAG_INGEST_HELD_BACK` raises the alarm. | `checkBudget` in `ingestion/core/metadata.ts`; `plan.test.ts`, `tests/architecture/sync-alarms.architecture.test.ts`; D-25 |
| SYNC-8 | The importer writes a metadata file next to each document with `title`, `modified_at` in epoch seconds, `deprecated` and source provenance. | `metadata.ts`; `formats.test.ts`, `ingestion/core/metadata.test.ts` |
| SYNC-9 | A Bedrock Knowledge Base on S3 Vectors caps custom metadata per vector in size and in keys; the raw S3 Vectors limits are looser and do not apply. The importer holds a document back at `METADATA_MAX_BYTES`. 5 keys are non-filterable: `AMAZON_BEDROCK_TEXT`, `AMAZON_BEDROCK_METADATA`, `url`, `title` and `commit`. | `checkBudget` in `metadata.ts`; `NON_FILTERABLE_METADATA_KEYS` in `infra/constructs/s3-vectors-kb-construct.ts`; `ingestion/core/metadata-size-budget.test.ts`, `plan.test.ts`; D-25, D-44, D-163 (read D-25 before you add a metadata key) |
| SYNC-10 | ImportSource runs 1 Standard child per project or space. The importer returns `more`, `retry`, `complete` or `failed`, and saves the state file after every batch of `BATCH_SIZE` documents. No round cap and no deadline apply; the ImportSource timeout is the last limit. | `BATCH_SIZE` in `contracts/runtime-constants.ts`; `infra/constructs/import-batch-steps.ts`; `ingestion/core/scope-worker.test.ts`, `scope-run.batches.test.ts`; ADR-0022, ADR-0026 |
| SYNC-11 | Puts and deletes are idempotent. The state file records a batch's keys as in flight before the first corpus write. A later call moves them to `refetch`, fetches them again and adopts or rewrites each object with a conditional write. It deletes nothing, with 1 exception: when a refetched document is now held back and has no stored record, the batch deletes the objects a crash left. | `scope-run.ts`, `ingestion/core/scope-file.ts`; `scope-run.test.ts`, `scope-run.batches.test.ts`; ADR-0026 |
| SYNC-12 | 1 EventBridge Scheduler schedule per source starts ImportSource at the hours in `SYNC_SCHEDULE_HOURS_UTC`. Each usable import sends 1 index request, and IndexSource runs 1 execution per request. The importers have no schedule of their own. The machines and schedules exist only when `gitlabProjects` or `confluenceSpaces` is set; the schedules stay off until `syncSchedulesEnabled` is `true`. | `SYNC_SCHEDULE_HOURS_UTC` in `infra/constructs/sync-timing.ts`; `workflowActive` in `infra/ingestion-stack.ts`; `infra/constructs/import-machine.ts`; `tests/architecture/sync-cadence.architecture.test.ts`, `tests/architecture/stack-ownership.architecture.test.ts`; ADR-0022 |
| SYNC-13 | Each source has 1 source lock, `lock#<source>`, and a running owner always causes a skip. A failed GitLab import does not stop the Confluence sync. | `ingestion/aws/source-lock.test.ts`, `ingestion/aws/scheduled-ownership.test.ts`, `source-isolation.test.ts`, `tests/architecture/sync-machines.architecture.test.ts`; ADR-0022, D-265 (lock expiry, timeouts, recovery, and the accepted risk that an earlier Bedrock job can overlap later import writes after a takeover) |
| SYNC-14 | The index request carries `importComplete`. When it is false, `FinaliseResult` releases the lock and keeps the old Last complete sync. A document held back after 3 failed reads does not make the import incomplete; that run records a Last complete sync, marked partial. | `FinaliseResult` in `infra/constructs/index-machine.ts`; `tests/architecture/source-record.architecture.test.ts`; D-276 |
| SYNC-15 | Not built. The domain model asks for delete and rename canary tests per source, a freshness target and a stale-source denylist, but names no number. | Invariant I1 commentary in `docs/domain-model.md` |
| SYNC-16 | The sync schedule DLQ keeps messages and alarms on visible messages. The index request queue has its own DLQ with an alarm. The importers run synchronously and have no DLQ. | `ScheduleDlq` in `import-machine.ts`; `IndexSourceDlq`; `tests/architecture/sync-alarms.architecture.test.ts` |
| SYNC-17 | The GitLab and Confluence importers run at most 15 minutes with 512 MB. The importer Task timeout, the ImportSource timeout and the IndexSource timeout are in `SYNC_TIMING`. An importer call stops `TIME_MARGIN_MS` before its timeout. The cleanup Lambda stops 60 seconds before its timeout and deletes up to 1,000 keys a request. | `IMPORT_MEMORY_MB` in `infra/constructs/ingestion-function.ts`; `TIME_MARGIN_MS` in `contracts/runtime-constants.ts`; `sync-timing.ts`; `CLEANUP_TIME_MARGIN_MS` in `ingestion/handlers/cleanup-removed-content.ts`; `ingestion/core/cleanup-by-prefix.ts`; `infra/constructs/importer-lambda.ts` |

## Indexing

The indexing rows rest on the Knowledge Base construct and IndexSource.

| Id | How we meet it | Where it lives |
|---|---|---|
| INDEX-1 | `SEMANTIC` chunking with fixed `maxTokens`, `bufferSize` and `breakpointPercentileThreshold`. The code has no default embedding model; `cdk.json` and `deployment/production.json` set Titan Text Embeddings V2 with `EMBEDDING_DIMENSIONS` dimensions and float32. A chunking change must also change the data source name suffix, now `-sem`. | Context `embeddingModelArn`; `infra/constructs/s3-vectors-kb-construct.ts`; `tests/architecture/stack-ownership.architecture.test.ts` ("owns the S3 Vectors index with the pinned parameters"); ADR-0021, D-22, D-128 |
| INDEX-2 | A classic `VECTOR` Knowledge Base on an S3 Vectors index, with 1 single-prefix data source per indexed prefix (`gitlab/`, `confluence/`), declared as native CloudFormation resources. | `INDEXED_PREFIXES` in `infra/config.ts`; `s3-vectors-kb-construct.ts`; `stack-ownership.architecture.test.ts` ("one single-prefix data source per indexed prefix"); ADR-0016, ADR-0028 |
| INDEX-3 | `INDEXED_PREFIXES` leaves out `ingestion-state/`. | `infra/config.ts`; `ingestion/README.md` |
| INDEX-4 | IndexSource calls `StartIngestionJob` for each request, and the importers start none. An index request has exactly 5 keys: `source`, `importId`, `snapshotCapturedAt`, `importComplete` and `partial`. | `infra/constructs/index-machine.ts`; `index-machine.test.ts` |
| INDEX-5 | Each run uses a fixed `ClientToken`, the SHA-256 of the execution name. A start retries 3 times, 300 seconds apart with no backoff, on `BedrockAgent.ConflictException`, `ServiceQuotaExceededException` and `ThrottlingException`. Any other start error goes to `FinaliseResult`, which never starts a second job. | `INDEX_CAPACITY_RETRY` in `sync-timing.ts`; `index-machine.ts`; `index-machine.test.ts` |

## Cost

The cost rows rest on the cost guard in DynamoDB and the budgets in `infra/constructs/cost-control-construct.ts`.

| Id | How we meet it | Where it lives |
|---|---|---|
| COST-1 | The cost guard reads the Spend stop with a strongly consistent read, then makes 1 atomic conditional counter update per UTC day. Past the cap, every question gets 429 `cost/over-cap` until 00:00 UTC. The cap has no team dimension. | `src/implementations/dynamo/dynamo-cost-guard.ts`; context `dailyCap`, `DEFAULT_DAILY_CAP` in `contracts/query-settings.ts`; `deployment/production.json`; `dynamo-cost-guard.test.ts`, `tests/architecture/cost-controls.architecture.test.ts`; ADR-0007, D-138, AGENTS.md rule 6 |
| COST-2 | The answer path runs the cost guard, then retrieval, then the model call. Each fresh attempt takes 1 unit, also a retry of the same question; the API reads no request key. With the Spend stop set, the guard blocks with cause `spend-stop` and leaves the counter alone; a failed counter condition blocks with cause `cap`. | `steps` in `answer-path.ts`; `GetItem`, `UpdateItem` (`count < cap`), `ConditionalCheckFailedException` in `dynamo-cost-guard.ts`; `answer-path.test.ts`, `query-handler.test.ts`, `dynamo-cost-guard.test.ts`; ADR-0007, D-138 |
| COST-3 | The cost guard returns 429 `cost/spend-stop`. Import, embedding and indexing keep running. | `dynamo-cost-guard.ts`; `docs/operations.md` "Spend stop" |
| COST-4 | The monthly budget on the `project` cost tag notifies SNS at 100 % of actual spend, and SNS invokes the Budget watcher Lambda, which sets the Spend stop. The budget is at least `dailyCap` × 30 days × 0.07 USD. | `DEFAULT_MONTHLY_BUDGET_USD` (84) in `infra/config.ts`; `monthlyBudgetUsd` in `deployment/production.json` (263); `cost-control-construct.ts`; `infra/lambdas/budget-watcher/index.test.ts`, `cost-controls.architecture.test.ts`; ADR-0007, D-84 |
| COST-5 | A daily budget (`dailyBudgetUsd`) and a Cost Anomaly Detection subscription alert `OpsAlerts`. An unrecognised Budgets message also alerts. AWS updates Budgets data up to 3 times a day, 8 to 12 hours apart. A new tag key can take up to 24 hours to appear on the Cost allocation tags page, and Cost Explorer shows its activation up to 24 hours later. | `CfnAnomalySubscription`, `dailyBudgetUsd` in `cost-control-construct.ts`; `infra/lambdas/budget-watcher/index.ts`; `cost-controls.architecture.test.ts`, `index.test.ts`; ADR-0007 |
| COST-6 | Required, not done. The `project` cost tag must be active in the company account. | ADR-0011 |
| COST-7 | Not measured. | None |
| COST-8 | The Spend stop blocks questions only. The procedure "Stop the sync" holds the manual steps for sync. | `docs/operations.md` "Spend stop" and "Stop the sync" |

## Evaluation and feedback

The evaluation rows rest on `eval/` and the feedback endpoint.

| Id | How we meet it | Where it lives |
|---|---|---|
| EVAL-1 | The starter set holds cases in 4 categories (factual, exact-identifier, refusal and multi-hop), over `sample-corpus/` and `sample-confluence/`. The Deployer drafts the company set in `eval/company/`. | `eval/evaluation_set.json`; `docs/deploy/company-evaluation-set.md`; D-213, D-226 |
| EVAL-2 | `citesSource` checks for a citation hit, and the scorer reaches the system through `/query` only. | `citesSource` in `eval/live-runner.mjs`, called by `scoreCase` in `eval/scoring.ts`; `eval/scoring.test.ts` |
| EVAL-3 | An observation with no `refused` value fails. | `scoreCase` in `scoring.ts`; `eval/score-cli.ts`; `scoring.test.ts` |
| EVAL-4 | `aggregate` compares per-category accuracy with the pass marks. A category with no pass mark is reported only. Any category below its pass mark fails the run, and the CLI exits non-zero. | `aggregate` in `scoring.ts`; `eval/pass_marks.json`; `score-cli.ts`; `scoring.test.ts`, `eval/score-cli.test.ts` |
| EVAL-5 | The marks are in `pass_marks.json`, which calls them placeholders. | `eval/pass_marks.json`; D-226 |
| EVAL-6 | The live runner posts each case's question to the deployed `/query`. A non-refusal case passes only when it is not refused and cites the expected source; no keyword check exists. A category below its pass mark exits 1. A case with no answer, an unreadable body, invalid JSON or missing answer fields makes the run inconclusive: exit 2, the case is left out of the scores, and no overall rate is published. | `eval/run_live_eval.mjs`, `eval/live-runner.mjs`, `pnpm run eval:live`; `tests/live-eval-script.test.ts`; D-19, D-318 |
| EVAL-7 | Context `evalSchedule` (a `rate(...)` or `cron(...)` expression) adds an EventBridge rule, with no retries, that starts a runner Lambda. The Lambda runs the bundled evaluation set (the company set when `eval/company/` exists, else the sample set) through the same live runner, reads each audit record by trace id, and logs 1 `eval-run` line with the exit code and the observations. Score those offline with `pnpm run eval:score --observations <file>`. The Lambda timeout is 15 minutes. `deployment/production.json` has no `evalSchedule` key. The runner sends no `x-rag-shared-secret`. | `infra/constructs/evaluation-schedule-construct.ts` (wired in `infra/retrieval-stack.ts`); `infra/lambdas/eval-runner/index.ts`; `evaluation-schedule-construct.test.ts`, `infra/lambdas/eval-runner/index.test.ts`; D-83 |
| EVAL-8 | The AgentCore built-in Eval judges are opt-in. Faithfulness fails a case at 0.75 or lower; correctness, relevance and the refusal label are reported. Not calibrated against human labels. | `eval/agentcore-judges.ts`; `pnpm run eval:score --judge agentcore`; `eval/agentcore-judges.test.ts`; `docs/quality-roadmap.md` |
| EVAL-9 | The `eval-gate` job in the validate stage always proves that the scorer fails on a fixture below the pass mark. When the CI variable `EVAL_OBSERVATIONS` names a live run's observations file, it scores them too and reports a category below its pass mark. The Evaluation blocks nothing. No pipeline runs the live evaluation set per change. | `eval-gate` in `.gitlab-ci.yml`; `docs/ci-pipeline.md` |
| EVAL-10 | `POST /feedback` takes the `traceId`, `up` or `down`, an optional comment, and on a thumbs down an optional category of 4 keys. It writes to `FeedbackTable` with `PutItem` only, with a 30-day `ttl`, and stores no source IP. | `src/modules/serving/feedback-handler.ts`, `src/implementations/dynamo/dynamo-feedback.ts`; `feedback-handler.test.ts`; the Bruno request "Feedback - thumbs down"; D-268 |
| EVAL-11 | 4 cases with 7 checks: a grounded question gives a cited, unrefused answer with the full envelope; an out-of-corpus question refuses; empty text is rejected; `POST /feedback` with an up verdict returns 200. | `scripts/quick-check.mjs`, `pnpm run quick-check`; `tests/quick-check-script.test.ts` |
| EVAL-12 | No overall floor. The live runner checks each category and exits 2 on an inconclusive run. | `runLiveEval` in `eval/live-runner.mjs`; `eval/run_live_eval.mjs` |
| EVAL-13 | The Non-answer check does the refusing (ANS-4). A dev run refused the out-of-corpus revenue question 3 of 3 times, and the refusal category passed 2 of 2 across runs. [VERIFY: the runs behind 3 of 3 and 2 of 2 are not recorded in the repo.] | ADR-0008; `docs/quality-roadmap.md` |
| EVAL-14 | Not built. | `docs/quality-roadmap.md` |

## Speed and scale

The speed rows rest on `infra/constructs/query-api-construct.ts` and the Backstage backend.

| Id | How we meet it | Where it lives |
|---|---|---|
| SPEED-1 | The query Lambda times out at `queryTimeout`, below the 29-second API Gateway integration timeout. The API entry cancels the request `QUERY_DEADLINE_AUDIT_RESERVE_MS` (4 seconds) before that, so it can return its own typed error with a `traceId` and write the audit record. If the hard timeout fires first, the caller gets a gateway 504 with neither. | `queryTimeout` in `query-api-construct.ts`; `QUERY_DEADLINE_AUDIT_RESERVE_MS` in `src/implementations/serving/lambda-handler.ts`; `query-handler.test.ts` |
| SPEED-2 | The alarm fires at `DURATION_ALARM_SHARE_OF_TIMEOUT` (80 %) of the query timeout, 20,000 ms, on p95 over 5 minutes, so it follows a timeout change. | `query-api-construct.ts`; `tests/architecture/observability.architecture.test.ts` |
| SPEED-3 | `query-handler.ts` measures `latencyMs` on every routed response; the quick check tests that the field is present, not a bound. | `query-handler.ts`; `scripts/quick-check.mjs` |
| SPEED-4 | Not built. Decomposition, wide retrieval and an extra model check can add 3 to 5 calls. | `docs/quality-roadmap.md` |
| SPEED-5 | The stage allows `STAGE_THROTTLE_RATE` a second and a burst of `STAGE_THROTTLE_BURST`, below the `QUERY_RESERVED_CONCURRENCY` Lambda slots. This is best effort: a sudden parallel burst still reaches the Lambda and throttles there. The Backstage backend adds a total limit of questions in flight. | `query-api-construct.ts`; `MAX_IN_FLIGHT_TOTAL` in the backend `router.ts`; `tests/architecture/query-api.architecture.test.ts` |
| SPEED-6 | `QUERY_RESERVED_CONCURRENCY` is 20. | `query-api-construct.ts` |
| SPEED-7 | S3 Vectors fits an internal tool of about 25 daily users. | ADR-0016; `docs/system/why-this-design.md` |
| SPEED-8 | ImportSource runs 1 child per project or space, `concurrency` at a time, with a default and an application cap, lowered by the step-time check. A first import that passes the ImportSource timeout resumes from the state files. Throughput is not measured. | `SOURCE_IMPORT_DEFAULTS` in `sync-timing.ts`; `ingestion/core/scope-worker.ts`; failure modes D3.10 |

## Reliability

The reliability rows rest on the answer path and the cold-start wiring in `src/compose.ts`.

| Id | How we meet it | Where it lives |
|---|---|---|
| REL-1 | A stale or partial index shows in `index.stale` and `index.partial`. A vector-only search shows `hybridFallback` on the audit record. A failed session save shows `sessionSaveFailed`. Every other failure is a typed error with a `kind`, a status and an audit record. | `answer-path.ts`, `query-handler.ts`; `answer-path.test.ts` |
| REL-2 | The Non-answer check, the index age read, and the conversation read, rewrite and save can fail without stopping an answer. A failed index age read reports an unknown age and records `indexReadError`. Every retrieval, cost, grounding or audit failure is a typed error: 504 on timeout, 429 on the daily cap or Spend stop, and 502 otherwise. | `answer-path.ts`; `answer-path.test.ts`, `answer-policy.test.ts`, `dynamo-freshness-check.test.ts` |
| REL-3 | Missing environment variables and non-positive integers throw at compose time. A missing `MODEL_ARN` fails the cold start. | `src/compose.ts`, `ingestion/handlers/importer-config.ts`; `src/compose.test.ts`, `tests/architecture/env-contract.architecture.test.ts`; AGENTS.md rule 2 |
| REL-4 | `modelArn` is an `eu.` cross-Region inference profile. | `src/compose.ts`, `infra/retrieval-stack.ts`; `infra/model-region-check.test.ts` |

## Operations

The operations rows rest on the audit log, the alarms and the operating documents.

| Id | How we meet it | Where it lives |
|---|---|---|
| OPS-1 | Each record holds the timestamp, source IP, question text, outcome and status. A request that reached the answer path adds the error kind, `traceId`, `latencyMs`, `retrievedSources` and the cited URIs. An audit-write failure on an answered, refused or failed question refuses the request. A request rejected at the API entry writes a best-effort `rejected` record and never turns a 400 into a 500. | `cloudwatch-audit-log.ts`; `query-handler.ts`, `lambda-handler.ts`; `query-handler.test.ts`, `lambda-handler.test.ts`; `docs/system/data-flow-inventory.md`; ADR-0020 |
| OPS-2 | `traceId` is the API Gateway request id when present, otherwise a new UUID, and it matches the audit record. An API-entry rejection has none. | `query-handler.ts`, `lambda-handler.ts`; `query-handler.test.ts`, `scripts/quick-check.mjs` |
| OPS-3 | API 5xx at 5 or more in 5 minutes, query Lambda errors at 5 or more in 5 minutes, throttles at 1 or more in 5 minutes, p95 duration at 20,000 ms or more in 5 minutes, and Budget watcher errors at 1 or more in 5 minutes. | `query-api-construct.ts`, `cost-control-construct.ts`; `observability.architecture.test.ts` |
| OPS-4 | Each importer has an `Errors` and a `Duration` alarm. Each sync machine alarms on timed-out and aborted runs over 6 hours, and each failed ImportSource or IndexSource run sends 1 email. The schedule DLQ, the index request DLQ and the queue age each have an alarm. A metric-filter alarm fires on `number_of_resources_failed > 0`. | `importer-lambda.ts`, `ops-alarm.ts`, `import-machine.ts`, `s3-vectors-kb-construct.ts`; `tests/architecture/sync-alarms.architecture.test.ts`, `observability.architecture.test.ts`; `docs/RUNBOOK.md` |
| OPS-5 | Both stacks use 1 `OpsAlerts` topic with an alarm action and an OK action. Missing data counts as not breaching, except for `SourceFreshnessAlarm-<source>`, where missing data counts as breaching. | `addAlarmAction`, `addOkAction`; `infra/constructs/ops-alarm.ts`, `infra/ingestion-stack.ts`, `index-machine.ts`; `observability.architecture.test.ts` |
| OPS-6 | Context `opsAlertEmail` adds an email subscription, and production requires it. The checked-in value is `replace-me@example.invalid`, and the subscriber must confirm the AWS email. | `EmailSubscription` in `infra/ingestion-stack.ts`; `infra/deployment-config.ts`; `deployment/production.json` |
| OPS-7 | An architecture test checks every explicit log group across the stacks. | `infra/constructs/log-retention.ts`; `observability.architecture.test.ts` ("every explicit log group carries bounded retention") |
| OPS-8 | The answer policy puts the Draft's steps before its own, and the handler writes `steps` on refusals and answers. | `answer-policy.ts`, `query-handler.ts`; `answer-policy.test.ts`, `query-handler.test.ts`; ADR-0008, D-221, D-297 |
| OPS-9 | 1 CloudWatch dashboard shows the query metrics. | `Dashboard` in `infra/constructs/observability-construct.ts`; `observability.architecture.test.ts` |
| OPS-10 | Procedures "Start a sync by hand" and "Roll back". | `docs/operations.md` |
| OPS-11 | The runbook has 1 row per pinned alarm id. | `docs/RUNBOOK.md`, `docs/system/failure-modes.md`; `tests/architecture/alarm-names.architecture.test.ts`, `tests/doc-drift.test.ts` |
| OPS-12 | Empty the index, destroy and redeploy. | `docs/operations.md` "Replace the Knowledge Base in production"; AGENTS.md "Cannot change in place"; D-22 |
| OPS-13 | `./scripts/toolchain-check.sh` prints 1 PASS or FAIL line per tool. `./scripts/deploy-dev.sh --checks` checks the account read-only. `pnpm run quick-check` checks a deployment. | `tests/toolchain-check-script.test.ts`, `tests/deploy-checks-cli.test.ts`, `tests/quick-check-script.test.ts` |
| OPS-14 | The Bruno collection has 8 requests. | `bruno/rag-system/`; `docs/call-the-api-by-hand.md`; `tests/bruno-collection.test.ts` |
| OPS-15 | 2 manual CI jobs, `deployment:review` (shows `cdk diff`) and `deployment:production`. | `.gitlab-ci.yml`; `scripts/deploy-production.ts`, `infra/production-deploy-guard.ts`; `infra/production-deploy-guard.test.ts`, `tests/block-non-dev-deploy-hook.test.ts`; `docs/ci-pipeline.md` |
| OPS-16 | `--context env=prod` sets `RemovalPolicy.RETAIN` and CloudFormation `terminationProtection`. | `buildApp` in `infra/app.ts`; `infra/ingestion-stack.ts`, `infra/retrieval-stack.ts` |
| OPS-17 | Every `RagRetrievalStack` deploy takes `--context modelArn=<eu. profile ARN>`. | `infra/retrieval-stack.ts`; `docs/deploy-dev-from-a-laptop.md` |
| OPS-18 | `modelArn` and the optional `nonAnswerCheckModelArn` come from CDK context. The dev deploy script defaults to the `eu.` Claude Haiku 4.5 profile. | `MODEL_PROFILE_ID` in `scripts/deploy-dev.sh`; D-45, D-52 |
| OPS-19 | The deployer guide and its phase pages. A dev account uses the dev deploy guide. Steps that only the person with AWS admin rights can do are marked. | `docs/deployer-guide.md`, `docs/deploy/`, `docs/deploy-dev-from-a-laptop.md`; `tests/deploy-guide.test.ts` |

## Security and data

The security rows rest on the API construct, the IAM grants and the retention settings.

| Id | How we meet it | Where it lives |
|---|---|---|
| SEC-1 | Context `apiProtection` defaults to `none`. The REST API has no resource policy and no `allowedCidrs` context key. Backstage is the intended route, not an enforced boundary. | `infra/api-protection.ts`, `infra/constructs/query-api-construct.ts`; `tests/architecture/query-api.architecture.test.ts`, `infra/api-protection.test.ts`; ADR-0020, D-48 |
| SEC-2 | Mode `secret-header` accepts only requests with `x-rag-shared-secret`, and binds a follow-up session to `x-rag-user`. Another user's session id starts a new session: 200, never a 4xx, with the mismatch in the audit record. The audit record keeps only a SHA-256 of a session id. | `lambda-handler.ts`; `src/modules/serving/session-binding.ts`; `src/implementations/secrets/extension-secret.ts`; `answer-path.test.ts` ("another user's token starts a new session: 200, never a 4xx, and the mismatch is in the audit record"); ADR-0020, D-122 |
| SEC-3 | Restricted content is made employee-readable upstream or excluded. The allowlists enforce the technical part; the configuration is the record, with no separate approval. | `loadAllowlist` in `ingestion/aws/allowlist.ts`; ADR-0010, D-269; failure modes S5 |
| SEC-4 | `GitlabToken` and `ConfluenceToken` are Secrets Manager secrets. Environment variables hold only ARNs. | `infra/ingestion-stack.ts`; `extension-secret.ts`; `docs/sources-and-tokens.md`; `tests/no-committed-credentials.test.ts`, `tests/architecture/wiring.architecture.test.ts` |
| SEC-5 | `BLOCK_ALL` public access, `S3_MANAGED` encryption and `enforceSSL: true`. Static sites go through CloudFront OAC. | `infra/ingestion-stack.ts`, `infra/constructs/static-site-construct.ts`; `tests/silent-limits.test.ts` |
| SEC-6 | The Knowledge Base role and the query Lambda grants name the Knowledge Base, guardrail, model and profile ARNs. `bedrock:Rerank` is on `*`, only when `rerankerModelArn` is set. `ConversationTable` gets only `GetItem` and `PutItem`, and `FeedbackTable` only `PutItem`. On SystemStateTable each role gets only its own keys: the query role reads `source#<source>` and `spend-stop` and updates `count#*`; the Budget watcher puts `spend-stop`. The Pipe role reads the `FeedbackTable` stream, publishes to `OpsAlerts` and sends to `FeedbackNotifyDlq`. `s3vectors:QueryVectors` and `GetVectors` are on the 1 index ARN. The CDK CloudFormation execution role has `AdministratorAccess`. | `query-api-construct.ts`; Pipe role `FeedbackNotify/PipeRole`; deploy role `cdk-hnb659fds-cfn-exec-role-<account>-eu-west-1`; `tests/architecture/query-api-iam.architecture.test.ts` |
| SEC-7 | `allowedOrigins` lists the browser origins. | `query-api-construct.ts`, `lambda-handler.ts`; `query-api.architecture.test.ts` |
| SEC-8 | `RetentionDays.ONE_MONTH` on the audit log group and the operational log groups; a `ttl` of `RETENTION_SECONDS` on feedback rows. | `infra/retrieval-stack.ts`, `infra/constructs/log-retention.ts`, `dynamo-feedback.ts`; `stack-ownership.architecture.test.ts`, `observability.architecture.test.ts` |
| SEC-9 | Automatic expiry deletes personal data, and TTL deletion can lag. Only the Owner's AWS role reads the audit logs, but that role is not in this repo. The answer masking of ANS-8 applies. Error replies carry no internal detail, and the Backstage plugin forwards only a SHA-256 of the user. The full question text goes unchanged to `/rag/audit-retrieval`. | `sessionHash` in `session-binding.ts`; `docs/system/data-flow-inventory.md`; `guardrail-version.architecture.test.ts`, `query-handler.test.ts`, `frontend/packages/backstage-plugin-rag-backend/test/router.test.ts`; D-236 |
| SEC-10 | Every stack asserts eu-west-1. Synth and the production config check refuse a system inference-profile ARN with a non-EU prefix (`assertEuModelArn`). An application inference profile ARN has no prefix, so the deploy checks verify its destination Regions. | `ENV`, `assertEuModelArn` in `infra/config.ts`; `infra/model-region-check.ts`; `infra/app.ts`; `tests/architecture/region.architecture.test.ts`, `model-region-check.test.ts`, `tests/model-config.test.ts`; AGENTS.md rule 1, D-45 |
| SEC-11 | The grounding guardrail sets only `contextualGroundingPolicyConfig`. `InputOutputGuardrail` sets the content and PII policies. | `query-guardrails.ts`; ADR-0008 |
| SEC-12 | Not built. The AWS Security Reference Architecture recommends customer-managed keys. | None |
| SEC-13 | Not built. | ADR-0020 |

## Code and documents

The code rows rest on the lint rules, the architecture tests and the checkpoint commands.

| Id | How we meet it | Where it lives |
|---|---|---|
| CODE-1 | AWS SDK imports live only in `src/implementations/**` and `infra/**`. An ESLint rule and an architecture test check it. | `no-restricted-imports` in `eslint.config.mjs`; `tests/architecture/no-aws-in-core.architecture.test.ts`; AGENTS.md rule 3 |
| CODE-2 | Each boundary interface has 1 production implementation and 1 fake that pass 1 shared suite. Answer generation sits behind `AnswerGeneration`, implemented by `ConverseGeneration` and `FakeAnswerGeneration`. | `src/modules/interfaces/`, `src/implementations/fake/`, `src/compose.ts`; `tests/architecture/interface-fake-coverage.architecture.test.ts`, `answer-generation-fake-contract.test.ts`, `src/compose.test.ts`; ADR-0012, D-203 |
| CODE-3 | 19 suites named `*.architecture.test.ts`. An architecture test changes only with an ADR. | `tests/architecture/`; AGENTS.md rule 9 |
| CODE-4 | `pnpm run check` (`typecheck`, `lint`, `lint:mermaid`, `test` and `synth`), then `zensical build --strict`. | `package.json`; AGENTS.md "Workflow for a ticket" |
| CODE-5 | The test-support builder wires the whole query path on fakes. | `tests/support/fake-answer-path.ts`; `src/compose.ts`; `src/compose.test.ts` |
| CODE-6 | The tests use vitest and in-memory fakes. The live suites skip without their variable. | `ingestion/tests/support/`, `ingestion/tests/live/`; `ingestion/AGENTS.md` |
| CODE-7 | The dependencies are CDK, vitest, tsx, the AWS SDK clients, a few build and lint tools (`esbuild`, `eslint`, `typescript`, `jsonata`) and `htmlparser2`. | `package.json`; ADR-0014, D-151 |
| CODE-8 | 5 `validate` jobs in the CI file. | `.gitlab-ci.yml`; `docs/ci-pipeline.md` |
| CODE-9 | ADRs and a numbered decision log. An ADR wins over prose. | `docs/adr/`, `docs/decision-log.md` |
| CODE-10 | `contracts/query-response.contract.json` and `contracts/source-record.contract.json`. | `query-response-contract.architecture.test.ts`, `frontend/packages/backstage-plugin-rag/test/chat/contract.test.ts`, `src/implementations/dynamo/source-record.contract.test.ts`, `ingestion/core/source-record.test.ts` |
| CODE-11 | The strict docs build checks links. Doc tests check numbers and commands. | `mkdocs.yml`; `tests/doc-drift.test.ts`, `tests/deploy-guide.test.ts`, `tests/doc-unsafe-commands.test.ts`, `tests/glossary-terms.test.ts`; AGENTS.md rule 10 |

## Left out by decision

Each item on the requirements page that we left out on purpose has a decision behind it.

| Item | Where it lives |
|---|---|
| Streaming answers | D-325 |
| Retrieval-score floor | ADR-0008. Dev scores overlapped: in-corpus top-1 from 0.588 to 0.882, out-of-corpus from 0.516 to 0.631, and "Q3 revenue" scored 0.631. [VERIFY: the runs behind these ranges are not recorded in the repo.] |
| Deletion-speed guarantee | Invariant I1 in `docs/domain-model.md` |
| Uptime target, recovery point and time | D-26. Point-in-time recovery is on SystemStateTable (CDK id `FreshnessTable`) and `FeedbackTable` in production, and the corpus bucket is versioned with noncurrent versions expiring after 30 days. |
| Per-user sign-in, document access control, tenants | ADR-0020, ADR-0010, ADR-0007; AGENTS.md rule 7 |
| Agentic loop | AGENTS.md rule 5, D-142 |
| Jira source | D-47 |
| Webhooks | D-137, D-211 |
| Cost per team | ADR-0007; AGENTS.md rule 6 |
| IP allowlist | D-48, ADR-0020 |
| Non-EU models | D-45; AGENTS.md rule 1 |
| Attachments | D-71; `ingestion/sources/gitlab-client.ts` |
| Images | D-179, D-210; D-22 for parser changes |
| Production MCP server | D-152 |

## Related pages

- [Architecture reference](architecture.md): the entry page of How it works.
- [Status and risks](status-and-risks.md): what is proven live and which risks are open.
- [Requirements](requirements.md): the entry page of Decide.

All pages: [docs home](../index.md).
