# Alternatives and cost

This page is for the owner who judges the engine choice and the cost. It answers 3 questions:

1. Why did we build on a Bedrock Knowledge Base with S3 Vectors, and not on one of the AWS options?
2. What does a question cost, and what limits stop the spend?
3. What keeps the documents fresh when a sync step fails?

Prices come from the AWS Price List API (eu-west-1) and the AWS pricing pages. The retrieval date of the Price List API values is not recorded. Code facts match the code in this repository.

Each claim carries a label:

- **VERIFIED**: read on an AWS or Anthropic page.
- **REPO**: read in our code or ADRs.
- **INFERRED**: a calculation or judgement, with the reason given.
- `[VERIFY]`: not yet proven. Keep the mark until someone proves it.

Some words used below:

- A **Knowledge Base (KB)** is the Bedrock service that cuts documents into chunks and turns them into
  vectors. It also stores and searches them.
- **S3 Vectors** is the AWS store for vectors. Ours is a customer-managed KB on S3 Vectors in eu-west-1.
- A **Managed KB** is a newer Bedrock KB type. Bedrock picks and runs its vector store, so it cannot
  use our S3 Vectors bucket. The owner closed it as an option.
- **Hybrid search** combines keyword search with vector search. A **reranker** re-orders the
  retrieved passages by relevance.

## The decision

**Owner decision: stay on Knowledge Base plus S3 Vectors, to own the vector store.** REPO

