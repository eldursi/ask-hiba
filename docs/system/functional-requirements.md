# Functional requirements

This page lists what the RAG system must do, grouped by capability. The owner, the developer and the deployer read it to check what is built, what is proven and what is open. The other requirement list is [non-functional requirements](non-functional-requirements.md).

Each requirement has a stable ID, 1 sentence that says what the system must do, and a status. Two short notes follow: how we meet it, and the evidence, which is a test path, a D- number or an ADR. The status comes from the code and tests, not from plans.

| Status | Meaning |
|---|---|
| `Implemented` | The code exists, and tests or recorded live evidence exercise it. |
| `Partial` | The code exists, but a material part is missing, off by default or never run against a real source. |
| `Planned` | Only a plan, roadmap or ADR describes it. No code exists. |
| `Unverified` | The code exists, but the repo has no test or live evidence for it. |
| `Not built (owner decision)` | Left out on purpose. The entry names the decision; a change needs a new decision. |
| `Retired` | Does not apply. The entry names the decision that retired it. |

A status has no qualifier. A limit or a missing proof goes in the evidence column.

We deploy 1 engine, the S3 Vectors engine, and we run it as an ingestion stack and a retrieval stack. Where a document and the code differ, this page follows the code and the decision log. A gap in the numbering is a requirement that does not apply. The IDs are stable. Finally, this page links to the page that owns a design instead of repeating it.

| Topic | Where it lives |
|---|---|
| Engine | ADR-0017; `RagIngestionStack` and `RagRetrievalStack` |
| Decisions | [decision log](../decision-log.md) |
| Sync design | [architecture](architecture.md) and [diagrams](diagrams.md) |
| Source lock | [domain model](../04_domain_model.md) |
| Cost cap | [alternatives and cost](alternatives-and-cost.md) |
| API protection | [architecture](architecture.md) |

---

## 1. Ingestion and source sync (`FR-ING`)

Ingestion copies the configured GitLab and Confluence content into S3 and tells the Knowledge Base to index it. It must write only what changed, and it must never treat a document it cannot read as a deletion. The requirements below follow that path from the allowlist to the resumable batches.

