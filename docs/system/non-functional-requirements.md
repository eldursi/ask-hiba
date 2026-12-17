# Non-functional requirements

This page lists how well HIBA must behave: quality, speed, freshness, scale, cost, reliability, security and operations.
The owner and the deployer read it to see each target, whether the system meets it, and where no target exists.
The other requirement list is [functional requirements](functional-requirements.md); both pages use the same ID scheme and status words.

Each requirement has a stable ID, 1 sentence that says what the system must do, and a status.
Beside it we give the target, which is a number from this repo or "none stated", and how the system meets it.
We do not guess a number and we do not borrow one from industry practice. Where the repo gives no target, the entry says so.
After each table, a second table names the files, settings and tests behind each row. It also holds the evidence: a test path, a decision id or an ADR.

| Status | Meaning |
|---|---|
| `Implemented` | Code or IaC enforces the rule, and tests or live evidence exercise it. |
| `Partial` | Code enforces part of the rule, or uses a value the project marks as provisional. |
| `Planned` | The intent is written down, but no code enforces it. |
| `Unverified` | A number is stated, but nothing in the repo measures or enforces it. |
| `Not built (owner decision)` | Left out on purpose. The entry names the decision; a change needs a new decision. |

A status has no qualifier. A limit or a missing proof goes in the target or evidence column.

Other pages own several topics, so this page does not repeat them. Sync design is in [architecture](architecture.md) and [diagrams](diagrams.md).
The source lock is in the [domain model](../domain-model.md), and the reason for the cost cap is in [alternatives and cost](alternatives-and-cost.md).
The values to set are in [deployer guide](../deployer-guide.md), the alarm names and first actions are in the [RUNBOOK](../RUNBOOK.md), and the API protection modes are in [architecture](architecture.md).

---

## 1. Retrieval and answer quality (`NFR-QUAL`)

We measure quality with an Evaluation, which scores each category of question against a pass mark. The pass marks are placeholders until the Owner calibrates them on a real Evaluation set from the company Corpus.

| ID | Status | Requirement | Target and how |
|---|---|---|---|
| NFR-QUAL-01 | `Partial` | The system must meet a pass mark for each Evaluation category, or the Evaluation reports a failure. | The marks are 0.8 for `factual`, 0.9 for `exact-identifier`, 0.6 for `multi-hop` and 1.0 for `refusal`. The file that holds them calls them placeholders until the Owner calibrates them on a real Evaluation set. |
| NFR-QUAL-02 | `Planned` | The end-to-end pass rate against a deployed `/query` must meet an overall floor. | No target: no overall floor exists. The live runner checks each category against the pass marks and exits 2 on an inconclusive run. |
| NFR-QUAL-03 | `Partial` | Contextual grounding must block answers below a grounding threshold. | The code default is 0.7 (`groundingThreshold` in `contracts/query-settings.ts`), on the `GROUNDING` filter with action `BLOCK`. Production sets 0.6 in `deployment/production.json`. A dev deploy gets 0.6 only when it passes `--context groundingThreshold=0.6`; otherwise it gets 0.7. ADR-0008 marks 0.7 as uncalibrated: a refusal can vary on borderline questions. |
| NFR-QUAL-04 | `Implemented` | Refusal of out-of-corpus questions must be deterministic across repeated runs. | In a dev run of an earlier 9-case set, `eval:live` passed 9 of 9. The refusal category passed 2 of 2 across runs, and the revenue question refused 3 of 3. [VERIFY: which run gave 9 of 9; the set now holds 28 cases.] The Non-answer check does the refusing. |
| NFR-QUAL-05 | `Partial` | The Deployer must be able to tune the retrieval breadth (top-k) without a code change. | The default is 12 and the roadmap target is 20 to 40. The move to 20 to 40 is not built. |
| NFR-QUAL-06 | `Partial` | The system must measure context precision, context recall, faithfulness and answer relevancy. | No target: the metrics are named, but no numbers exist. The AgentCore built-in Eval judges score faithfulness, correctness and relevance, uncalibrated. No scorer measures context precision or recall. |
| NFR-QUAL-07 | `Planned` | The system must measure abstention: refusal precision and recall on out-of-corpus questions. | No target. Not built. |
| NFR-QUAL-08 | `Not built (owner decision)` | A retrieval-score floor that decides whether a Question can be answered. | No floor, by decision. The scores overlap: in-corpus top-1 runs from 0.588 to 0.882, out-of-corpus from 0.516 to 0.631, and "Q3 revenue" scored 0.631, above an in-corpus question at 0.588. The Non-answer check replaced the floor. |
| NFR-QUAL-09 | `Planned` | The Evaluation must measure answer quality on an Evaluation set from the real Corpus. A low score blocks no release. | No numeric pass mark: the marks of NFR-QUAL-01 are placeholders. The Deployer drafts the real-corpus set. |

2 quality limits are accepted. eu-west-1 has no Bedrock reranker, and the answer path has no multi-hop retrieval (owner decision, no agentic loop).
The answer path can rerank in eu-central-1 when a reranker model is configured, but no reranker is set by default.
Hybrid search, which combines BM25 and vector search on the S3 Vectors index, is the default.

Where it lives:

| ID | Names | Evidence |
|---|---|---|
| NFR-QUAL-01 | `eval/pass_marks.json` | `eval/scoring.test.ts`, `infra/constructs/evaluation-schedule-construct.test.ts`, [D-226](../decision-log.md#d-226) |
| NFR-QUAL-02 | `eval/live-runner.mjs` (`runLiveEval`, exit codes 0, 1, 2), `eval/run_live_eval.mjs`, `eval/pass_marks.json` | The same files |
| NFR-QUAL-03 | `infra/constructs/query-guardrails.ts` | D-292, D-293, ADR-0008 |
| NFR-QUAL-04 | The Non-answer check (ADR-0008) | [Open ideas for answer quality](../quality-roadmap.md) R1 |
| NFR-QUAL-05 | Context `numberOfResults`, parsed in `contracts/query-settings.ts`; `QUERY_SETTINGS.numberOfResults` gives 12 at cold start | Roadmap R3 |
| NFR-QUAL-06 | `eval/agentcore-judges.ts` | [Roadmap](../quality-roadmap.md) R5 |
| NFR-QUAL-07 | Not built | [Roadmap](../quality-roadmap.md) R5 |
| NFR-QUAL-08 | Not built | ADR-0008, [roadmap](../quality-roadmap.md) R1 |
| NFR-QUAL-09 | [deployer guide](../deployer-guide.md) section 5, check 8 | [D-213](../decision-log.md#d-213), [D-226](../decision-log.md#d-226) |
| Accepted limits | `rerankerModelArn` | [D-289](../decision-log.md#d-289), ADR-0016 |

---

## 2. Latency (`NFR-LAT`)

The Query Lambda has its own timeout, which is shorter than the API Gateway timeout. A slow question returns a typed error from the application, and the audit record keeps it.
We state no end-to-end latency budget.

| ID | Status | Requirement | Target and how |
|---|---|---|---|
| NFR-LAT-01 | `Implemented` | A `/query` request must finish within the serving timeout. Past it, the caller gets a timeout status. | The query Lambda times out after 25 s, below the API Gateway integration timeout. The API entry cancels the request early, 4 s before that hard timeout (`QUERY_DEADLINE_AUDIT_RESERVE_MS`), so the application can return its own typed error with a `traceId` and write the audit record. If the hard timeout fires first, the caller gets a gateway 504, which has neither. |
| NFR-LAT-02 | `Implemented` | A p95 query latency near the timeout must alarm before Users see 504 errors. | The alarm fires at 80 % of the query timeout (20,000 ms), on p95 over 5 minutes. The threshold derives from the timeout, so it follows a timeout change. |
| NFR-LAT-05 | `Unverified` | The system must meet a user-facing end-to-end latency budget for `/query`. | No target. Every routed response carries a measured `latencyMs`, but no budget or SLO exists. |
| NFR-LAT-06 | `Planned` | Added retrieval stages must not silently multiply latency and cost. | No target. The roadmap warns that decomposition, wide retrieval and an extra model check can be 3 to 5 calls. Not built. |

Where it lives:

| ID | Names | Evidence |
|---|---|---|
| NFR-LAT-01 | `const queryTimeout = Duration.seconds(25)` in `infra/constructs/query-api-construct.ts` | `src/modules/serving/query-handler.test.ts` |
| NFR-LAT-02 | `queryTimeout.toMilliseconds() * DURATION_ALARM_SHARE_OF_TIMEOUT` in `query-api-construct.ts` | `tests/architecture/observability.architecture.test.ts` |
| NFR-LAT-05 | `src/modules/serving/query-handler.ts` measures `latencyMs` | `scripts/quick-check.mjs` checks that the field is present, not a bound |
| NFR-LAT-06 | Not built | [Roadmap](../quality-roadmap.md) R9 |

---

## 3. Freshness and ingestion timeliness (`NFR-FRESH`)

Each enabled schedule syncs each configured source twice a day. The schedules are off by default. A Last complete sync comes only from a run that read its source completely, and the answer tells the reader when the index is old.
A stale, partial or unreadable index still answers. A failed status read reports an unknown index age and records the raw failure in the audit record.

| ID | Status | Requirement | Target and how |
|---|---|---|---|
| NFR-FRESH-01 | `Implemented` | Source content must sync at least twice a day, so 1 missed run cannot push the index past the 48-hour stale warning. | 1 EventBridge Scheduler schedule per source starts ImportSource twice a day ([times](architecture.md#the-ingestion-path-end-to-end)). The freshness alarm fires after 22 h without a new Last complete sync. ImportSource and IndexSource are the only sync owners, and the importers have no schedule of their own. |
| NFR-FRESH-02 | `Implemented` | 2 runs must not write the same source at the same time. | Each source has 1 [source lock](../domain-model.md), and a running owner always causes a skip. A failed GitLab import does not stop the Confluence sync. [ADR-0022](../adr/0022-queue-driven-ingestion-after-each-source-import.md) holds the lock expiry, the timeouts and the recovery rules. |
| NFR-FRESH-03 | `Planned` | A freshness SLO must exist: the most staleness allowed between a source edit and its retrieval. | No target. The domain model asks for delete and rename canary tests per source, a freshness SLO and a stale-source denylist, but names no number. Not built. |
| NFR-FRESH-04 | `Implemented` | A Last complete sync must come only from a run that read its source completely. | The index request carries `importComplete`. When it is false, `FinaliseResult` releases the lock and keeps the old Last complete sync, and the freshness alarm fires when the source gets too old. A document held back after 3 failed reads does not make the import incomplete. That run records a Last complete sync, marked partial, and the held-back alarm fires. |
| NFR-FRESH-05 | `Implemented` | A stale, partial or unreadable index must still answer and say so. A failed status read must report an unknown index age and record the raw failure in the audit record. | Every answer and refusal carries `index: { updatedAt, stale, partial }`. `stale` is true when the oldest Last complete sync is `null` or older than `indexWarnAfterHours` hours (default 48). The UI shows the index age. |
| NFR-FRESH-06 | `Partial` | Answers must show the freshness of each cited source. | Every citation in the API should carry `modifiedAt`. Today the field is optional: a citation has it only when the source carried a date. The citation card shows no date; the reader sees the index age instead. |
| NFR-FRESH-07 | `Not built (owner decision)` | A guarantee of how fast a deleted document stops being cited. | No guarantee, and a documented limit. Re-parsing, re-embedding and delete speed are Knowledge Base behaviour, outside this system's control. |

The owner accepts 1 risk of the lock design: after a takeover, Bedrock can show an earlier job, and that job can overlap later import writes.
The dev mock acceptance of the lock design passed ([where it runs](system-map.md#status-and-where-it-runs)).

Where it lives:

| ID | Names | Evidence |
|---|---|---|
| NFR-FRESH-01 | `indexWarnAfterHours`; `infra/constructs/sync-timing.ts`, `import-machine.ts` | `tests/architecture/sync-cadence.architecture.test.ts` |
| NFR-FRESH-02 | Lock key `lock#<source>`; design and recovery rules in [architecture](architecture.md), ADR-0022, D-265 | `ingestion/aws/source-lock.test.ts`, `ingestion/aws/scheduled-ownership.test.ts`, `ingestion/source-isolation.test.ts`, `tests/architecture/sync-machines.architecture.test.ts`; accepted risk: owner, D-265 |
| NFR-FRESH-03 | Not built | [Domain model](../domain-model.md) (I1 commentary) |
| NFR-FRESH-04 | `infra/constructs/index-machine.ts` (`FinaliseResult`); D-276 | `tests/architecture/source-record.architecture.test.ts` |
| NFR-FRESH-05 | `contracts/query-response.contract.json` (`indexFields`); `answer-view-model.ts` | `tests/architecture/sync-cadence.architecture.test.ts` |
| NFR-FRESH-06 | `ingestion/core/metadata.ts`, `answer-policy.ts`, `src/chat/types.ts` in the plugin | The `modifiedAt` field in the wire type |
| NFR-FRESH-07 | Not built | [Domain model](../domain-model.md) (I1) |

---

## 4. Throughput, scale and limits (`NFR-SCALE`)

The target is an internal knowledge base of about 25 daily users, on the lowest running cost.
Each limit sits on 1 hop of a question, and we list every hop after the requirements.

| ID | Status | Requirement | Target and how |
|---|---|---|---|
| NFR-SCALE-01 | `Implemented` | The API must throttle runaway traffic before it reaches a paid path. | The API Gateway stage allows 3 requests/s steady and a burst of 10, below the 20 Lambda slots. This is best effort: a sudden parallel burst still reaches the Lambda and throttles there. The Backstage backend adds a total of 18 in flight. |
| NFR-SCALE-02 | `Implemented` | Query Lambda concurrency must be bounded, to limit the load on downstream services. | 20 reserved concurrent executions. |
| NFR-SCALE-03 | `Implemented` | The system must cap the total org-wide question volume per day. | The cap counts per UTC day. Past it, every question gets HTTP 429 `cost/over-cap` until 00:00 UTC. The cap is 1 shared ceiling, not a share per User. |
| NFR-SCALE-04 | `Implemented` | Request inputs must be bounded. | Question `text` has at most 4000 characters, and the grounding check sees at most the first 1,000. A feedback `comment` has at most 2000 characters, and a feedback `traceId` at most 256. |
| NFR-SCALE-05 | `Implemented` | Per-vector metadata must fit the store's limits. | The binding limit is the Bedrock Knowledge Base on S3 Vectors: 1 KB of custom metadata and 35 keys per vector. The raw S3 Vectors limits are looser and do not apply. The importer holds a document back at 921 bytes, and the 2 metadata keys Bedrock adds (`AMAZON_BEDROCK_TEXT`, `AMAZON_BEDROCK_METADATA`) are `nonFilterable`. We have not measured this against a real corpus. |
| NFR-SCALE-06 | `Unverified` | The system must sustain a stated corpus size, document count and QPS. | No target. The company corpus is about 960 GitLab projects and 127 Confluence spaces. ImportSource runs 1 child per project or space, `concurrency` at a time, with a default of 1 and a cap of 40 that the step-time check lowers. A first import that passes the 12 h timeout resumes from the state files. We have not measured throughput. |
| NFR-SCALE-07 | `Implemented` | The index must suit a low-QPS profile, not high QPS. | The profile is an internal knowledge base of about 25 daily users, on the lowest running cost. S3 Vectors fits it. |

Where it lives:

| ID | Names | Evidence |
|---|---|---|
| NFR-SCALE-01 | `STAGE_THROTTLE_RATE`, `STAGE_THROTTLE_BURST` in `infra/constructs/query-api-construct.ts`; the Backstage backend total in `router.ts` | `tests/architecture/query-api.architecture.test.ts` |
| NFR-SCALE-02 | `QUERY_RESERVED_CONCURRENCY = 20` in `query-api-construct.ts` | The same file |
| NFR-SCALE-03 | Context `dailyCap`; `DEFAULT_DAILY_CAP` in `contracts/query-settings.ts`; `deployment/production.json` (`dailyCap`); values in [deployer guide](../deployer-guide.md), "The file, filled"; ADR-0007 | `tests/architecture/cost-controls.architecture.test.ts`, `tests/architecture/query-api.architecture.test.ts`; cost guard tests on FR-OPS-01 |
| NFR-SCALE-04 | `MAX_QUERY_CHARS` in `src/modules/serving/query-handler.ts` (`handleQuery`); `MAX_COMMENT_CHARS`, `MAX_TRACE_ID_CHARS` in `feedback-handler.ts` | `query-handler.test.ts`, `feedback-handler.test.ts` |
| NFR-SCALE-05 | `checkBudget` in `ingestion/core/metadata.ts`; `s3-vectors-kb-construct.ts`; read D-25 before you add a metadata key | `ingestion/core/metadata-size-budget.test.ts`, `ingestion/core/plan.test.ts`; [D-163](../decision-log.md#d-163) |
| NFR-SCALE-06 | `infra/constructs/sync-timing.ts` (`SOURCE_IMPORT_DEFAULTS`), `ingestion/core/scope-worker.ts`; [failure-modes](failure-modes.md) D3.10 | No throughput is measured |
| NFR-SCALE-07 | S3 Vectors | ADR-0016, [alternatives and cost](alternatives-and-cost.md) |

### Question path limits

Each hop of 1 question sets its own limit, and the daily cap applies before retrieval and model calls.

```mermaid
flowchart TD
  U["Employee in Backstage"] --> B["Backstage backend<br/>1 question in flight per user<br/>10 a minute, burst 5<br/>18 in flight in total<br/>35 s deadline"]
  B --> G["API Gateway stage<br/>3 requests/s, burst 10<br/>29 s integration timeout"]
  G --> L["Query Lambda<br/>20 reserved slots<br/>25 s timeout<br/>text up to 4,000 characters"]
  L --> F["Index age read (DynamoDB)"]
  F --> C["Cost guard (DynamoDB)<br/>daily question cap<br/>Spend stop"]
  C --> R["Embedding, S3 Vectors QueryVectors, Converse"]
  R --> M["Generation model (context modelArn)<br/>dev default Claude Haiku 4.5:<br/>5,000,000 tokens/min<br/>10,000 calls/min"]
  M --> Q["Grounding check (ApplyGuardrail)<br/>106 text units/s"]
  Q --> A["Answer or refusal"]
```

The monthly budget is not a step in the request. It acts later: at 100 % it sets the Spend stop, which the cost guard then reads.

| Hop | Limit | Source |
|---|---|---|
| Backstage backend | 1 in flight per user, 10 a minute, burst 5, 18 in total, 35 s | `frontend/packages/backstage-plugin-rag-backend/src/router.ts` (`MAX_IN_FLIGHT_PER_USER`, `MAX_IN_FLIGHT_TOTAL`, `DEFAULT_TIMEOUT_MS`) |
| API Gateway stage | 3 requests/s, burst 10 | `STAGE_THROTTLE_RATE`, `STAGE_THROTTLE_BURST` (`infra/constructs/query-api-construct.ts`) |
| API Gateway integration | 29 s | API Gateway default; [failure-modes.md](failure-modes.md) Q1.1 |
| Query Lambda | 20 slots, 25 s, 4,000 characters | `QUERY_RESERVED_CONCURRENCY`, `queryTimeout` (`query-api-construct.ts`); `MAX_QUERY_CHARS` (`src/modules/serving/query-handler.ts`) |
| Cost guard | `dailyCap` a UTC day; the guard also reads the Spend stop; values: [deployer guide](../deployer-guide.md), "The file, filled" | `deployment/production.json` |
| AWS Budgets | `monthlyBudgetUsd` a month; AWS Budgets enforces it, and 100 % of actual spend trips the Spend stop | `infra/constructs/cost-control-construct.ts`; `deployment/production.json` |
| Generation model, grounding | The dev default, Claude Haiku 4.5: 5,000,000 TPM and 10,000 RPM. Another `modelArn` has its own quotas; read them in Service Quotas before the deploy. Grounding: 106 text units/s | AWS quotas, read live in Service Quotas |
| Embedding and `QueryVectors` | Titan Text Embeddings V2 on-demand: 6,000 requests and 300,000 tokens a minute, not adjustable (live dev Service Quotas `L-26C560CE`, `L-DE641971`). `QueryVectors`: "hundreds" of requests/s per index, no fixed number ([S3 Vectors best practices](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-best-practices.html)) | The only answer path calls both on every question |


At 20 slots and about 5 s an answer, the Lambda serves about 3 to 4 questions/s. This is inferred; no load test exists.

### Sync path at company size

The company lists about 960 GitLab projects and 127 Confluence spaces. The rates are settings, because the owner has no corpus numbers.
Each source runs in its own ImportSource execution, so the sources run at the same time.

```mermaid
flowchart TD
  SG["GitLab schedule<br/>twice a day"] --> EG["ImportSource execution, gitlab<br/>12 h timeout<br/>1 Standard child per project"]
  SC["Confluence schedule<br/>twice a day"] --> EC["ImportSource execution, confluence<br/>12 h timeout<br/>1 Standard child per space"]
  EG --> GB["First import: 960 projects<br/>200 calls/min per source<br/>concurrency default 1, cap 40<br/>state file per project"]
  EC --> CB["First import: 127 spaces<br/>300 calls/min per source<br/>concurrency default 1, cap 40<br/>state file per space"]
  GB --> RG["Index request<br/>SQS, consumer Lambda"]
  CB --> RC["Index request<br/>SQS, consumer Lambda"]
  RG --> IG["IndexSource run, 1 per request<br/>poll every 60 s"]
  RC --> IC["IndexSource run, 1 per request<br/>poll every 60 s"]
  IG --> W["Last complete sync written<br/>source lock deleted"]
  IC --> W
```

| Number | How it is built | Source |
|---|---|---|
| 200 and 300 calls/min | Defaults of `requestsPerMinute` for GitLab and Confluence; context `sourceImport.<source>` overrides them. This is the rate of the whole source: each worker gets `requestsPerMinute / concurrency`, so a higher `concurrency` does not raise the source rate | `infra/constructs/sync-timing.ts` (`SOURCE_IMPORT_DEFAULTS`), `ingestion/handlers/run-import.ts` |
| No round cap, no deadline | The context `sourceImport.<source>` holds only `requestsPerMinute` and `concurrency`. The 12 h ImportSource timeout ends a long import (D-265) | Same file |
| `concurrency` default 1 | Child executions that run at the same time per source. The cap is 40, but synth refuses a value whose step of 25 documents takes over 60 s: at the default rates that is more than 4 for GitLab or more than 12 for Confluence. A higher `concurrency` needs a higher `requestsPerMinute` | `sourceImportSettings` in `infra/constructs/sync-timing.ts` |
| 60 s poll; 12 h and 24 h timeouts | `pollInterval`, `importTimeout`, `indexTimeout` | `infra/constructs/sync-timing.ts` |
| 1 ingestion job at a time | Bedrock runs 1 ingestion job at a time for each Knowledge Base. IndexSource retries a capacity refusal 3 times, 300 s apart | `INDEX_CAPACITY_RETRY` in `sync-timing.ts` |
| 300,000 tokens/min | Titan V2 quota L-DE641971, not adjustable | AWS quota, read live |

These are settings, not measured times. At steady state, a project or space with no change needs 1 importer call.

---

## 5. Cost (`NFR-COST`)

The cost cap is org-wide. A monthly budget sets the Spend stop. Our estimates wait for a first real bill.

| ID | Status | Requirement | Target and how |
|---|---|---|---|
| NFR-COST-04 | `Partial` | A spend ceiling must set the Spend stop automatically. | The monthly budget on the `project` cost tag sets the Spend stop at 100 % of actual spend. Every question then gets HTTP 429 `cost/spend-stop`. The budget is at least `dailyCap` × 30 days × 0.07 USD. The code default is 84 USD a month, and the daily default is 20 USD. The daily budget only alerts. No value is checked against a real bill, and a real budget notification has not reached the Budget watcher. |
| NFR-COST-05 | `Implemented` | Cost accounting must be org-wide only: no per-team attribution, tags or counters. | Hard constraint. The cost guard has no team dimension. |
| NFR-COST-06 | `Implemented` | An unchanged document must never be embedded again. | Invariant I1: we write only on a real content change. The ingestion planner enforces it. |
| NFR-COST-09 | `Unverified` | The cost per ingested document or per GB indexed must be known. | No target. Not measured. |
| NFR-COST-10 | `Planned` | Estimates must be checked against the first real bill before budget approval. | Required, not done. The `project` cost tag is active in dev, and the company account still needs it. The first real bill is open. |
| NFR-COST-11 | `Partial` | Cost alerts must reach the Owner before the monthly stop. | A daily budget (code default 20 USD) and a Cost Anomaly Detection subscription (10 USD or more) alert `OpsAlerts`. An unrecognised Budgets message also alerts. AWS updates Budgets data up to 3 times a day, 8 to 12 hours apart. A new tag key can take up to 24 hours to appear on the Cost allocation tags page, and Cost Explorer shows its activation up to 24 hours later. Tagged spend has not reached the budgets yet. |

Where it lives:

| ID | Names | Evidence |
|---|---|---|
| NFR-COST-04 | `DEFAULT_MONTHLY_BUDGET_USD` = 84 in `infra/config.ts`; the budgets in `infra/constructs/cost-control-construct.ts`; `deployment/production.json` (`monthlyBudgetUsd`); values in [deployer guide](../deployer-guide.md), "The file, filled"; ADR-0007 | `tests/architecture/cost-controls.architecture.test.ts`, `infra/lambdas/budget-watcher/index.test.ts` |
| NFR-COST-05 | `dynamo-cost-guard.ts` | ADR-0007, `AGENTS.md` rule 6 |
| NFR-COST-06 | `ingestion/core/plan.ts` | `ingestion/core/plan.test.ts` |
| NFR-COST-09 | Not measured | None |
| NFR-COST-10 | Activate the cost tag in the company account; verify tagged model spend | ADR-0011 |
| NFR-COST-11 | `CfnAnomalySubscription` and `dailyBudgetUsd` in `cost-control-construct.ts`; `infra/lambdas/budget-watcher/index.ts` | `tests/architecture/cost-controls.architecture.test.ts`, `infra/lambdas/budget-watcher/index.test.ts`; ADR-0007 (Budgets update times), ADR-0007 (tag delay) |

---

## 6. Availability, reliability and failure modes (`NFR-REL`)

We state no uptime figure. The 2 owner decisions on availability and recovery come first. The other requirements cover a missing part of an answer that is visible, an optional step that can fail without stopping the answer, and ingestion that resumes after a stopped call.

| ID | Status | Requirement | Target and how |
|---|---|---|---|
| NFR-REL-01 | `Not built (owner decision)` | An availability or uptime SLO. | None, by owner decision. This internal service needs no SLA and has no out-of-hours response. |
| NFR-REL-02 | `Not built (owner decision)` | An RPO, an RTO and a disaster-recovery posture. | None, by owner decision. Recovery is a manual restore or rebuild in 1 Region (eu-west-1). We built some protection anyway: point-in-time recovery on SystemStateTable and `FeedbackTable` in production, and a versioned Corpus bucket where noncurrent versions expire after 30 days. |
| NFR-REL-03 | `Implemented` | All serving resources must live in 1 Region. | eu-west-1 only, asserted on every stack. |
| NFR-REL-04 | `Implemented` | Generation must survive a model outage in 1 Region. | An `eu.` cross-Region inference profile routes across EU Regions. |
| NFR-REL-05 | `Implemented` | Errors must never be thrown across module boundaries; every failure is a typed `Result`. | Hard invariant. |
| NFR-REL-06 | `Implemented` | A missing part of an answer must be visible, never silent. | A stale or partial index shows in `index.stale` and `index.partial`. A vector-only search shows `hybridFallback` on the audit record. A failed session save shows `sessionSaveFailed`. Every other failure is a typed error with a `kind`, a status and an audit record. |
| NFR-REL-07 | `Implemented` | A step may fail and let the answer continue without it only when the answer does not depend on it. Every other failure must be reported. | The Non-answer check, the index age read, and conversation read, rewrite or save, can fail without stopping an answer. A failed index age read reports an unknown age and records the raw failure in the audit record. Every retrieval, cost, grounding or audit failure is a typed error: 504 on timeout, 429 on the daily cap or Spend stop, and 502 otherwise. |
| NFR-REL-08 | `Implemented` | When the Non-answer check is unavailable, the grounded answer must continue unchecked, so a check outage never refuses good answers. | By design. |
| NFR-REL-09 | `Implemented` | A failed audit write must refuse the request on the answered path, and must be best effort on requests the API entry rejects. | The paths differ by design, so a flood of malformed requests cannot cause an outage. |
| NFR-REL-10 | `Implemented` | Ingestion must be crash-safe and at-least-once: a stopped importer call must leave no half-written document that a later run misses. | Puts and deletes are idempotent. The state file records the batch's keys as in-flight before the first corpus write. A later call moves them to `refetch`, fetches them again and adopts or rewrites each object with a conditional write. It deletes nothing, with 1 exception: when a refetched document is now held back and has no stored record, the batch deletes the objects a crash left. |
| NFR-REL-11 | `Implemented` | Failed starts of a run must be kept for inspection and retry. | The sync schedule DLQ keeps messages 14 days and has an alarm on visible messages. The index request queue has its own DLQ with an alarm. The importers run synchronously and have no DLQ. |
| NFR-REL-12 | `Implemented` | Ingestion job starts must be safe to retry and must tolerate throttling. | Each run uses a fixed `ClientToken`, the SHA-256 of the execution name. A start retries 3 times, 300 s apart and with no backoff, on `BedrockAgent.ConflictException`, `ServiceQuotaExceededException` and `ThrottlingException`. Any other start error goes to `FinaliseResult`, which never starts a second job. |
| NFR-REL-13 | `Implemented` | Misconfiguration must fail at cold start, not as a runtime 502. | Missing environment variables and non-positive integers throw at compose time. A missing `MODEL_ARN` fails the cold start; no ARN is made up. |
| NFR-REL-14 | `Implemented` | Ingestion Lambdas must have a time limit, and a call must stop before the Lambda timeout. | The GitLab and Confluence importers run at most 15 min with 512 MB. The importer Task timeout is 960 s. ImportSource has a 12 h timeout and IndexSource a 24 h timeout. An importer call stops 120 s before its timeout and saves the state file after every batch of 25 documents. The cleanup Lambda stops 60 s before its timeout and deletes up to 1,000 keys a request. |

Where it lives:

| ID | Names | Evidence |
|---|---|---|
| NFR-REL-01 | Not built | [D-26](../decision-log.md#d-26) |
| NFR-REL-02 | SystemStateTable (CDK id `FreshnessTable`), `FeedbackTable`; `infra/ingestion-stack.ts`, `infra/retrieval-stack.ts` | [D-26](../decision-log.md#d-26) |
| NFR-REL-03 | `ENV` in `infra/config.ts`; `AGENTS.md` rule 1 | `tests/architecture/region.architecture.test.ts` |
| NFR-REL-04 | `modelArn` as an `eu.` profile ARN in `src/compose.ts`, `infra/retrieval-stack.ts` | `infra/model-region-check.test.ts` |
| NFR-REL-05 | `src/core/result/result.ts`; `assertNever` on the error union in `query-handler.ts`; `AGENTS.md` rule 4 | `tests/architecture/no-aws-in-core.architecture.test.ts` |
| NFR-REL-06 | `src/modules/answer-path/answer-path.ts`, `query-handler.ts` | `src/modules/answer-path/answer-path.test.ts` |
| NFR-REL-07 | `src/modules/answer-path/answer-path.ts`; `indexReadError` | `answer-path.test.ts`, `answer-policy.test.ts`, `dynamo-freshness-check.test.ts` |
| NFR-REL-08 | `answer-policy.ts`; ADR-0008 | `answer-policy.test.ts` |
| NFR-REL-09 | `src/modules/serving/query-handler.ts`, `lambda-handler.ts` | `query-handler.test.ts`, `lambda-handler.test.ts` |
| NFR-REL-10 | `ingestion/core/scope-run.ts`; ADR-0026 | `ingestion/core/scope-run.test.ts`, `ingestion/core/scope-run.batches.test.ts` |
| NFR-REL-11 | `ScheduleDlq` in `infra/constructs/import-machine.ts`; `IndexSourceDlq` | `tests/architecture/sync-alarms.architecture.test.ts` |
| NFR-REL-12 | `INDEX_CAPACITY_RETRY`; `infra/constructs/index-machine.ts`, `sync-timing.ts` | `infra/constructs/index-machine.test.ts` |
| NFR-REL-13 | `src/compose.ts`, `ingestion/handlers/importer-config.ts` | `src/compose.test.ts`, `tests/architecture/env-contract.architecture.test.ts` |
| NFR-REL-14 | `IMPORT_MEMORY_MB` in `infra/constructs/ingestion-function.ts` (shared by the import and cleanup Lambdas); `TIME_MARGIN_MS` and `BATCH_SIZE` in `contracts/runtime-constants.ts`; the cleanup time margin in `ingestion/handlers/cleanup-removed-content.ts`; `ingestion/core/cleanup-by-prefix.ts` | `infra/constructs/importer-lambda.ts`, `infra/constructs/ingestion-function.ts`, `sync-timing.ts` |

---

## 7. Security, access and data protection (`NFR-SEC`)

The owner accepts these risks: no per-user authentication, no document-level ACLs and a public API in mode `none`.

| ID | Status | Requirement | Target and how |
|---|---|---|---|
| NFR-SEC-01 | `Implemented` | In mode `none`, `/query` and `/feedback` are public and unauthenticated, with no IP allowlist. Mode `secret-header` must admit only callers with the shared secret. | An owner decision. The accepted risk is a confidentiality risk. The modes are described in [architecture](architecture.md). Mode `none` is proven live in dev; mode `secret-header` is not yet proven in a deployed account. |
| NFR-SEC-02 | `Implemented` | The REST API must have no resource policy and no `allowedCidrs` context key. | An architecture test pins it. |
| NFR-SEC-04 | `Not built (owner decision)` | Per-user authentication and authorization (SSO). | Absent on purpose. The accepted risk is no per-user audit, revocation, throttling or ACL. |
| NFR-SEC-05 | `Partial` | Document-level ACLs or source-permission mirroring. | Absent on purpose. The corpus holds only employee-readable projects and spaces configured for import. The configuration is the record. The owner review of what the service accounts can read is open. |
| NFR-SEC-06 | `Not built (owner decision)` | Tenant isolation. | Not applicable. There is 1 internal org-wide corpus and no tenant concept. |
| NFR-SEC-07 | `Implemented` | Credentials must live in Secrets Manager. Environment variables hold only ARNs, and code reads the secret at run time. | Required. |
| NFR-SEC-08 | `Implemented` | Corpus storage must be private, encrypted and TLS-only. | The bucket uses `BLOCK_ALL` public access, `S3_MANAGED` encryption and `enforceSSL: true`. Static sites go through CloudFront OAC. |
| NFR-SEC-09 | `Planned` | Customer-managed KMS keys for the corpus and the Knowledge Base. | The AWS SRA recommends them; we have not adopted them. Not built. |
| NFR-SEC-10 | `Planned` | A private network path (VPC endpoints or PrivateLink) to Bedrock and the Knowledge Base. | Not built. The public API has no network boundary. |
| NFR-SEC-11 | `Partial` | IAM grants must be least-privilege and name their resources. | The Knowledge Base service role and the query Lambda grants name the Knowledge Base ARN, the guardrail ARN, and the model and profile ARNs. 2 documented exceptions: `bedrock:Rerank` is granted on `*` because it has no resource type (only when `rerankerModelArn` is set); `ConversationTable` gets only `GetItem` and `PutItem`, and `FeedbackTable` gets only `PutItem`. On SystemStateTable each role gets only its own keys. The query role reads `source#<source>` and `spend-stop` and updates `count#*`. The Budget watcher puts `spend-stop`. The Pipe role reads the `FeedbackTable` stream, publishes to `OpsAlerts` and sends to `FeedbackNotifyDlq`, with no SystemStateTable grant. `s3vectors:QueryVectors` and `GetVectors` are on the 1 index ARN. The deploy role is still admin-broad: the CDK CloudFormation execution role has `AdministratorAccess` attached, read live in dev. |
| NFR-SEC-12 | `Implemented` | Input must be validated and bounded at the API entry. | The bounds are those of NFR-SCALE-04. |
| NFR-SEC-13 | `Implemented` | Browser origins must be an explicit list (`allowedOrigins`). CORS controls what a browser may read, not who may call. | The reason is documented. |
| NFR-SEC-14 | `Implemented` | Audit records must be kept long enough to stand in for SSO, which ADR-0020 leaves out. | The audit log group keeps 1 month, and operational log groups keep 1 month. Feedback rows expire after 30 days. |
| NFR-SEC-15 | `Partial` | The system must handle personal data in the corpus, Question text and feedback comments: minimise it, redact it where built, and delete it by expiry. | The owner rule is that automatic expiry deletes personal data. TTL deletion can lag. Only the Owner's AWS role reads the audit logs. Built: the expiry above, and an input-output guardrail that masks 6 types of personal data in answers (not names, emails, phones or usernames). The audit record keeps only a SHA-256 of a session id, error replies carry no internal detail, and the Backstage plugin forwards only a SHA-256 of the user. Not built: the Owner's audit-log role is not in this repo, and the full Question text goes unchanged to the audit log. |
| NFR-SEC-16 | `Implemented` | Data residency: storage must stay in eu-west-1, and model calls must stay in the EU. | Model calls may use `eu.` cross-Region inference profiles, which keep prompts inside the EU. Synth and the production config check (`assertEuModelArn`) refuse a system inference-profile ARN with any other geography prefix. An application inference profile ARN has no prefix and passes that check; the deploy checks verify its destination Regions (`infra/model-region-check.ts`). The owner settled this. |
| NFR-SEC-17 | `Implemented` | The grounding guardrail must do contextual grounding only (block or allow). Prompt-attack, content and PII policies must live in the separate input-output guardrail on the model call. | An explicit constraint. The grounding guardrail sets only `contextualGroundingPolicyConfig`, and `InputOutputGuardrail` sets the content and PII policies. |

Where it lives:

| ID | Names | Evidence |
|---|---|---|
| NFR-SEC-01 | `infra/constructs/query-api-construct.ts`, `src/implementations/serving/lambda-handler.ts`; ADR-0020 | `tests/architecture/query-api.architecture.test.ts`, `infra/api-protection.test.ts` |
| NFR-SEC-02 | `query-api-construct.ts` | `tests/architecture/query-api.architecture.test.ts` |
| NFR-SEC-04 | Not built | ADR-0020 (a change needs a new ADR) |
| NFR-SEC-05 | The allowlist in `ingestion/aws/allowlist.ts`; ADR-0010 | [D-269](../decision-log.md#d-269); [failure-modes](failure-modes.md) S5 |
| NFR-SEC-06 | Not built | `GLOSSARY.md`, ADR-0007, ADR-0010 |
| NFR-SEC-07 | `GitlabToken` and `ConfluenceToken` in `infra/ingestion-stack.ts`; `src/implementations/secrets/extension-secret.ts` for the shared secret; `docs/sources-and-tokens.md` | `tests/no-committed-credentials.test.ts`, `tests/architecture/wiring.architecture.test.ts` |
| NFR-SEC-08 | `infra/ingestion-stack.ts`, `infra/constructs/static-site-construct.ts` | `tests/silent-limits.test.ts` ("denies plaintext access to the corpus bucket (enforceSSL)", "blocks public access on all four settings, not three of them", "declares encryption at rest rather than inheriting whatever the account defaults to") |
| NFR-SEC-09 | Not built | A KMS key for `/rag/audit-retrieval` (planned) |
| NFR-SEC-10 | Not built | ADR-0020; no ticket |
| NFR-SEC-11 | `infra/constructs/query-api-construct.ts`; Pipe role `FeedbackNotify/PipeRole`; deploy role `cdk-hnb659fds-cfn-exec-role-<account>-eu-west-1` | `tests/architecture/query-api-iam.architecture.test.ts`; `ListAttachedRolePolicies` read live in dev |
| NFR-SEC-12 | `src/implementations/serving/lambda-handler.ts` | `lambda-handler.test.ts` |
| NFR-SEC-13 | `query-api-construct.ts`, `lambda-handler.ts` | `tests/architecture/query-api.architecture.test.ts` |
| NFR-SEC-14 | `RetentionDays.ONE_MONTH` in `infra/retrieval-stack.ts` and `infra/constructs/log-retention.ts`; `ttl` in `dynamo-feedback.ts` | `tests/architecture/stack-ownership.architecture.test.ts`, `tests/architecture/observability.architecture.test.ts` |
| NFR-SEC-15 | [D-236](../decision-log.md#d-236); periods in the [data-flow inventory](data-flow-inventory.md); `sessionHash` in `session-binding.ts` | `tests/architecture/guardrail-version.architecture.test.ts`, `query-handler.test.ts`, `frontend/packages/backstage-plugin-rag-backend/test/router.test.ts` |
| NFR-SEC-16 | `assertEuModelArn` in `infra/config.ts`; read [D-45](../decision-log.md#d-45) before you change a model ARN | `infra/model-region-check.test.ts`, `tests/model-config.test.ts` |
| NFR-SEC-17 | `infra/constructs/query-guardrails.ts` | ADR-0008 |

---

## 8. Observability (`NFR-OBS`)

Each response carries a trace id that leads to its logs. Alarms cover the serving path and ingestion, and 1 shared topic sends the alerts.

| ID | Status | Requirement | Target and how |
|---|---|---|---|
| NFR-OBS-01 | `Implemented` | Every response must link to its server-side logs. | A `traceId` is on every routed `/query` response and on its audit record. An API-entry rejection has neither. It is the API Gateway request id, or a new UUID. |
| NFR-OBS-02 | `Implemented` | Serving health must alarm on defined thresholds. | The thresholds are API 5xx at 5 or more in 5 min, query Lambda errors at 5 or more in 5 min, Lambda throttles at 1 or more in 5 min, p95 duration at 20,000 ms or more in 5 min (80 % of the 25 s timeout), and Budget watcher errors at 1 or more in 5 min. |
| NFR-OBS-03 | `Implemented` | Ingestion health must alarm. | Each importer has an `Errors` and a `Duration` alarm. Each sync machine has alarms for timed-out and aborted runs, on a 6 h period. Each failed ImportSource or IndexSource run sends 1 email. The schedule DLQ, the index request DLQ and the queue age each have an alarm. A KB metric-filter alarm fires on `number_of_resources_failed > 0`. |
| NFR-OBS-04 | `Implemented` | Alarms must notify on breach and on recovery through 1 shared ops topic. | Both stacks use 1 `OpsAlerts` topic, with an alarm action and an OK action. Missing data counts as not breaching, except for `SourceFreshnessAlarm-<source>`, where missing data counts as BREACHING because silence is the failure it watches. A test alarm delivered by email is not proven yet. |
| NFR-OBS-05 | `Partial` | A person must receive the alerts. | The context `opsAlertEmail` adds an email subscription to `OpsAlerts`, and production requires it. The checked-in value is the placeholder `replace-me@example.invalid`, and the subscriber must confirm the AWS email. |
| NFR-OBS-06 | `Implemented` | Every explicit log group must have a bounded retention. | An architecture test enforces it across the stacks. |
| NFR-OBS-07 | `Implemented` | Refusals must be logged with the steps that blocked them, for later threshold tuning. | ADR-0008 requires it. The audit field is `steps`. |
| NFR-OBS-08 | `Implemented` | The caller must see answer-usage telemetry. | `contextUsagePercent` (this turn's retrieved passages marked cited ÷ this turn's retrieved passages, × 100, rounded) is on every answer; a Refusal reports 0. |
| NFR-OBS-09 | `Implemented` | The system must offer an operational dashboard. | No target. 1 CloudWatch dashboard shows the query metrics. |

Where it lives:

| ID | Names | Evidence |
|---|---|---|
| NFR-OBS-01 | `src/modules/serving/query-handler.ts`, `lambda-handler.ts` | `query-handler.test.ts`, `lambda-handler.test.ts`, `scripts/quick-check.mjs` |
| NFR-OBS-02 | `infra/constructs/query-api-construct.ts`, `cost-control-construct.ts` | `tests/architecture/observability.architecture.test.ts` |
| NFR-OBS-03 | `importer-lambda.ts`, `ops-alarm.ts`, `import-machine.ts`, `s3-vectors-kb-construct.ts`; alarm names and first actions in the [RUNBOOK](../RUNBOOK.md) | `tests/architecture/sync-alarms.architecture.test.ts`, `tests/architecture/observability.architecture.test.ts` |
| NFR-OBS-04 | `addAlarmAction`, `addOkAction`; `infra/constructs/ops-alarm.ts`, `infra/ingestion-stack.ts`, `index-machine.ts` | `tests/architecture/observability.architecture.test.ts` |
| NFR-OBS-05 | `EmailSubscription` in `infra/ingestion-stack.ts`; `infra/deployment-config.ts` | `deployment/production.json` (`opsAlertEmail`) |
| NFR-OBS-06 | `infra/constructs/log-retention.ts` | `tests/architecture/observability.architecture.test.ts` ("every explicit log group carries bounded retention") |
| NFR-OBS-07 | `answer-policy.ts` puts the Draft's steps before its own; `query-handler.ts` writes them on refusals and answers; D-221, D-297 | `answer-policy.test.ts`, `query-handler.test.ts` |
| NFR-OBS-08 | `src/modules/serving/query-handler.ts` | `query-handler.test.ts` |
| NFR-OBS-09 | `infra/constructs/observability-construct.ts` (`Dashboard`) | `tests/architecture/observability.architecture.test.ts` |

---

## 9. Maintainability and testability (`NFR-MAINT`)

The architecture rules run as tests, and the whole application can run on fakes without AWS.

| ID | Status | Requirement | Target and how |
|---|---|---|---|
| NFR-MAINT-01 | `Implemented` | `src/core/**` and `src/modules/**` must import no AWS SDK. AWS code lives only in `src/implementations/**` and `infra/**`. | Hard invariant. An ESLint rule and an architecture test enforce it. |
| NFR-MAINT-02 | `Implemented` | Every external-boundary interface must have 1 production implementation and 1 fake. An interface swaps implementations in production only with 2 or more production implementations. | Hard invariant. |
| NFR-MAINT-03 | `Implemented` | Architecture rules must be executable tests, not prose. | 19 architecture test suites cover Region, stack ownership, wiring, implementations, observability, alarm names, query API shape and IAM, no AWS in core, sync alarms, cadence and machines, environment and response contracts, and others. An architecture test changes only with an ADR. |
| NFR-MAINT-04 | `Implemented` | 1 green checkpoint must check every change. | The checkpoint has 2 checks, run 1 at a time. The first is the `check` script: `typecheck`, `lint`, `lint:mermaid`, `test` (the ingestion and evaluation tests included) and `synth`. The second is the strict documentation build. No GitLab CI run of the same jobs exists yet. |
| NFR-MAINT-05 | `Implemented` | The application layer must run end to end with no AWS (fakes only). | The test-support builder wires the whole query path on fakes (`tests/support/fake-answer-path.ts`). |
| NFR-MAINT-06 | `Implemented` | Ingestion tests must run with no AWS calls and no extra test packages. | The tests use vitest and in-memory fakes. The live suites are opt-in and skip without their variable. |
| NFR-MAINT-07 | `Implemented` | A dependency must be added only when it removes more code than it adds or does platform work. No framework is banned by name. | The library strategy of ADR-0014. The dependencies are CDK, vitest, tsx, the AWS SDK clients and a few build and lint tools (`esbuild`, `eslint`, `typescript`, `jsonata`) and `htmlparser2`, the HTML parser of the draft evaluation set. |
| NFR-MAINT-08 | `Partial` | Continuous integration must run the green checkpoint on every change. | The CI configuration runs the checks in 5 `validate` jobs. The pipeline has not run in GitLab, and GitHub does not run it. |
| NFR-MAINT-09 | `Implemented` | Decisions must be recorded as ADRs or numbered `D-#` log entries, in step with the prose docs and the glossary. | The ADRs in `docs/adr/` and a numbered decision log. An ADR wins over prose. |
| NFR-MAINT-10 | `Implemented` | The API response and the source record must each have 1 contract file that both sides test against. | The files are `contracts/query-response.contract.json` and `contracts/source-record.contract.json`. |
| NFR-MAINT-11 | `Partial` | The docs must build with no broken links and state the numbers the code uses. Current guides hold no live account id or URL, give no reader a dangerous command, and use plain words. | The rules are `AGENTS.md` rule 10 and the owner rule of plain language. No automatic check covers plain language. |

Where it lives:

| ID | Names | Evidence |
|---|---|---|
| NFR-MAINT-01 | ESLint `no-restricted-imports` in `eslint.config.mjs`; `AGENTS.md` rule 3 | `tests/architecture/no-aws-in-core.architecture.test.ts`, `tests/architecture/interface-fake-coverage.architecture.test.ts` |
| NFR-MAINT-02 | `src/implementations/fake/`; ADR-0012 | `tests/architecture/interface-fake-coverage.architecture.test.ts`, `answer-generation-fake-contract.test.ts` |
| NFR-MAINT-03 | 19 suites in `tests/architecture/`, named `*.architecture.test.ts`; `AGENTS.md` rule 9 | The files |
| NFR-MAINT-04 | `pnpm run check`; `zensical build --strict`; `package.json`; `AGENTS.md` ("Workflow for a ticket") | The 2 commands |
| NFR-MAINT-05 | `src/compose.ts` | `src/compose.test.ts` |
| NFR-MAINT-06 | `ingestion/tests/support/`; the live suites in `ingestion/tests/live/` | `ingestion/AGENTS.md`, `ingestion/tests/live/s3.live.test.ts` |
| NFR-MAINT-07 | `package.json`; ADR-0014 | ADR-0014 |
| NFR-MAINT-08 | `.gitlab-ci.yml`; `README.md` (CI); [CI pipeline](../ci-pipeline.md) | None yet |
| NFR-MAINT-09 | `docs/adr/`, `docs/decision-log.md` | `AGENTS.md` |
| NFR-MAINT-10 | `contracts/` | `tests/architecture/query-response-contract.architecture.test.ts`, `frontend/packages/backstage-plugin-rag/test/chat/contract.test.ts`, `src/implementations/dynamo/source-record.contract.test.ts`, `ingestion/core/source-record.test.ts` |
| NFR-MAINT-11 | `mkdocs.yml` | `zensical build --strict`, `tests/doc-drift.test.ts`, `tests/deploy-guide.test.ts`, `tests/doc-unsafe-commands.test.ts`, `tests/glossary-terms.test.ts` |

---

## 10. Operational constraints (`NFR-OPS`)

This section lists what the system refuses to do, such as deploy outside the EU or deploy production from a laptop, and the checks and documents that guide the Owner and the Deployer. The status column shows which rules a test or script enforces.

| ID | Status | Requirement | Target and how |
|---|---|---|---|
| NFR-OPS-01 | `Implemented` | Every stack must deploy to eu-west-1 and fail if pinned elsewhere. | Hard invariant, asserted in each stack constructor. |
| NFR-OPS-02 | `Implemented` | Production stacks must resist accidental deletion. | `--context env=prod` sets `RemovalPolicy.RETAIN` and CloudFormation `terminationProtection`. |
| NFR-OPS-03 | `Implemented` | Every deploy must supply the model ARN. Without it, the deploy fails. | Every `RagRetrievalStack` deploy takes `--context modelArn=<eu. profile ARN>`. |
| NFR-OPS-04 | `Implemented` | Model IDs must never be made up. A missing `MODEL_ARN` must fail at cold start instead of calling an invented ARN. | Hard working rule. |
| NFR-OPS-05 | `Partial` | Generation must run on a model the owner approves, set as configuration and inside the EU. | `modelArn` and the optional `nonAnswerCheckModelArn` come from CDK context. The dev deploy script defaults to the `eu.` Claude Haiku 4.5 profile. Open: the owner chooses the production model. |
| NFR-OPS-06 | `Partial` | Laptops must deploy dev only. Production must deploy only through CI behind a manual approval that shows `cdk diff`. | Hard rule. The CI file has 2 manual jobs, `deployment:review` and `deployment:production`. The GitLab CI pipeline has not run. |
| NFR-OPS-07 | `Partial` | An Owner must be able to stop all spend within minutes. | The Spend stop blocks answer requests only. It does not stop ingestion spend: import, embedding and ingestion jobs keep running. To stop them, follow "To stop ingestion" in the [RUNBOOK](../RUNBOOK.md#spend-stop-blocks-all-query-spend). No production Spend stop drill has run. |
| NFR-OPS-09 | `Implemented` | A change to a create-once Knowledge Base or index setting must need a maintenance window (empty the index, destroy, redeploy), and the runbook must write the procedure. | An operational constraint. |
| NFR-OPS-10 | `Implemented` | A runbook must give each alarm its meaning and first action, and a failure-mode list must say what can fail and what catches it. | The runbook has 1 row per pinned alarm id. |
| NFR-OPS-11 | `Implemented` | A new machine, a target account and a deployment must each have a check. | The toolchain check prints 1 PASS or FAIL line per tool. The dev deploy script with `--checks` checks the account read-only. The quick check checks a deployment. |
| NFR-OPS-12 | `Partial` | A person or agent with no context must be able to deploy to the company account from [deployer guide](../deployer-guide.md). A dev account uses `docs/deploy-dev-from-a-laptop.md`. Steps that only the person with AWS admin rights can do are marked. | The owner goal. No deploy by the deployer agent in the company account yet. |

Where it lives:

| ID | Names | Evidence |
|---|---|---|
| NFR-OPS-01 | `infra/app.ts`, `ingestion-stack.ts`, `retrieval-stack.ts` | `tests/architecture/region.architecture.test.ts` |
| NFR-OPS-02 | `buildApp` in `infra/app.ts` | `infra/ingestion-stack.ts`, `infra/retrieval-stack.ts` |
| NFR-OPS-03 | `infra/retrieval-stack.ts` | `README.md` (Deploy), [dev deploy guide](../deploy-dev-from-a-laptop.md) |
| NFR-OPS-04 | `src/compose.ts`, `query-api-construct.ts`; `AGENTS.md` rule 2 | `src/compose.test.ts` |
| NFR-OPS-05 | [D-45](../decision-log.md#d-45), [D-52](../decision-log.md#d-52); `MODEL_PROFILE_ID` in `scripts/deploy-dev.sh` | Open, owner: choose the production model |
| NFR-OPS-06 | `deployment:review`, `deployment:production` in `.gitlab-ci.yml`; `AGENTS.md` ("Deploying") | `infra/production-deploy-guard.test.ts`, `tests/block-non-dev-deploy-hook.test.ts` |
| NFR-OPS-07 | `docs/RUNBOOK.md` "Spend stop" | None |
| NFR-OPS-09 | `docs/RUNBOOK.md` "Known operational caveats"; [D-22](../decision-log.md#d-22) | D-22 |
| NFR-OPS-10 | `docs/RUNBOOK.md`, `docs/system/failure-modes.md`; [failure-modes.md](failure-modes.md) | `tests/architecture/alarm-names.architecture.test.ts`, `tests/doc-drift.test.ts` |
| NFR-OPS-11 | `./scripts/toolchain-check.sh`, `./scripts/deploy-dev.sh --checks`, `pnpm run quick-check`; `scripts/toolchain-check.sh`, `scripts/deploy-dev.sh`, `scripts/quick-check.mjs` | `tests/toolchain-check-script.test.ts`, `tests/deploy-checks-cli.test.ts`, `tests/quick-check-script.test.ts` |
| NFR-OPS-12 | [deployer guide](../deployer-guide.md), `docs/deploy-dev-from-a-laptop.md` | `tests/deploy-guide.test.ts` |

---

## 11. Where non-functional targets are missing

6 gaps remain. Each item names the rows it affects, what closes it, and who closes it.

1. No latency target. No p50 or p95 budget exists. No uptime SLO and no RPO or RTO is an owner decision, not a gap. Rows: `NFR-LAT-05`. Closes with: a stated latency budget. Owner: Owner.
2. The cost ceiling is not checked against a bill. The production budget comes from an estimate of 0.07 USD a question. Rows: `NFR-COST-04`, `NFR-COST-10`. Closes with: the first real bill. Owner: Owner.
3. Every quality pass mark is provisional. The pass marks, the production grounding threshold of 0.6 and the live Evaluation floor are placeholders or missing. Rows: `NFR-QUAL-01`, `NFR-QUAL-02`, `NFR-QUAL-03`. Closes with: the real-corpus Evaluation set ([deployer guide](../deployer-guide.md) section 5, check 8) and measured baselines. Owner: Owner.
4. The personal-data rule is only partly enforced. This repo defines no Owner role for the audit logs, and sends the full Question text unchanged to `/rag/audit-retrieval`. Rows: `NFR-SEC-15`. Closes with: an Owner role for the audit logs; the owner decided there is no recertification period ([data-flow inventory](data-flow-inventory.md)). Owner: Owner.
5. Alarms reach a person only when 1 value is set. `opsAlertEmail` is a placeholder in the checked-in file, so nobody hears about a failure until a real address confirms the AWS email. Rows: `NFR-OBS-05`. Closes with: a real `opsAlertEmail` and a confirmed subscription. Owner: Deployer.
6. No CI has run. The pipeline in `.gitlab-ci.yml` has not run in GitLab, and `eval:live` is not a blocking job. Rows: `NFR-MAINT-08`, `FR-EVAL-07`. Closes with: a first GitLab pipeline run. Owner: Owner.

All pages: [docs home](../index.md).