| Topic | Decision | Source |
|---|---|---|
| Engine | KB plus S3 Vectors, chosen to own the vector store, not for cost. | Owner decision; [ADR-0017](../adr/0017-owner-selects-s3-vectors-two-stack-target.md) |
| Managed KB | Closed. The store must be our own S3 vector bucket. The reason is owning the store, not cost. | [D-149](../decision-log.md#d-149) |
| Confluence connector | No new Confluence connector can feed a customer-managed KB. | D-149 |
| Amazon Q Business | Closed. | [D-149](../decision-log.md#d-149) |
| MCP | Only our own MCP server, later, not MVP. | [D-152](../decision-log.md#d-152) |
| Frameworks | No framework is excluded by name. The code test in `AGENTS.md` rule 11 decides. | `AGENTS.md` rule 11 |
| Load | About 25 daily users. Production cap 125 questions a day. | `deployment/production.json` |
| EU data | Storage, vectors and embeddings run in eu-west-1. Generation and the grounding guardrail use `eu.` cross-Region profiles that stay in EU Regions. | `AGENTS.md` rule 1 |
| Non-EU models | The deploy refuses a model whose destination Regions leave the EU. | `infra/model-region-check.ts` |

We compare ourselves with the AWS options on 2 layers (INFERRED). On the policy layer we are stronger than any AWS reference design. We have cite or refuse, the index age on every answer, a hard cost cap and an audit record. On the retrieval layer we are closer to the managed option. We have hybrid search on the S3 Vectors index itself. A reranker runs only when a reranker model is configured, and none is configured by default.

AWS's decision guide says to try Amazon Q Business first, then Bedrock Knowledge Bases, then a custom build. VERIFIED We sit between options 2 and 3. The table below gives the reason for each step away from Q Business. The setting that turns the reranker on is `rerankerModelArn`.

## Ours against the options

| Option | What it gives that we lack | Why we did not choose it | Decision |
|---|---|---|---|
| **Ours: KB on S3 Vectors** (`RagIngestionStack` + `RagRetrievalStack`) | n/a | Lowest running cost; plain CloudFormation; full control of the answer check, cost cap and audit. Retrieval is hybrid (keyword plus vector), with no reranker by default. REPO | [ADR-0017](../adr/0017-owner-selects-s3-vectors-two-stack-target.md); owner decision |
| **Bedrock Managed KB** | Hybrid search always on; a managed reranker (with the managed embedding model only); native connectors including Confluence; sync scheduling; your own KMS key. VERIFIED | It cannot use our S3 Vectors bucket (owner rule). AWS does not say where its managed models run, so the EU rule is unconfirmed. Price: about 4 USD per 1,000 agentic calls plus 5 USD per GB-month. VERIFIED | Closed by the owner ([D-149](../decision-log.md#d-149)) |
| **KB on OpenSearch Serverless** | AWS documents KB hybrid search on RDS, OpenSearch Serverless and MongoDB, not on S3 Vectors. Our code calls the S3 Vectors hybrid query itself instead. The Confluence connector on a customer-managed KB works only with OpenSearch Serverless. VERIFIED | OpenSearch Serverless with a minimum capacity above 0 OCUs has a standing cost, with or without questions. That did not fit about 100 users. A collection group accepts a minimum of 0 OCUs for indexing and for search, so idle compute can cost 0 (AWS docs: Managing capacity limits for Amazon OpenSearch Serverless, https://docs.aws.amazon.com/opensearch-service/latest/developerguide/serverless-scaling.html). An OCU above the minimum costs 0.251 USD an hour in eu-west-1 (Price List API: SKU `2YZ5SY9HGB8A5FTN` search, `DBZRWXD8CUQAHNXK` indexing). Whether a Bedrock KB works on a 0-OCU collection group is `[VERIFY: needs a test KB]`. The Confluence connector is closed to new customer-managed KBs. | ADR-0017 (lowest running cost) |
| **Amazon Q Business** | Per-user permissions (Identity Center); connectors for Confluence, Jira, GitHub. VERIFIED | No GitLab connector; you cannot choose or pin the model; 402 USD per month fixed at 100 users. AWS calls Quick Suite its "next evolution". VERIFIED | Closed by the owner ([D-149](../decision-log.md#d-149)) |
| **AWS sample: `aws-samples/bedrock-chat`** (and the Generative AI Application Builder solution) | Cognito sign-in with WAF; hybrid search through OpenSearch Serverless; multi-tenant KBs; WebSocket streaming. VERIFIED from each README | No cite-or-refuse check, no Content pause and no hard Daily question cap.<br>By default, anyone with the URL can sign up.<br>It defaults Bedrock to us-east-1.<br>AWS support for the Application Builder ends on 2027-02-28; AWS points to native Bedrock KB.<br>`aws-genai-llm-chatbot` is archived.<br>VERIFIED | `AGENTS.md` rule 11: a library earns its place by removing more code than it adds. |

Also checked: Amazon Kendra is closed to new customers. VERIFIED

### Why not native AWS agents, or a framework

Most of the answer path is already native AWS. Bedrock does the retrieval, the generation, the PII mask and the grounding check; AWS Budgets stops the spend and API Gateway throttles requests. Our own code holds only the parts no AWS service offers: the index age on every answer, the daily question cap, the audit record and the importers. Therefore the question is whether a native agent service or a framework would replace those parts, and for each option the answer is no for now.

| Option | Why we do not use it | Decision |
|---|---|---|
| **AgentCore Harness or Runtime** (an agent loop) | The model decides when to search, so the number of model calls per question varies. A price-model estimate puts a question at 1.6 to 3.5 times today's cost. The cap, the grounding check and the audit would still need our Lambda in front. INFERRED | No agent loop; it reopens only with Evaluation set evidence and a new ADR ([D-142](../decision-log.md#d-142)) |
| **AgentCore Memory** | Our `ConversationTable` already keeps the last turns. Memory would add a second store of user questions and answers. INFERRED | Not used |
| **AgentCore Gateway** | Per-user limits need a per-user token that Backstage does not send. Its limits fail open and are weak below about 1 request a second, and it cannot run the grounding check, which needs source, question and answer together. VERIFIED | Later, only to expose our own MCP server ([D-152](../decision-log.md#d-152)) |
| **AgentCore Evaluations** | No reason against: it grades answers outside the answer path. | Adopted for evaluation |
| **Bedrock Agents (classic)** | In maintenance mode and closed to new customers. VERIFIED | Not used |
| **Strands, LangChain, LangGraph, LlamaIndex** | Our answer path is fixed code with 1 model call. A framework would wrap that call and still leave the cap, the grounding check and the audit to us, so it adds more code than it removes. INFERRED | Not used (`AGENTS.md` rule 11) |
| **Amazon Quick, Atlassian Rovo, GitLab Duo, Glean** | Each is a separate product with its own UI, not our Backstage chat. None documents EU-only model processing for both GitLab and Confluence. INFERRED | Not used |

**What would change the decision.** Only the owner reopens a closed option. The Managed KB reopens only if the owner drops the "own S3 vector bucket" rule. An agent loop is a separate question, and it reopens only with Evaluation set evidence and a new ADR. The closures are recorded as [D-149](../decision-log.md#d-149) and [D-142](../decision-log.md#d-142).

### Accuracy evidence

- Anthropic measured 49 % fewer failed retrievals with contextual embeddings plus keyword search. With reranking added, it was 67 %. VERIFIED Their datasets, 2024, not ours.
- We have no exact-ID lookup. Their example failure ("Error code TS-999") now depends on the keyword (BM25) part of hybrid search, which matches the identifier in the page text. REPO
- We compared semantic with hybrid search on our index, in dev, on a 25-case version of the Evaluation set. Recall@12 is equal in every category. Exact-identifier recall@1 goes from 4 to 5, and recall@5 from 7 to 8. No A/B script is kept. REPO
- We have no measured comparison of 2 engines. The ADR for the engine choice lists this as an accepted risk. The real-corpus Evaluation set is the only planned evidence. The set is a Deployer step. REPO

Where it lives:

- [D-268](../decision-log.md#d-268): no exact-ID lookup; hybrid search finds identifiers.
- D-235: no A/B script is kept.
- ADR-0017: the accepted risk.
- `DEPLOYER.md` section 5, check 8: the Deployer step.
- [D-288](../decision-log.md#d-288) and [D-289](../decision-log.md#d-289): the model-choice and reranker-measurement tasks closed without a measurement, so the comparison stays unmeasured.

## The cost model

This projection covers the answer path, which is 1 `Converse` call over a hybrid search. We take the prices from the AWS Price List API for eu-west-1 at list price, with no free tier and no discount.

The production model is configuration, and it is still the placeholder `replace-me` in the production settings. This projection uses Claude Haiku 4.5 on the `eu.` profile, as in dev.

Where it lives: D-203 (the `Converse` path), `GetProducts` (the Price List API call), `context.modelArn` in `deployment/production.json`.

### Calls per question

REPO: `src/modules/answering/answer-policy.ts`, `src/implementations/bedrock/converse-generation.ts`,
`src/implementations/s3vectors/hybrid-retrieval.ts`.

| Call | First question, answered | Follow-up, answered | Refusal at check 1 |
|---|---:|---:|---:|
| Titan Text Embeddings V2 `InvokeModel` (the question) | 1 | 1 | 1 |
| S3 Vectors `QueryVectors` (hybrid) | 1 | 1 | 1 |
| `Converse` rewrite (Haiku, no guardrail) | 0 | 1 | 0 |
| `Converse` answer (Haiku, input-output guardrail) | 1 | 1 | 1 |
| `ApplyGuardrail` contextual grounding | 1 | 1 | 0 |
| `Converse` non-answer check (Haiku) | 1 | 1 | 0 |

The input-output guardrail checks the question with content filters and the prompt-attack filter. It also masks personal data in the answer. The guardrail is defined in `infra/constructs/query-guardrails.ts`.

### Token and text sizes: an upper bound

The recorded dev answers hold latency and answer length only, so each size below is the largest size for the default settings (`numberOfResults` 12, the retriever's default when the setting is absent, `generationMaxTokens` 800, `conversationWindowTurns` 6, no reranker). The settings accept more (`generationMaxTokens` up to 4,096). INFERRED CloudWatch does hold measured token counts per Haiku call. In a 14-day dev window, across 4 dev model ids (641 calls with token data), the largest call had 5,231 input tokens and the largest answer 412 output tokens. Both are under the bounds below.

Where it lives: metrics `InputTokenCount` and `OutputTokenCount` in `AWS/Bedrock` (live dev, `GetMetricData`, statistic `Maximum`).

| Input | Upper bound | Derivation |
|---|---:|---|
| Question | 4,000 tokens | `MAX_QUERY_CHARS` = 4,000 (`src/modules/serving/handler.ts`), at most 1 token a character `[VERIFY: needs a token count of non-Latin text, for example Bedrock CountTokens]` for non-Latin text |
| Passages | 6,144 tokens | 12 passages (`numberOfResults`, `deployment/production.json`) × 512 tokens (`maxTokens`, `infra/constructs/s3-vectors-kb-construct.ts`). The KB counts with the embedding tokenizer, not the Claude one `[VERIFY: AWS docs name no tokenizer for maxTokens; needs a token count of a stored chunk]`. The code also sends passage titles (`[n] title` before each passage, code: `src/implementations/bedrock/converse-generation.ts:335`), and this count excludes them |
| Answer system prompt | 1,048 tokens | 1,048 characters (`SYSTEM_PROMPT`, `converse-generation.ts`) |
| Answer output | 800 tokens | `generationMaxTokens` default (`contracts/query-settings.ts`) |
| Earlier passages (follow-up) | 2,560 tokens | 5 passages (`MAX_HISTORY_PASSAGES`, `earlierPassages`) × 512 tokens, counted like the passages above, so without their headers |
| Answer call input | 11,192 tokens | 1,048 + 6,144 + 4,000 |
| Earlier turns (follow-up) | 28,800 tokens | 6 turns (`conversationWindowTurns` default, D-273) × (4,000 + 800) |
| Follow-up answer call input | 42,552 tokens | 11,192 + 2,560 + 28,800 |
| Rewrite call | 33,021 in, 200 out | 221-character prompt + 28,800 + 4,000; `REWRITE_MAX_TOKENS` = 200 |
| Non-answer check | 5,250 in, 8 out | 408-character prompt + 4,000 + 800 + labels, rounded up; `maxTokens: 8` (`bedrock-non-answer-check.ts`) |
| Grounding check | 56 text units | Clamps in `guardrails-grounding.ts`: source 50 + query 1 + answer 5. AWS bills all 3: it counts "all the characters in the source, query, and model response" (Amazon Bedrock pricing, https://aws.amazon.com/bedrock/pricing/) |
| Content and prompt-attack filters | 4 text units | 4,000 characters; 1 text unit = 1,000 characters |
| Personal-data masking | 5 text units | Masking runs in the Converse call on the whole answer (`converse-generation.ts:39`; `outputEnabled: true`, `infra/constructs/query-guardrails.ts:119`), before grounding. So the 5,000-character grounding clamp does not bound it. The bound is 800 output tokens × characters per token / 1,000: 5 units holds only at 6.25 characters a token or less `[VERIFY: needs characters per output token]` |

### Prices

| Item | Price (USD) | Unit | SKU (Price List API, eu-west-1) |
|---|---:|---|---|
| Claude Haiku 4.5 input, `eu.` profile | 1.10 | 1 million tokens | `Y5XUHY8VXAWRCZYQ` (`EU-MP:EU_InputTokenCount-Units`, "Regional") |
| Claude Haiku 4.5 output, `eu.` profile | 5.50 | 1 million tokens | `KNQVRYRHS3G7EDBA` (`EU-MP:EU_OutputTokenCount-Units`, "Regional") |
| Titan Text Embeddings V2 | 0.000026004 | 1,000 tokens | `3WCTR7VK48VUCXDZ` |
| Guardrail contextual grounding | 0.10 | 1,000 text units | `YHDM8CUH7R33FGFC` |
| Guardrail content filters (prompt attack is a content filter) | 0.15 | 1,000 text units | `DNBN6C5UR33R4K85` |
| Guardrail sensitive information (personal data) | 0.10 | 1,000 text units | `NPW68ZD7BGZPHCV6` (paid units). The free SKU `CBYZU98UJTTT7AGT` is the regex filter: its usage type is `EU-Guardrail-SensitiveInformationPolicyFreeUnitsConsumed` at 0 USD (Price List API), and the pricing page lists "regular-expression sensitive information filters" as free (https://aws.amazon.com/bedrock/pricing/) |
| S3 Vectors `QueryVectors` | 0.0025 | 1,000 requests | `ZKD7YDW4CCCFT4D4` |
| S3 Vectors storage | 0.06 | GB-month | `YETM5A6BS576AP85` |
| S3 Vectors PUT | 0.20 | GB put | `UE6SCDEFKZ5FG6ZE` |
| S3 Vectors query bytes returned | 0.01 | GB | `75VMCJJK9UG9PEZ7` |
| Lambda requests (x86) | 0.20 | 1 million requests | `B5V2RNHAWGVJBZD3` |
| Lambda compute (x86, first tier) | 0.0000166667 | GB-second | `SGGKTWDV7PGMPPSJ` |
| API Gateway REST requests (first 333 million) | 3.50 | 1 million requests | `97HEGEHSUXEP2W8Y` |
| DynamoDB on-demand reads | 0.1415 | 1 million read units | `3ERQSZWPAMX2JWHN` |
| DynamoDB on-demand writes | 0.705 | 1 million write units | `F4EZE5SAMS3D49NJ` |
| CloudWatch Logs ingestion (Standard) | 0.57 | GB | `KJBTQPDHW2H92B8Y` |
| CloudWatch Logs storage | 0.03 | GB-month | `M93YPPU987S2T6U9` |
| Step Functions Standard | 0.000025 | state transition | `XGGWEYVMS82UQ68Y` |

The `eu.` profile is a geographic cross-Region profile. AWS bills it at the "Regional" usage type: the
Global profile is about 10 % cheaper (1.00 and 5.00 USD), per the Bedrock user guide, "Global cross-Region
inference". VERIFIED

### Cost per question: upper bound

USD, from the sizes and prices above. INFERRED

| Item | Arithmetic | First question | Follow-up |
|---|---|---:|---:|
| Embedding | 4,000 / 1,000 × 0.000026004 | 0.000104 | 0.000104 |
| Rewrite | 33,021 × 1.10 / 1 M + 200 × 5.50 / 1 M | 0 | 0.037423 |
| Answer | 11,192 (follow-up: 42,552) × 1.10 / 1 M + 800 × 5.50 / 1 M | 0.016711 | 0.051207 |
| Content and prompt-attack filters | 4 × 0.15 / 1,000 | 0.000600 | 0.000600 |
| Personal-data masking | 5 × 0.10 / 1,000 | 0.000500 | 0.000500 |
| Grounding check | 56 × 0.10 / 1,000 | 0.005600 | 0.005600 |
| Non-answer check | 5,250 × 1.10 / 1 M + 8 × 5.50 / 1 M | 0.005819 | 0.005819 |
| `QueryVectors` | 1 × 0.0025 / 1,000 | 0.000003 | 0.000003 |
| Lambda | 0.5 GB (`QUERY_MEMORY_MB`) × 25 s (timeout) × 0.0000166667 + 1 request | 0.000209 | 0.000209 |
| API Gateway | 1 × 3.50 / 1 M | 0.000004 | 0.000004 |
| DynamoDB, cost guard | 1 read unit + 1 write unit | 0.000001 | 0.000001 |
| Audit record | 1,764 bytes (the audit record of a refusal) × 0.57 / GB | 0.000001 | 0.000001 |
| **Total** | | **0.0296** | **0.1015** |

The Haiku calls make 76 % (first question) to 93 % (follow-up) of the total, and the guardrail checks make most of the rest. The measured Lambda time is lower than the 25 s timeout in the table. The longest recorded answer took 3.2 s, which costs 0.000027 USD. The recorded `latencyMs` is 3,196.

Some items are not in the total:

- DynamoDB calls other than the cost guard (freshness, conversation). Each extra write
  unit a question adds 0.0026 USD a month at the cap. The number of units a question uses is `[VERIFY: needs a measured count]`.
- S3 Vectors bytes processed and returned. Processed bytes depend on the index size `[VERIFY: needs a measured size]`.
- Lambda log lines: 36,510 bytes for 81 invocations in 14 days, about 450 bytes a question, under 0.000001 USD
  (live dev: `AWS/Logs` `IncomingBytes` of the query Lambda log group, `AWS/Lambda` `Invocations`).
- Audit records: in dev, answered records are at most 1,664 bytes (23 records), refused records at most 1,449 bytes
  (25 records). So the 1,764-byte refusal above is larger than every dev record, and an answered record is not
  larger than it (live dev: `/rag/audit-retrieval`, 62 records).
- Bedrock model invocation logging. It is off unless context `invocationLogging=on` (D-153). In dev it is off. `GetModelInvocationLoggingConfiguration` returns no configuration (live dev).

### Cost a month at the production cap

The cap is 125 questions a day (`dailyCap`, `deployment/production.json`): 3,750 questions in 30 days. INFERRED

| Mix | Arithmetic | USD a month |
|---|---|---:|
| Every question a first question, every size at its maximum | 3,750 × 0.029552 | 110.82 |
| Every question a follow-up with 6 full earlier turns | 3,750 × 0.101471 | 380.52 |

The real cost is lower, because real questions and answers are far shorter than the maximum. The recorded answers were 142 to 641 characters. A measured typical cost needs the token counts that Bedrock reports per call, and that measurement is outstanding.

The production monthly budget is 263 USD. The first-question upper bound stays below it, but the follow-up upper bound at the 6-turn window does not: it is 381 USD. If real follow-ups came near this bound, the Spend stop would stop answers at 100 % of the budget.

Where it lives: `monthlyBudgetUsd` (the budget), D-273 (the 6-turn window and the Spend stop).

Fixed monthly items: outstanding. They depend on the production corpus size and its daily change rate,
which nobody has measured:

- S3 Vectors storage: 0.06 USD a GB-month.
- Ingestion, twice a day, of changed content only (SHA check): embedding at 0.000026004 USD per 1,000
  tokens, S3 Vectors PUT at 0.20 USD a GB, and Step Functions at 0.000025 USD a state transition.
- DynamoDB storage: free for the first 25 GB-months.
- CloudWatch Logs storage: 0.03 USD a GB-month, 30-day retention.

For scale: dev tagged spend for 1 to 30 November was 1.17 USD. Dev has 21 sample pages and few questions.

### Closed options, for comparison

From the AWS Price List API and the AWS pricing pages.

- **Managed KB (closed):** about 4 USD per 1,000 agentic calls plus 5 USD per GB-month. VERIFIED
- **Q Business Lite (closed):** 402 USD a month, flat at 100 users. VERIFIED

## 3 cost limits

[![The question path checks index age, the spend stop and the daily question cap before any model call](../assets/slides/cost-timeline.png)](../assets/slides/cost-timeline.png)

[View the steps](../assets/slides/cost-timeline.gif)

Billing data arrives hours late. Therefore the daily question cap is the real-time limit, and the monthly budget is the slow limit. The Spend stop is 1 DynamoDB item that closes `/query` until a person clears it. All 3 limits apply to answers only, not to the cost of the sync.

| Limit | Values | How it works | Where |
|---|---|---|---|
| **Daily question cap** | Context `dailyCap`, per UTC day. Values: `DEPLOYER.md`, "The file, filled". | Past the cap, the API returns 429 and `CapReachedAlarm` emails `OpsAlerts`. Each question costs 1 strongly consistent Spend stop read and 1 conditional counter update. It works from minute 1. | `deployment/production.json` (`dailyCap`); `DEFAULT_DAILY_CAP` (`contracts/query-settings.ts`); `DynamoCostGuard` (`src/implementations/dynamo/dynamo-cost-guard.ts`) |
| **Spend stop** | 1 DynamoDB item | It closes `/query`. Setting it by hand always works (`docs/RUNBOOK.md`, "Spend stop"). | `DynamoCostGuard.authorizeAnswer` |
| **Monthly budget that sets the Spend stop** | Context `monthlyBudgetUsd`, at least `dailyCap` × 30 × 0.07. Values: `DEPLOYER.md`, "The file, filled". The daily budget only emails. | Filtered on the `project` tag. Alerts at 50 % and 80 % actual and 100 % forecast. 100 % actual starts the Budget watcher, which sets the Spend stop. A Cost Anomaly alert at 10 USD only emails. | `deployment/production.json` (`monthlyBudgetUsd`); `infra/config.ts`; `infra/constructs/cost-control-construct.ts` |

Other guards:

- API Gateway allows 3 requests per second (burst 10).
- The query Lambda runs at most 20 at once.
- The Backstage backend allows each User 1 question in flight and 10 per minute.
- A question has at most 4,000 characters.
- Generation uses temperature 0.2 and at most 800 output tokens.
- CDK tags model spend. It copies the `eu.` profile into a tagged application inference profile.

The generation values are the `generationTemperature` and `generationMaxTokens` defaults in `contracts/query-settings.ts`.

What is still missing:

| Gap | Detail | Next step |
|---|---|---|
| **Anonymous Users can spend the cap** | In mode `none` ([access](system-map.md#read-this-first-access-and-status)), any caller can use the org-wide cap. Mode `secret-header` is the control (ADR-0020). | Caller fairness is open work |
| **Rejected requests still cost a little** | A request rejected at the entry (wrong secret, origin, content type or JSON) reads nothing and writes a best-effort audit event. A request stopped inside the answer path first reads the freshness record. | Caller fairness is open work |
| **Tagged spend shown in dev, not yet in production** | Cost Explorer shows tagged spend only for usage after the `project` tag is activated. In dev the tag is `Active`, and Cost Explorer shows `project$rag-system` 1.17 USD for 1 to 30 November and 0.13 USD for the next 2 days (live dev: `ListCostAllocationTags`, `GetCostAndUsage`). | Verify tagged model spend; check the company account after its first month `[VERIFY: needs the company account]` |
| **Budget data lags** | Billing data arrives hours late, so a budget alert fires after the money is spent. The Daily question cap is the real-time limit. | INFERRED |
| **The sync is not capped** | The budget and the Spend stop close `/query` only. They do not stop import or indexing, so a large first sync still runs. | none |

## Sync resilience

The sync runs twice a day ([times](architecture.md#the-ingestion-path-end-to-end)), and it retries transient source errors in 4 attempts, with a 180 s budget for its backoff waits per importer call. A `Retry-After` wait that the call cannot sleep goes to Step Functions, which waits and retries. Failure handling per step is in [failure modes](failure-modes.md) and the [architecture reference](architecture.md). The limits at company size are in [sync path at company size](non-functional-requirements.md#sync-path-at-company-size). The `project` metadata budget and the 48-hour index warning are in the [non-functional requirements](non-functional-requirements.md).

2 live checks in dev, run against the source mock, show that a failure stays inside 1 source or 1 job:

| # | Check | Result | Source |
|---|---|---|---|
| L2 | 1 source fails | Each source runs in its own `ImportSource` execution, so a GitLab failure cannot affect Confluence. An architecture test proves the separation. In the dev test with the source mock, GitLab failed and Confluence succeeded. | `infra/constructs/import-source-construct.ts` |
| L1 | A job ends half-way | `IndexSource` writes the last complete sync and `partial` only after a clean job on a complete import, and it deletes the source lock in the same DynamoDB transaction. After a failed job, a document failure, an incomplete import or a rejected start, it deletes the source lock without the commit. When the job status or the start is uncertain, it keeps the lock for the next schedule. The dev test with the source mock passed. | `ingestion/aws/source-lock.ts`, `ingestion/handlers/finalise-index.ts` |

The sync uses no webhook, for 2 reasons:

- With a twice-daily sync, a webhook adds a public route and a GitLab Premium dependency, and no speed.
- No AWS service has a GitLab connector, so the GitLab importer stays.