| ID | Status | Requirement | How we meet it | Evidence and where it lives |
|---|---|---|---|---|
| **FR-ING-01** | `Partial` | The system must import Markdown documents only from an explicit allowlist of GitLab projects. | We bundle the allowlist with the importer and require it. An empty list is a hard error. | `gitlabConfig` and `loadAllowlist` in `ingestion/handlers/config.ts`; the bundled `allowed-projects.json`; `ingestion/tests/allowlist.test.ts`, `tests/export-allowlist-synth.test.ts`. The seed corpus imports 11 of 11 documents. The importer has never run against the company GitLab. |
| **FR-ING-02** | `Implemented` | The system must write a document to S3 only when its content changed, so an unchanged document is never embedded again (invariant I1). | The planner and the scope run compare a content SHA per object. The SHA of the body and the SHA of the metadata file each gate that object's own write, so an object whose SHA matches is skipped. | `ingestion/core/plan.ts`, `ingestion/core/scope-run.ts`; `ingestion/tests/plan.test.ts`, `ingestion/tests/scope-run-batches.test.ts`; [domain model](../04_domain_model.md) (I1). |
| **FR-ING-03** | `Implemented` | The system must put a removal marker on a document that left the source, so a removed document is never cited (invariant F1). | When a document leaves the source, the scope run deletes its S3 object and its metadata file. | `ingestion/core/scope-run.ts`; `ingestion/tests/plan.test.ts`, `ingestion/tests/gitlab-scope-adapter.test.ts`; [domain model](../04_domain_model.md) (F1). |
| **FR-ING-04** | `Implemented` | The system must never treat an unreadable document as a deletion. | We mark a project or space that cannot be listed as unreadable, and it keeps its documents. The import then ends as partial. It fails and sends 1 email only when every project or space is unreadable. | D-74; `partial: true`; `ListingUnavailable` in `ingestion/core/errors.ts`; `ingestion/tests/scope-run.test.ts`, `ingestion/tests/source-isolation.test.ts`. |
| **FR-ING-05** | `Retired` | Exact-lookup rows for the identifiers a document declares in its front matter. | We retired this with the exact index. The metadata file still carries the identifiers, so evaluation drafting can use them. | [D-268](../decision-log.md#d-268), ADR-0024; `identifiers` in `ingestion/core/gitlab-content.ts` and `eval/draft-evaluation-set.ts`. No evidence. |
| **FR-ING-06** | `Partial` | The system must import selected Confluence spaces (pages as rendered HTML, into `confluence/`) with the same rules: the SHA gate, removal markers and an error when every space is unreadable. | A Confluence adapter applies the same rules to the bundled allowlist of spaces. It is off by default: while the Confluence spaces setting is empty, the importer, the data source and the alarms exist, but no sync branch runs. | `ConfluenceScopeAdapter` in `ingestion/core/confluence-scope-adapter.ts`; the bundled `allowed-spaces.json`; context `confluenceSpaces`; `infra/ingestion-stack.ts`; `ingestion/tests/confluence-scope-adapter.test.ts`, `ingestion/tests/confluence-content.test.ts`. It has never run against real Confluence pages. |
| **FR-ING-08** | `Implemented` | The system must write a typed metadata file for each indexed document in the shape the Bedrock S3 connector requires: `title`, `modified_at` in epoch seconds, `deprecated` and source provenance. | The importer writes the metadata file next to each document. | `ingestion/core/metadata.ts`; `ingestion/tests/common.test.ts`, `ingestion/tests/metadata-module.test.ts`; proven live in dev. |
| **FR-ING-09** | `Implemented` | The system must start 1 Knowledge Base ingestion job for every index request, so a job that failed later heals on the next run. | IndexSource starts the job for each request, and the importers start none. Only 1 ingestion job runs across the Knowledge Base at a time. An index request has exactly 5 keys. | `StartIngestionJob`; the keys are `source`, `importId`, `snapshotCapturedAt`, `importComplete` and `partial`; `infra/constructs/index-source-construct.ts`, `tests/index-source-construct.test.ts`. |
| **FR-ING-10** | `Partial` | The system must sync every configured source twice a day with 2 Standard Step Functions machines, as the only sync owners. | ImportSource runs 1 execution per source. IndexSource then runs 1 execution per index request. Each source has its own schedule, and the schedules stay off until `syncSchedulesEnabled` is `true`. | `SYNC_SCHEDULE_HOURS_UTC` in `infra/constructs/sync-timing.ts`; ADR-0022; [architecture](architecture.md), [diagrams](diagrams.md) section 6; `tests/architecture/sync-cadence.architecture.test.ts`, `tests/architecture/stack-ownership.architecture.test.ts`. Dev runs it on the source mock, and its live acceptance checks pass ([where it runs](system-map.md#where-it-runs)). It does not run against a real GitLab or Confluence. |
| **FR-ING-11** | `Partial` | The system must index only employee-readable GitLab projects and Confluence spaces configured for import. | We make restricted content employee-readable upstream or exclude it. The allowlists enforce the technical part. | ADR-0010 (`docs/adr/0010-index-only-employee-readable-corpus.md`); `loadAllowlist` in `ingestion/aws/allowlist.ts`. The configuration is the record, and no separate approval exists (D-269). No company source is configured yet. |
| **FR-ING-12** | `Implemented` | The system must stop citing withdrawn content: a page labelled deprecated without an edit, a confirmed deletion, and an old version whose newer version could not be read. | The scope run and the Confluence adapter mark the document, and retrieval drops documents marked `deprecated` (FR-RET-07). A stored document whose new version is held back also gets `deprecated: true`, also after 3 failed reads. | Spec rule 7, ticket 22; `ingestion/tests/plan.test.ts` (rule 7), `ingestion/tests/gitlab-scope-adapter.test.ts` (FR-ING-12), `ingestion/tests/confluence-scope-adapter.test.ts`; a live dev test; [RUNBOOK](../RUNBOOK.md) "Withdrawn content". |
| **FR-ING-13** | `Implemented` | The system must exclude a document it cannot use, raise an alarm, and continue the rest of the sync. | We hold back a document that is not UTF-8, has a malformed metadata file, has a metadata file over the cap, or fails to read in 3 runs. The importer holds a metadata file back at 921 bytes and 30 keys. We log the event, which raises the alarm. A body has no size cap. | D-25; `RAG_INGEST_HELD_BACK`; `checkBudget` in `ingestion/core/plan.ts`; `ingestion/tests/plan.test.ts`, `tests/architecture/sync-alarms.architecture.test.ts`. |
| **FR-ING-14** | `Implemented` | The system must split a source that is too large for 1 importer call into projects or spaces, and resume each one after a call stops. | ImportSource runs 1 Standard child per project or space. The importer returns `more`, `retry`, `complete` or `failed`, and it saves the state file after every batch of 25 documents. No round cap and no deadline apply, and the 12 h ImportSource timeout is the backstop. | `BATCH_SIZE` in `ingestion/core/scope-run.ts`; ADR-0022; `infra/constructs/import-batch-steps.ts`; `ingestion/tests/scope-worker.test.ts`, `ingestion/tests/scope-run-batches.test.ts`. |

---

## 2. Chunking, embedding and indexing (`FR-IDX`)

The Bedrock Knowledge Base does the parsing, chunking and embedding, and an S3 Vectors index stores the result. We pin the chunking and the embedding parameters.

| ID | Status | Requirement | How we meet it | Evidence and where it lives |
|---|---|---|---|---|
| **FR-IDX-01** | `Implemented` | The system must delegate parsing, chunking and embedding to the Bedrock Knowledge Base with semantic chunking and the embedding model from context `embeddingModelArn`. | We use semantic chunking with 512 tokens, a buffer of 1 and a breakpoint percentile of 95. The default model is Titan Text Embeddings V2, with 1024 dimensions and float32. | `SEMANTIC` chunking; ADR-0021; `infra/constructs/s3-vectors-kb-construct.ts`; `tests/architecture/stack-ownership.architecture.test.ts` ("owns the S3 Vectors index with the pinned parameters"). |
| **FR-IDX-02** | `Implemented` | The system must store vectors in an S3 Vectors index behind a classic `VECTOR` Knowledge Base, with 1 single-prefix data source per indexed prefix (`gitlab/`, `confluence/`). | The Knowledge Base construct creates 1 data source for each indexed prefix. | `infra/constructs/s3-vectors-kb-construct.ts`, `INDEXED_PREFIXES` in `infra/config.ts`; `tests/architecture/stack-ownership.architecture.test.ts` ("one single-prefix data source per indexed prefix"). |
| **FR-IDX-03** | `Implemented` | The system must keep the state files (`ingestion-state/<source>/...`) outside the indexed prefixes, so the Knowledge Base never crawls them. | The list of indexed prefixes leaves out the state folder. | `INDEXED_PREFIXES` in `infra/config.ts` leaves out `ingestion-state/`; `ingestion/README.md`. |
| **FR-IDX-05** | `Implemented` | The system must combine keyword (BM25) and vector retrieval with reciprocal rank fusion (RRF). | The hybrid retriever sends 1 query with a vector part and a keyword part. | `hybridRetriever`, `QueryVectors` in `src/implementations/s3vectors/hybrid-retrieval.ts`; ADR-0017; `hybrid-retrieval.test.ts`, `tests/hybrid-search-index.test.ts`; a live dev test; the A/B result in [alternatives and cost](alternatives-and-cost.md#accuracy-evidence). |

---

## 3. Retrieval and routing (`FR-RET`)

A question first passes the cost guard, then retrieval, then generation. Three requirements are retired with the exact lookup.

| ID | Status | Requirement | How we meet it | Evidence and where it lives |
|---|---|---|---|---|
| **FR-RET-01** | `Retired` | Deterministic identifier classification of each Question. | We retired it with the exact lookup. Hybrid retrieval finds identifiers in the document text. | [D-268](../decision-log.md#d-268), ADR-0024. No evidence. |
| **FR-RET-02** | `Retired` | The exact-identifier lookup, with a fault that does not stop the answer. | We retired it. There is no exact table and no lookup fault. | [D-268](../decision-log.md#d-268); `lookupFault`. No evidence. |
| **FR-RET-03** | `Retired` | Uncited exact hits returned as `related` links. | We retired it. The API response has no `related` field. | [D-268](../decision-log.md#d-268). No evidence. |
| **FR-RET-04** | `Implemented` | The system must authorize a Question through the cost guard before retrieval, and 1 Question must use 1 cap unit however many calls it makes. | The router runs the cost guard, then retrieval, then the model call. | `steps` in `router.ts`; `Converse`; `src/modules/router/router.test.ts`, `src/implementations/bedrock/converse-generation.test.ts`. |
| **FR-RET-05** | `Implemented` | The system must expose answer generation behind 1 `AnswerGeneration` interface, with 1 production implementation and a fake that pass 1 shared test suite. | The production implementation is `ConverseGeneration`. | `src/modules/interfaces/answer-generation.ts`, `src/compose.ts`; `src/implementations/bedrock/answer-generation-fake-contract.test.ts`, `tests/architecture/interface-fake-coverage.architecture.test.ts`. |
| **FR-RET-06** | `Implemented` | The system must let an operator set the retrieval breadth (top-k) without a code change, with a default of 12. | A deploy setting sets the breadth, and the code carries the default. | Context `numberOfResults` sets `NUMBER_OF_RESULTS`; `DEFAULT_NUMBER_OF_RESULTS = 12` in `hybrid-retrieval.ts`; `tests/architecture/stack-ownership.architecture.test.ts`. |
| **FR-RET-07** | `Implemented` | The system must suppress documents flagged `deprecated: true` by default, with an environment toggle to turn the filter off. | Retrieval filters out documents flagged as deprecated unless the toggle turns the filter off. | The filter `deprecated: { $ne: true }` in `hybrid-retrieval.ts`; `SUPPRESS_DEPRECATED` in `src/compose.ts`; `src/implementations/s3vectors/hybrid-retrieval.test.ts`. |
| **FR-RET-11** | `Partial` | The system must rerank retrieved passages before generation. | We call Bedrock Rerank in eu-central-1, only when a reranker model is set. It is off by default, because eu-west-1 has no Rerank. | `converse-generation.ts`; `RERANK_REGION` in `contracts/runtime-constants.ts`; context `rerankerModelArn`. Ticket 21 measures it. No test proves a gain. |

---

## 4. Answering, grounding and the API contract (`FR-ANS`)

Every answer ends in 1 gate. The gate checks grounding, resolves citations and refuses when it cannot ground the answer. The same section sets the shape of every API response and the limits on a request.

| ID | Status | Requirement | How we meet it | Evidence and where it lives |
|---|---|---|---|---|
| **FR-ANS-01** | `Implemented` | The system must send every answer through the single `AnswerPolicy.finalise`, the only grounding check, so no path ships an ungrounded answer. | The router calls the answer policy for every answer. | `src/modules/answering/answer-policy.ts`, `src/modules/router/router.ts`; `answer-policy.test.ts`, `src/modules/serving/handler.test.ts`. |
| **FR-ANS-02** | `Implemented` | The system must return a refusal, not a guess or a block page, when it cannot ground an answer (invariant R1). | A refusal is HTTP 200 with `refused: true` and a fixed text. A reply that the Non-answer check judges a non-answer is also `refused: true`, with the model's own reply as its text and no citations. A guardrail block of the question is also a 200 with `refused: true`, and it has its own text. The chat shows that text under "Outside what I can answer", chosen by an exact match. | `"I couldn't find an answer to this in the docs."` is `REFUSAL_TEXT`; `GUARDRAIL_BLOCK_TEXT`; contract `guardrailBlockText`; D-294; `answer-policy.test.ts`, `handler.test.ts`, `scripts/quick-check.mjs`. |
| **FR-ANS-03** | `Implemented` | The system must enforce contextual grounding through a Bedrock Guardrail set to BLOCK only, at a configurable threshold (default 0.7). | The guardrail carries a grounding filter that blocks. The grounding call receives the source, the query and the answer. | `infra/constructs/query-guardrails.ts` (`GROUNDING` filter, `BLOCK`); `src/implementations/bedrock/guardrails-grounding.ts`; `tests/architecture/query-api.architecture.test.ts` ("synthesizes the Guardrail GROUNDING filter with Action BLOCK"). |
| **FR-ANS-04** | `Implemented` | The system must turn a grounded non-answer ("I couldn't find this in the docs") into a refusal with the Non-answer check. | The check runs on every grounded answer. When the check is unavailable, the grounded answer ships unchecked. | `bedrock-non-answer-check.test.ts`, `answer-policy.test.ts`; ADR-0008 (live-verified 3 of 3). |
| **FR-ANS-05** | `Implemented` | The system must return only citations that resolve to a retrieved passage, show 1 number per source, and refuse when no citation resolves (invariant C1). | We drop a citation that has no matching passage. Citations from the same source share 1 number, and when a passage has no source URI, the same title and text share 1 number. We write each number into the answer text as a marker. | `resolveCitations` in `answer-policy.ts` drops a citation whose `passageRef` has no passage; `sourceUri`; `addMarkers` writes ` [n]` (D-264); `answer-policy.test.ts`, `src/modules/serving/handler.test.ts`; [domain model](../04_domain_model.md) (C1). |
| **FR-ANS-06** | `Implemented` | The system must return a response v2 envelope on every `/query` response: `latencyMs` and `traceId`, plus `contextUsagePercent` and `index: { updatedAt, stale, partial }` on answers. | The handler builds the envelope for every routed response and audit record. An API-entry rejection (bad secret, origin, content type or JSON) returns only `error` and `kind`. | `src/modules/serving/handler.ts`; `handler.test.ts`, `scripts/quick-check.mjs`. |
| **FR-ANS-07** | `Implemented` | The system must map every typed domain error to an HTTP status and never throw across a module boundary. | A cost error gives 429, a Content pause gives 503, a backend error gives 502 and a timeout gives 504. The API entry returns 400 for invalid input. | `statusForError` and `assertNever` in `handler.ts`; `src/core/result/result.ts`; `tests/architecture/no-aws-in-core.architecture.test.ts`. |
| **FR-ANS-08** | `Implemented` | The system must validate and bound the request at the API entry: a JSON object with non-empty `text` of at most 4000 characters. | The API entry checks the request. The grounding check sees at most the first 1,000 characters. | `src/implementations/serving/lambda-handler.ts`; `QUERY_MAX_CHARS` in `guardrails-grounding.ts`; `src/implementations/serving/lambda-handler.test.ts`. |
| **FR-ANS-09** | `Partial` | The system must answer multi-turn follow-ups with the earlier turns as context. | A follow-up sends a session id. We read the last 6 turns from the conversation table and rewrite the question into a standalone one for retrieval. The paragraphs after this table give the detail. | `x-rag-session-id`; `ConverseGeneration`; setting `conversationWindowTurns`; `ConversationTable`; `conversation-expiry.test.ts`. Live in dev for a stale id, a follow-up and an expired id. Open: mode `secret-header`. |
| **FR-ANS-10** | `Not built (owner decision)` | The system must stream answers to the chat UI. | We did not build it. The API Gateway REST API precludes streaming. | ADR-0019. No evidence, and no code. |
| **FR-ANS-11** | `Implemented` | The system must answer from a stale, never-synced or unreadable index and say so. Only the Content pause blocks (503 `content/paused`). | Every answer and refusal carries the index state. The index is `stale` when its `updatedAt` is `null` or older than the warning age, which defaults to 48 hours. | `index: { updatedAt, stale, partial }`; `indexWarnAfterHours`; `handler.test.ts`, `tests/architecture/query-response-contract.architecture.test.ts`, `frontend/packages/backstage-plugin-rag/test/chat/answer-view.test.ts`. A completed real sync followed by 48 hours without one is not proven. |
| **FR-ANS-12** | `Implemented` | The system must refuse a question that looks like a prompt attack, and must mask 6 types of personal data in an answer. | The input-output guardrail runs in the model call. A refusal is a 200 with `refused: true` and the guardrail text. Names, emails, phones and usernames are not masked. NFR-SEC-15 and NFR-SEC-17 cover the security side. | `InputOutputGuardrail`, `OUTPUT_PII_ENTITIES`, `GUARDRAIL_BLOCK_TEXT`; ADR-0008; `handler.test.ts`, `tests/architecture/guardrail-version.architecture.test.ts`, `converse-generation.test.ts`. Output masking in an answer is not proven live. |

### How follow-ups work (FR-ANS-09)

In mode `secret-header`, we sign the session id for 1 signed-in User. The user binding in mode `secret-header` is open, and dev runs mode `none`.

A session expires logically 24 h after its last saved turn. A read returns no history when `ttl` is expired (`ttl <= now`), missing or invalid. The turn then starts a new session id, and its save sets a fresh 24 h `ttl`.

We tested this live in dev with 3 cases:

- **Stale id:** a made-up id in `x-rag-session-id` answered 200 with a new session and `sessionRestarted: true` ([owner checklist](../owner-checklist.md) row 7.1).
- **Follow-up:** the question "What is its escalation path?" came after a question on the incident process. It answered in context with 1 citation. `ConversationTable` held 2 turns, and the audit record said `sessionRestarted: false`.
- **Expiry:** an expired session started a new session with `sessionRestarted`.

Two requests at the same moment in 1 session do not lose a turn. The save is conditional on the last turn number. On a conflict, it reads again, adds the turn after the stored turns and retries once. A second conflict loses that turn. The answer still returns, and `sessionSaveFailed` is set on the audit record.

| Topic | Where it lives |
|---|---|
| Header and binding | `SESSION_HEADER` in `src/implementations/serving/lambda-handler.ts` and `contracts/http-headers.ts`; `src/modules/serving/session-binding.ts` |
| Generation and store | `converse-generation.ts`, `dynamo-conversation-store.ts` |
| Frontend | `frontend/packages/backstage-plugin-rag/src/chat/conversation.ts` |
| Tests | `src/modules/router/router.test.ts` ("continues the caller session: generation gets its history, and the answer returns the session"; "another user's token starts a new session: 200, never a 4xx, and the mismatch is in the audit record"); `frontend/packages/backstage-plugin-rag/test/chat/useRagConversation.test.tsx`; `conversation-expiry.test.ts` |
| Conflict handling | D-234, `dynamo-conversation-store.ts`; [failure-modes](failure-modes.md) Q7.18 |

---
## 5. Evaluation and feedback (`FR-EVAL`)

We measure answer quality against a categorized Evaluation set of real questions with expected sources. This section also covers user feedback and the deploy Quick check.

| ID | Status | Requirement | How we meet it | Evidence and where it lives |
|---|---|---|---|---|
| **FR-EVAL-01** | `Partial` | The system must keep a categorized Evaluation set (factual, exact-identifier, multi-hop, refusal) of real questions with expected sources. | The starter set holds 28 cases: 15 factual, 8 exact-identifier, 3 refusal and 2 multi-hop. They run over the sample corpus and the Confluence samples. | `eval/evaluation_set.json` in `eval/`; `sample-corpus/`, `sample-confluence/`. The Deployer drafts the real set and the Owner approves each case (`DEPLOYER.md` section 5, check 8; D-226). |
| **FR-EVAL-02** | `Implemented` | The system must score retrieval accuracy deterministically: the expected source document must appear among the cited sources. | The scorer checks for a citation hit, and it reaches the system through `/query` only. | `citesSource` in `eval/live-runner.mjs`, called by `scoreCase` in `eval/scoring.ts`; `eval/scoring.test.ts`. |
| **FR-EVAL-03** | `Implemented` | The system must score refusal correctness, and report a refusal case that was not exercised as a failure. | An out-of-corpus Question must refuse. A case with no observed refusal fails. | An observation with no `refused` value fails in `scoreCase`, `eval/scoring.ts`; `eval/score.ts`; `eval/scoring.test.ts`. |
| **FR-EVAL-04** | `Implemented` | The system must compare per-category accuracy with the pass marks and exit non-zero when a category with a pass mark falls below it. | This is the CI regression check. | `aggregate` in `eval/scoring.ts`; `eval/pass_marks.json`; the exit code in `eval/score.ts`; `eval/scoring.test.ts`. |
| **FR-EVAL-05** | `Partial` | The system must run the Evaluation set end to end against a deployed `/query` and score citation source and refusal per category. It checks no keyword. | The live runner posts each case to the deployed API. | `eval/run_live_eval.mjs`, `eval/live-runner.mjs`, `pnpm run eval:live`. The pass marks are placeholders (FR-EVAL-10). |
| **FR-EVAL-06** | `Partial` | The system must score answer quality (faithfulness, answer relevancy, context precision and recall) with an Eval judge. | We call the AgentCore built-in Eval judges. They are opt-in. Faithfulness gates a case at 0.75 or lower. Correctness, relevance and the Refusal label are reported. | `eval/agentcore-judges.ts`; `pnpm run eval:score --judge agentcore`; `eval/agentcore-judges.test.ts`. Not calibrated against human labels. No context precision or recall scorer ([RAG quality roadmap](../14_rag_quality_roadmap.md) R5). |
| **FR-EVAL-07** | `Partial` | The system must run the Evaluation scorer as a CI job on every change. | A CI job proves that the scorer fails on a fixture below the pass mark. It scores the observations when they are set. | The `eval-gate` job (validate stage) in `.gitlab-ci.yml`; `$EVAL_OBSERVATIONS`. No pipeline runs the live Evaluation set per change. |
| **FR-EVAL-08** | `Implemented` | The system must capture per-answer user feedback as a source of new Evaluation set cases, without affecting the answer path. | A feedback endpoint takes the trace id, a thumbs up or down, an optional comment, and on a thumbs down an optional category of 4 keys. It writes to the feedback table with a put only, and it stores no source IP. | `POST /feedback` with `traceId`, `up` or `down`; `FeedbackTable`, `PutItem`; `src/modules/serving/feedback-handler.ts`, `dynamo-feedback.ts`; D-268; `feedback-handler.test.ts`; Bruno step 9. |
| **FR-EVAL-09** | `Implemented` | The system must provide a deploy Quick check of the live contract. | The Quick check asserts 3 things: a grounded question gives a cited, unrefused answer with the v2 envelope, an out-of-corpus question refuses, and empty text is rejected. | `scripts/quick-check.mjs`, `pnpm run quick-check`; `tests/quick-check-script.test.ts`. |
| **FR-EVAL-10** | `Partial` | The system must report each Evaluation set category against its pass mark. A score below a pass mark blocks no release. | The marks are in the table below. | `eval/pass_marks.json`; `aggregate` in `eval/scoring.ts`; `eval/live-runner.mjs`; D-213. Open: the Owner calibrates the pass marks on the real-corpus Evaluation set (D-226). |

The answer-quality pass marks come from `eval/pass_marks.json` (FR-EVAL-10):

| Category | Pass mark |
|---|---|
| `factual` | 0.8 |
| `exact-identifier` | 0.9 |
| `multi-hop` | 0.6 |
| `refusal` | 1.0 |

These marks are placeholders until the owner calibrates them against the real Evaluation set (FR-EVAL-01). They serve 2 checks. The CI regression check uses them (FR-EVAL-04). The live Evaluation (FR-EVAL-05) checks each category against the same file, exits 2 on an inconclusive run and has no overall floor. Faithfulness and relevance scoring by the Eval judges is `Partial` (FR-EVAL-06) and opt-in.

---

## 6. Frontend and UX (`FR-UX`)

The chat runs only inside Backstage. A framework-agnostic client talks to the API, the plugin renders answers with their citations, and a backend plugin checks sign-in and limits the load.

| ID | Status | Requirement | How we meet it | Evidence and where it lives |
|---|---|---|---|---|
| **FR-UX-02** | `Implemented` | The system must provide a framework-agnostic client for `/query` and `/feedback` that never throws and returns a discriminated result. | The plugin package holds the client. | `frontend/packages/backstage-plugin-rag/src/chat/client.ts`; `frontend/packages/backstage-plugin-rag/test/chat/client.test.ts`. |
| **FR-UX-03** | `Retired` | A standalone chat UI (Vite SPA) as a local dev harness. | We retired it. The chat runs only inside Backstage. | [D-242](../decision-log.md#d-242). No evidence. |
| **FR-UX-04** | `Partial` | The system must ship the same experience as a Backstage plugin. | The plugin package holds the chat. | `frontend/packages/backstage-plugin-rag/`; `frontend/packages/backstage-plugin-rag/test/plugin.test.ts`. It is not installed in a real Backstage host. |
| **FR-UX-05** | `Implemented` | The system must render each citation with its number and its title as a link to the source. | Each source is a small chip under the answer. A `[n]` marker in the answer text links to source n. The chip shows no snippet and no freshness date, and the modified time and the snippet stay in the wire type. | Remark plugin `citationLinker` ([D-271](../decision-log.md#d-271)); `modifiedAt`, `snippet`; `CitationCard.tsx`, `toCitationView` in `answer-view.ts`; `test/chat/answer-view.test.ts`, `test/chat/RagChat.test.tsx` in the plugin. |
| **FR-UX-06** | `Implemented` | The system must let a user report a problem with an answer: thumbs up or down, an optional category and a comment. | A feedback control sits with each answer. | `FeedbackControl.tsx`; `test/chat/RagChat.test.tsx` in the plugin. |
| **FR-UX-07** | `Retired` | A "Related pages" list of `related` links after the citations. | We retired it. The client and the answer view have no `related` field. | [D-268](../decision-log.md#d-268). No evidence. |
| **FR-UX-08** | `Implemented` | The system must show the Spend stop under its own error title, "Paused: spending limit", not "Daily limit reached". | The plugin maps the Spend stop error to its own title and tone. | `errorTitle` and `errorTone` in `src/chat/types.ts` of the plugin; `test/chat/contract.test.ts`, `test/chat/answer-view.test.ts` in the plugin. |
| **FR-UX-09** | `Implemented` | The Backstage backend plugin must check sign-in before a question goes to the API, and must limit `/query`. | Per user, it allows 1 question in flight and 10 a minute (burst 5). In total, it allows 18 in flight. It retries a gateway 500 once, then returns 503. | `frontend/packages/backstage-plugin-rag-backend/src/router.ts`; `frontend/packages/backstage-plugin-rag-backend/test/router.test.ts`. Not installed in a real Backstage host. |

---

## 7. Cost control, access and operations (`FR-OPS`)

We cap the questions per day for the whole organization, set the Spend stop automatically when the monthly budget threshold is breached, audit every request, and alarm on failures. For why the cap exists, see [alternatives and cost](alternatives-and-cost.md). `DEPLOYER.md` holds the values, and the [RUNBOOK](../RUNBOOK.md) holds the actions.

| ID | Status | Requirement | How we meet it | Evidence and where it lives |
|---|---|---|---|---|
| **FR-OPS-01** | `Implemented` | The system must enforce an org-wide daily question cap, with no per-team logic. | We read the Spend stop with a strongly consistent read, then make 1 atomic conditional counter update. NFR-SCALE-03 holds the cap values. | D-138; `dynamo-cost-guard.ts`; `dynamo-cost-guard.test.ts` (dev cap 10); ADR-0005, ADR-0007. |
| **FR-OPS-02** | `Implemented` | The system must block every Question that costs money, with HTTP 429, as soon as the Spend stop is set. | The cost guard blocks the question. The Spend stop does not stop ingestion spend (NFR-OPS-07). | `dynamo-cost-guard.ts`; [RUNBOOK](../RUNBOOK.md) "Spend stop"; proven live in dev. |
| **FR-OPS-03** | `Implemented` | The system must count every fresh guarded retrieval and generation attempt, also when the caller repeats a request key. | The request key links audit records only. There is no transaction. | D-138; `src/modules/serving/handler.test.ts`, `src/modules/router/router.test.ts`; ADR-0007. |
| **FR-OPS-04** | `Implemented` | The system must set the Spend stop automatically when the monthly AWS Budgets threshold is breached. | AWS Budgets notifies SNS, and SNS invokes the Budget watcher Lambda. The daily budget only alerts OpsAlerts. | `infra/constructs/cost-control-construct.ts`; D-84; `tests/budget-watcher.test.ts`, `tests/architecture/cost-controls.architecture.test.ts`. |
| **FR-OPS-05** | `Implemented` | The system must audit every `/query` request, including requests the API entry rejects. | We write a record to a log group with fixed retention. The record holds the timestamp, source IP, Question text, outcome and status. A routed request adds the error kind, trace id, latency, retrieved sources and cited URIs. We refuse an answered request when its audit write fails. A rejected request logs best effort. | `traceId`, `latencyMs`, `retrievedSources`; [data-flow inventory](data-flow-inventory.md); ADR-0019; `handler.test.ts`, `lambda-handler.test.ts`; `cloudwatch-audit-log.ts`. |
| **FR-OPS-06** | `Implemented` | The system must keep `/query` and `/feedback` on a public REST API with no resource policy and no IP allowlist, bounded only by throttling, reserved concurrency and the daily cap. | The owner accepted this risk. [architecture](architecture.md) describes the 2 modes. | `infra/constructs/query-api-construct.ts`; ADR-0019; `tests/architecture/query-api.architecture.test.ts`. |
| **FR-OPS-07** | `Implemented` | The system must raise alarms to a shared SNS topic for API 5xx, query-Lambda errors, throttles and p95 duration, the sync schedule DLQ, sync failures, per-document Knowledge Base failures and Budget watcher errors. | The topic gets an email subscription only when an alert email is set, and AWS must confirm it. The [RUNBOOK](../RUNBOOK.md) lists alarm names and first actions. | `infra/constructs/ops-alarm.ts` and the constructs that call it; context `opsAlertEmail`; `tests/architecture/observability.architecture.test.ts`. |
| **FR-OPS-08** | `Implemented` | The system must let an Owner force a corpus re-ingest and roll back a deployment through documented procedures. | The RUNBOOK documents both procedures. | [RUNBOOK](../RUNBOOK.md) sections "Re-ingest / refresh the corpus" and "Rollback". |
| **FR-OPS-09** | `Partial` | The system must deploy production only through CI behind a manual approval gate that shows `cdk diff`. Laptops deploy dev only. | Two CI jobs, a review and a production deploy, are both manual. | `deployment:review` and `deployment:production` in `.gitlab-ci.yml`; `scripts/deploy-production.ts`, `infra/production-deploy-guard.ts`; `tests/production-deploy-guard.test.ts`. The pipeline has not run yet. |
| **FR-OPS-10** | `Implemented` | The system must let an Owner pause all answers with the Content pause while a page must disappear at once (HTTP 503 `content/paused`). Resume works only after the Owner records that the withdrawn content is gone. | A script sets the pause, and the query Lambda reads it. | `scripts/content-pause.ts` (`controlCommand`); `dynamo-freshness-check.ts`; `tests/content-pause.test.ts`, `handler.test.ts`; [RUNBOOK](../RUNBOOK.md) "Content pause". |
| **FR-OPS-11** | `Implemented` | The system must ship a Bruno collection of 8 requests, so a person can call the deployed API by hand. | The collection lives in the repo, and a README explains it. | `bruno/rag-system/`, `bruno/README.md`; `tests/bruno-collection.test.ts`; 7 of 8 requests ran in a live dev test. Not proven live: the wrong-shared-secret request (mode `secret-header`) and the thumbs-down request. |

---
## 8. Acceptance criteria (top requirements)

These are the requirements whose failure would most directly break the product charter: grounded, cited answers, given safely and at a bounded cost. Each criterion below states the behavior in plain words, and the "Where it lives" line names the tests and the code.

### FR-ING-02 — SHA-gated idempotent writes

- When a document's bytes are unchanged since the last run, the sync reports it as `unchanged` and issues **no** S3 write for the body or the metadata file.
- When a document has only a cosmetic change (CRLF, trailing whitespace, a front-matter-only edit), we do **not** rewrite the body object.
- When the content really changes, exactly 1 write occurs per object whose content changed (the body, the metadata file or both), and the sync state records the new content SHA.

Where it lives: `PutObject`; verified by `ingestion/tests/plan.test.ts`, `ingestion/tests/scope-run.test.ts`.

### FR-ING-03 — Removal markers

- When a document is in the previous sync state and absent from the current listing, we delete its S3 object and its metadata file.
- When a document exists but failed to fetch in this run, we **preserve** it and do not mark it removed.

Where it lives: verified by `ingestion/tests/scope-run.test.ts`, `ingestion/tests/plan.test.ts`, `ingestion/tests/gitlab-scope-adapter.test.ts`.

### FR-IDX-01 — Pinned chunking & embedding parameters

- The synthesized Knowledge Base declares the Titan Text Embeddings V2 model, with dimension 1024 and float32.
- The data source declares semantic chunking with 512 tokens, a buffer of 1 and a breakpoint percentile of 95.
- An architecture test catches a change to these parameters, so they never change unnoticed.

Where it lives: `amazon.titan-embed-text-v2:0`; `SEMANTIC`, `maxTokens: 512`, `bufferSize: 1`, `breakpointPercentileThreshold: 95`; verified by `tests/architecture/stack-ownership.architecture.test.ts`.

### FR-RET-05 — Answer generation sits behind 1 interface

- The production implementation and the fake implement the same interface and pass 1 shared test suite.
- The interface has 1 production implementation, so it marks a boundary only, and no second implementation swaps in.
- No module outside the implementations folder imports an AWS SDK package.

Where it lives: `ConverseGeneration`, `FakeAnswerGeneration`, `AnswerGeneration`; D-203; ADR-0012; `src/implementations/**`; verified by `tests/architecture/interface-fake-coverage.architecture.test.ts`, `tests/architecture/no-aws-in-core.architecture.test.ts`, `src/compose.test.ts`.

### FR-RET-07 — Deprecation suppression

- The hybrid query drops documents marked `deprecated: true`, unless the toggle turns the suppression off.
- Every indexed document carries a `deprecated` attribute, so the filter cannot drop live documents for a missing key.

Where it lives: `QueryVectors` with `$ne`; `SUPPRESS_DEPRECATED=false`; verified by `src/implementations/s3vectors/hybrid-retrieval.test.ts`, `ingestion/core/metadata.ts` + `ingestion/tests/common.test.ts`.

### FR-ANS-01 / FR-ANS-02 — One grounding gate, refusal

- Every answer passes through the answer policy before it leaves the Router.
- An empty answer text, zero passages, or zero resolvable citations produce the canonical refusal **before** any Guardrails call.
- A refusal is HTTP 200 with `refused: true` and an empty `citations` array. It is never a 4xx or 5xx and never a block page.

Where it lives: `AnswerPolicy.finalise(question, answerText, evidence)`; verified by `src/modules/answering/answer-policy.test.ts`, `src/modules/serving/handler.test.ts`, `scripts/quick-check.mjs`.

### FR-ANS-03 — Grounding enforced BLOCK-only

- The synthesized Guardrail carries a grounding filter that blocks and is enabled. It is never detect-only.
- The grounding check receives **all three** inputs: the Question, the answer and the Evidence. Contextual grounding rejects a call without the `query` qualifier, which we found live.
- The runtime implementation refuses the answer on a detected grounding block, even if the guardrail config changes.

Where it lives: `GROUNDING` filter with `action: 'BLOCK'` and `enabled: true`; `Grounding.check`; the Question is Bedrock's `query` qualifier; ADR-0008; verified by `tests/architecture/query-api.architecture.test.ts`, `src/implementations/bedrock/guardrails-grounding.test.ts`.

### FR-ANS-04 — Deterministic refusal (Non-answer check)

- After grounding passes, we classify a model-generated answer as ANSWERED or NO_ANSWER. Only an explicit NO_ANSWER refuses.
- On NO_ANSWER, the response is `refused: true` with no citations. Its text is the model's own reply, not the fixed refusal text.
- If the check's backend fails, the already-grounded answer ships unchecked.
- The check runs on every grounded answer when it is wired, because every answer is generated.
- The out-of-corpus revenue case refuses on repeated runs. We measured 3 of 3, and `eval:live` refusal 2 of 2 across runs.

Where it lives: `REFUSAL_TEXT`; D-294; ADR-0008; verified by `src/implementations/bedrock/bedrock-non-answer-check.test.ts`, `src/modules/answering/answer-policy.test.ts`.

### FR-ANS-05 — Citation integrity (C1)

- We drop a citation that does not resolve to a passage, and we never return it.
- Citations from the same source share 1 number and appear once. A passage with no source URI is keyed by its title and text.
- The answer text carries markers that match the numbers in the returned citation list.
- If no citation resolves, the answer refuses rather than ship uncited.

Where it lives: `passageRef`, `sourceUri`, the ` [n]` marker (D-264); verified by `src/modules/answering/answer-policy.test.ts`.

### FR-ANS-06 — Response v2 envelope

- Every routed response, answer **and** error, carries `latencyMs` and `traceId`. An API-entry rejection returns only `error` and `kind`.
- Answers additionally carry `refused`, `index` and `contextUsagePercent`. The percent is the number of citations in the response (each source counted once) divided by the number of retrieved passages, times 100 and rounded. It is 0 when nothing was retrieved or cited.
- The trace id is the API Gateway request id when present, otherwise a minted UUID, and it matches the trace id on the audit record.

Where it lives: verified by `src/modules/serving/handler.test.ts`, `scripts/quick-check.mjs`.

### FR-EVAL-04 — Category pass marks

- We compare per-category accuracy against the pass marks. A category with no pass mark is **reported only**.
- Any category below its pass mark sets the overall result to failed, and the runner exits non-zero.
- A refusal case that could not be exercised counts as failed, not skipped.

Where it lives: `eval/pass_marks.json`; verified by `eval/scoring.test.ts`, `eval/score.test.ts`.

### FR-EVAL-05 — Live end-to-end eval

- Each case posts its question text to the deployed `/query`.
- A non-refusal case passes only when it is not refused and the expected source is cited. No keyword check exists.
- The runner gates per category on the pass marks, which are placeholders. A category below its pass mark exits 1. A run with a case that gave no answer is inconclusive and exits 2.

Where it lives: `eval/pass_marks.json`; verified by `tests/live-eval-script.test.ts` (live-runner tests). A sample-corpus run is recorded in [D-19](../decision-log.md#d-19). A company-corpus run is not yet recorded.

### FR-OPS-01 / FR-OPS-03 — Org-wide cap and paid attempts

- Authorization is 2 calls with no transaction. First, a strongly consistent read of the Spend stop item. Then 1 conditional update of the day counter that succeeds only while the count is below the cap.
- When `engaged` is present and not exactly `false`, the guard returns `blocked` with cause `spend-stop` and does not touch the counter. When the counter update fails its condition, the guard returns `blocked` with cause `cap`.
- A non-positive cap blocks before any call. A failed Spend stop read, or an ambiguous counter failure such as a 500 or a timeout, returns typed unavailable and never starts retrieval. The code retries only a throttled counter update, with full jitter and at most 2 retries.
- Every fresh attempt counts once, even when the caller repeats its request key. We write that key to audit records only.

Where it lives: D-138; `GetItem`, `UpdateItem` (`count < cap`), `ConditionalCheckFailedException`; verified by `src/implementations/dynamo/dynamo-cost-guard.test.ts`.

### FR-OPS-05 — Audit completeness

- An answered, refused or failed Question writes an audit record. An audit-write failure on that path **refuses the request** and returns the audit error.
- A request rejected at the API entry (bad JSON, missing text, oversize text) writes a best-effort `rejected` record, and it never turns a 400 into a 500.

Where it lives: verified by `src/modules/serving/handler.test.ts`, `src/implementations/serving/lambda-handler.test.ts`.

### FR-OPS-06 — Public API, no IP allowlist

- The REST API has no resource policy. Backstage is the intended route, not an enforced boundary.
- We refuse an answered request when its audit write fails, and we log rejected requests best effort.

Where it lives: ADR-0019; the confidentiality risk is in the [system map](system-map.md#read-this-first-access-and-status); verified by `tests/architecture/query-api.architecture.test.ts`.

---

## 9. Where requirements are undefined or contradict the code

Five gaps remain between what the requirements say and what we can prove.

1. **Answer quality is defined only by placeholder pass marks (FR-EVAL-10).** Open.
    - The scorer checks the retrieval hit and a binary refusal flag.
    - The AgentCore Eval judges score faithfulness, correctness and relevance, but are not calibrated.
    - Context recall has no scorer.
    - The pass marks stay placeholders until the owner calibrates them against the real Evaluation set.
    - Where it lives: `eval/scoring.ts`, `eval/agentcore-judges.ts`, `eval/pass_marks.json`.
2. **The Evaluation set does not cover the real corpus.** It holds 28 starter cases over the sample corpus and the Confluence samples, while the stated target is about 100–150 owner-curated cases. The Deployer drafts the real set after the first sync. Every quality claim in the docs rests on those 28 cases. Where it lives: `eval/evaluation_set.json`, `sample-corpus/`, `sample-confluence/`, `DEPLOYER.md` section 5 check 8, D-226.
3. **Some capabilities are switched off by default.** Confluence import and the 2 Step Functions sync machines are built. They stay inert until `confluenceSpaces` or `gitlabProjects` is set and `syncSchedulesEnabled` is `true`. Where it lives: `infra/ingestion-stack.ts`.
4. **The corpus is text only.** No requirement covers images or attachments. Attachments are future work, and images are excluded for now (section 10, "Future work, not MVP").
5. **No requirement covers per-user identity, per-document authorization, or PII handling of stored data.**
    - We defer identity and ACLs on purpose.
    - The input-output guardrail masks 6 types of personal data in answers.
    - No requirement covers PII in the corpus, in Question text (written verbatim to the audit log), or in feedback comments.
    - Where it lives: ADR-0019, ADR-0010, `docs/system/data-flow-inventory.md`, which lists where personal data goes.

---

## 10. Not required (by decision)

We left these out on purpose. Adding one starts with a new decision.

- **Jira.** There is no Jira source. Source: D-47; `tests/removed-features.test.ts` keeps it out.
- **Document-level access control.** We index only employee-readable pages instead. Source: ADR-0010, AGENTS.md rule 7.
- **Webhooks or real-time sync.** The owner decided that 1 sync a day is enough (plan decision OD8). The code syncs more often, twice a day ([times](architecture.md#the-ingestion-path-end-to-end)). A webhook adds a public route and a GitLab Premium dependency. Source: owner, spec "Out of Scope".
- **Per-team cost.** The cost cap is org-wide only. Source: ADR-0005, AGENTS.md rule 6.
- **IP allowlist.** There is none. Source: D-48, ADR-0019; `query-api.architecture.test.ts` "keeps no allowedCidrs or aws:SourceIp gate in code, scripts or deployment config".
- **Non-EU models.** We refuse `global.` and non-EU profiles at deploy. Source: D-45, AGENTS.md rule 1.
- **Attachments.** We do not import attachments. Source: D-71; `tests/removed-features.test.ts`.

### Future work, not MVP

The owner wants these after the MVP. Each one starts with a new decision.

- **Attachments.** We would index the text attachments of a page (PDF, Word, Excel) and diagram source files (draw.io), not only the page text. The Bedrock default parser already reads PDF, Word and Excel text. The importer accepts only UTF-8 text, and it holds back a body that is not UTF-8, so attachments need their own path for binary files. Each attachment needs a metadata file that points to its parent page. This reverses D-71, which exports no attachments. Where it lives: `ingestion/sources/gitlab-client.ts`.
- **Images, to be considered later.** The owner excluded images and video for now. Today the default parser keeps only the alt text of an image (D-179). Open questions before images come back:
    - The answer has no field for an image, and there is no authenticated route to serve one. Public image links are not acceptable while `apiProtection` is `none`.
    - Each vision-model call adds cost and run time, with no per-run limit.
    - The page SHA misses an image that changes while the page text stays the same.
    - A generated image description raises grounding and prompt-injection questions.
    - EU options are limited. Nova Multimodal Embeddings is US East only. BDA as a KB parser in the EU is unconfirmed. Titan Multimodal Embeddings accepts only 256 text tokens. A KB parser change cannot change in place (D-22).
- **An MCP server.** Coding tools would ask the corpus through the Model Context Protocol. The owner decided: only our own server, Cursor and Kiro first, hosted on AgentCore Gateway.
