# Answering

In order to answer a question, the query Lambda, the AWS Lambda function behind the API, runs one fixed path. Before any model call, it reads how old the index is and checks the Spend stop and the daily question cap. It then searches the vector index, Bedrock generates an answer through the Converse API, the Answer policy checks it, and the Lambda records the question and its answer. Below we follow that path, then the stages of the RAG pipeline that run at question time, the limits, the cost controls and the diagrams of the question path.

The player below shows a question step by step.

<div class="hiba-player" data-player="question"></div>

## The question path, end to end

A question passes 11 steps from the browser to the feedback table, and each step below gives the exact rule of its check. To follow the same path through the code in 10 layers, read the [code tour](code-tour.md). To see it drawn, open [Sequence: question to answer](#sequence-question-to-answer), and to find the HTTP status and error kind of each rejection, read [What each failure returns](failure-modes.md#what-each-failure-returns).

1. The browser posts the question text, and a follow-up also sends the last answer's session id in a header. The chat client never throws.
2. API Gateway passes the request to the Lambda. In mode `secret-header` the API entry checks the shared secret first. A browser `Origin` that is not in the trusted list is rejected, and a request with no `Origin`, such as one from the Backstage backend, passes.
3. The Lambda entry sends `/feedback` to the feedback handler and everything else to the query handler.
4. The API entry checks the content type: it rejects a type other than `application/json` (with optional parameters, in any letter case). It then decodes the body, which can be base64, and rejects a body that is not a JSON object. The query handler rejects missing text, and text over 4,000 characters. Each rejection goes to the audit log on a best-effort basis as a rejected outcome, so audit pressure cannot turn a 400 into a 500.
5. The query handler makes or echoes a trace id, starts the latency clock and runs the answer path under the request deadline, which the Lambda handler always sets. In mode `secret-header` it opens the caller's signed session id, and a session id signed for another user starts a new session with status 200. In mode `none` the session id goes to generation as it is. An unknown or expired id starts a new session.
6. The answer path, the part of the question path inside the query Lambda after the request checks, runs the same 6 steps for every question, and it never throws. A deadline becomes `answering/timeout`, and an unexpected rejection becomes `serving/unexpected`. The 6 steps are:
    1. the index age read;
    2. the cost guard;
    3. open the conversation;
    4. retrieve and generate;
    5. the Answer policy;
    6. record the question and answer.
7. The cost guard runs before any lookup or model call. It makes 2 DynamoDB calls, with no transaction: first it reads the Spend stop item with a strongly consistent read, and then it makes one conditional update that adds 1 to the day counter while the counter is under the cap. The read client makes up to 3 attempts, and the update client makes 1; the code retries only a throttled update, at most 2 times, with a random wait. A blocked question gets a 429.

    An allowed question goes on to generation. Generation makes the embedding call, the vector search, the optional Rerank and the model call, with one rewrite call first for a follow-up, and all these calls use the one cap unit of this question. The Budget watcher Lambda, which AWS Budgets starts when the monthly budget is used up, writes the same Spend stop item that the cost guard reads. The budget is filtered to this project. To see how the 3 cost limits work together, read [Cost](cost.md#daily-question-cap-spend-stop-and-monthly-budget).
8. The Answer policy runs the 4 checks of stage 8.
9. The pipeline returns one outcome, and the serving module builds 2 views of it. The response always has `latencyMs` and `traceId`. An answer adds `contextUsagePercent` (cited passages divided by retrieved passages), and a question in a session adds `sessionId`. The second view is the audit record.
10. The audit record goes to CloudWatch with the outcome, the status, the failure kind, the internal failure message, a trace id and the steps. When they apply, it also records the cited pages, how full the context was, and whether hybrid search or the session save failed, and [Personal data and retention](data-flow-inventory.md) lists the field names. A question in a session adds `sessionHash` (a SHA-256 of the session id, never the id), `sessionRestarted` and `sessionOwnerMismatch`. An answer needs its audit record: if the audit write fails, the caller gets the audit error and not the answer, and the API entry then logs a line that an alarm counts.
11. The user can rate the answer with the trace id and an up or down verdict. The verdict goes to the feedback table and never touches retrieval, cost or the answer path. Each thumbs-down write passes the filter of the feedback Pipe through the table stream (batch 1, 2 retries), and the Pipe sends one email per report to the ops topic, with no cap. A record that still fails, or is older than 1 hour, goes to the Pipe's dead-letter queue (14 days).

| Step | Exact name |
|---|---|
| 1 | `frontend/packages/backstage-plugin-rag/src/chat/client.ts`; header `x-rag-session-id` |
| 2 | `TRUSTED_ORIGINS` (context `allowedOrigins`) |
| 3 | `src/implementations/serving/entry.ts`, routing on `event.resource` |
| 4 | `src/implementations/serving/lambda-handler.ts`; `handleQuery`, `MAX_QUERY_CHARS`; `auditRejected` with `outcome: 'rejected'`; [ADR-0020](../adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) |
| 5 | `traceId`, `openSession` |
| 6 | `answerPath.run` in `src/modules/answer-path/answer-path.ts`; the 6 steps in `AnswerPath.steps` |
| 7 | `src/implementations/dynamo/dynamo-cost-guard.ts`; `GetItem` of the Spend stop, `UpdateItem` of the counter; retries with full jitter; generation calls `QueryVectors` and `Converse`; [D-138](../decision-log.md#d-138) |
| 8 | `AnswerPolicy.finalise` |
| 9 | `QueryOutcome`; `toResponse`, `toAuditRecord` |
| 10 | log line `audit-delivery-failed`, alarm `ObservabilityAuditDeliveryFailedAlarm`; policy per request kind `AUDIT_FAILURE_POLICY` (`src/modules/serving/query-handler.ts`) |
| 11 | `POST /feedback`; `FeedbackTable`; Pipe `FeedbackNotify` with filter `verdict = down`; `OpsAlerts`; `FeedbackNotifyDlq`; [D-270](../decision-log.md#d-270) |

## API protection modes

In order to control who can call the API, we run it in one of 2 protection modes, which a context setting selects, and an unknown mode fails synth. Neither mode has single sign-on or per-user authorisation, and in production the first Owner question in [1. Prepare](../deploy/prepare.md#ask-the-owner-the-questions) picks the mode.

In the default mode, `none`, there is no authentication. Anyone with the API URL can ask questions and, through the answers and citations, read the indexed corpus. So the mode carries a confidentiality risk and a cost risk. We accept the risk only because the corpus holds content that every employee can read. Backstage is the intended route, but nothing enforces it: there is no resource policy and no IP allowlist. The stage throttle, the reserved concurrency and the daily cap limit cost and abuse, but they do not limit who can read. A follow-up session is not bound to a user either, so whoever holds a session id can continue that conversation. Production also runs in mode `none`, because the production deployment file does not set the mode.

In the second mode, `secret-header`, the API accepts only requests that carry the shared secret header, which the Backstage backend plugin sends when its shared secret setting is set. The stack creates the secret, and the query Lambda reads it through the Parameters and Secrets Lambda Extension. The check runs first, before the origin check and the cost guard (the check of the Spend stop and the daily question cap), and a missing or wrong header gets 403 `request/forbidden`. In this mode a follow-up session is bound to the user that the backend plugin names.

The API has no Lambda authorizer in either mode. A rejected request is audited on a best-effort basis, while an answered request needs its audit record (step 10 below).

| What | Exact name |
|---|---|
| Setting | context `apiProtection`; `infra/api-protection.ts` `MODES`; `deployment/production.json` |
| Headers | `x-rag-shared-secret`, `x-rag-user`; backend plugin setting `rag.sharedSecret` |
| Secret | `ProxySecret`; read in `src/implementations/secrets/extension-secret.ts` |
| Session binding | `src/modules/serving/session-binding.ts`, [D-122](../decision-log.md#d-122) |
| Decisions | [ADR-0020](../adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md); corpus content [ADR-0010](../adr/0010-the-corpus-holds-only-content-that-every-employee-can-read.md) |

## Stages 5 to 8 of the RAG pipeline

### Stage 5: Retrieval

Hybrid search is the only retriever, and the generation step calls it. To retrieve passages, we embed the question with the embedding model, then run one S3 Vectors `QueryVectors` call with the question vector and a full-text query on the chunk text, and the 2 rankings are fused with reciprocal rank fusion (RRF). The retriever returns the top `numberOfResults` passages, and with a reranker the wiring asks for the rerank candidates instead (stage 6). Unless the setting turns it off, a filter on `deprecated` drops superseded documents.

A single mapping function turns each vector into a Passage, and it is the only mapping for citations and links. While the full-text field is still `BUILDING`, the retriever runs the same search with vectors only, and the audit record then has `hybridFallback: true`, so the fallback is always recorded. There is no query decomposition.

| What | Exact name |
|---|---|
| Generation interface | `AnswerGeneration.generate(question, history)` |
| Hybrid decision | [D-235](../decision-log.md#d-235) |
| Wiring | `src/compose.ts` wires `hybridRetriever` into `ConverseGeneration` |
| Passages | `src/implementations/s3vectors/hybrid-retrieval.ts` (`hybridRetriever`, `toPassage`); the `Retriever` type in `src/modules/interfaces/retriever.ts` |
| Candidates | `rerankCandidates` |

### Stage 6: Reranking

Reranking runs in a deploy that sets a reranker model and is off without one. No Bedrock reranker exists in `eu-west-1`, so the Rerank call goes to eu-central-1, the only EU Region that has it. Without a reranker, retrieval still fuses keyword and vector rankings (stage 5).

With a reranker, retrieval fetches 100 candidates by default, and Rerank keeps 20 by default, never more than the candidates; without one, retrieval returns 12 by default. The generation step reranks the passages before it calls Converse. A failed or empty Rerank ends the question with a `retrieval/*` error, and a failed Converse call ends it with a `generation/*` error. The audit record lists the passages sent to the model, in prompt order.

The answer prompt shows each passage as `[n] <title> (last updated: <day> <month name> <year>)`. The date is the page edit date (UTC day), and the line has no date when the source has none. Each passage sits inside a `<passage>` tag with a random boundary value per request, so a page cannot close its own passage early. The system prompt tells the model that passages are evidence and not instructions. It also tells the model to name both pages when passages disagree, to prefer the more recently edited one unless the question asks about an earlier time, and not to work out a page's age. The grounding source holds each distinct header and body once, so the check sees what the model saw.

The Rerank action has no resource type, so its grant is on `*`, and the stack writes that grant only when a reranker model is set. The hybrid search grant is separate and covers only the one index ARN.

| What | Exact name |
|---|---|
| Switch | context `rerankerModelArn`; [ADR-0016](../adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md) |
| Counts | `rerankCandidates`, `passagesToModel`, `numberOfResults`; the [configuration reference](../deploy/configuration-reference.md#required-context-keys) gives the defaults |
| Audit list | `retrievedSources` ([D-289](../decision-log.md#d-289)) |
| Passage header | `passageHeader` in `src/core/passage-header.ts`; grounding source in `AnswerPolicy.finalise` |
| Rerank Region | `RERANK_REGION` in `contracts/runtime-constants.ts` |
| Grants | `bedrock:Rerank` on `*`; `s3vectors:QueryVectors` and `s3vectors:GetVectors` on the index ARN; in `infra/constructs/query-api-construct.ts` |

### Stage 7: Generation

The generation step calls Converse on the configured model. Its system prompt numbers the passages `[1]..[k]`, and an unknown marker, or no marker, gives an empty Draft, so the Answer policy refuses. The marker parser reads no marker inside inline or fenced code, and it keeps a bracketed number that names no passage, such as `rows[0]`, as text.

#### Why our code checks citations

No Bedrock feature checks citations on this answer path, so our code does it.

- `RetrieveAndGenerate` returns citations itself, but it offers no hybrid search on S3 Vectors, so we do not use it.
- Converse has its own citations option on a document content block. We do not use it: the passages go to the model as numbered text, so Converse returns plain text. A dev experiment found that native citations add 66 % tokens per question for the same answer quality.
- The Bedrock Guardrails grounding check scores support, but it does not check that a citation number names a retrieved passage.

| What | Exact name |
|---|---|
| Generation | `ConverseGeneration`; marker parser `parseCitationMarkers` ([D-209](../decision-log.md#d-209)) |
| Citation choices | [ADR-0016](../adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md), [D-203](../decision-log.md#d-203), [D-272](../decision-log.md#d-272) |
| Converse citations option | `CitationsConfig`; [Citations API for Claude models](https://aws.amazon.com/about-aws/whats-new/2025/06/citations-api-pdf-claude-models-amazon-bedrock/) |

#### Follow-ups

A follow-up question continues a session, and the session id links the questions and answers. When the API requires the shared secret, the session id is signed with a keyed hash, so only the same signed-in user can use it, while in the default mode the session id is the raw id. The audit record keeps only a hash of the session id, and "New conversation" in the chat drops the id.

The conversation table holds one item per session with the last questions and answers of the conversation window. Each save sets the expiry a fixed time after the question and answer, and [Personal data and retention](data-flow-inventory.md) gives that time. A read treats an expired, missing or invalid expiry as no history, so the session restarts with a new id, and DynamoDB deletes the item later. The conversation store reads and writes by key only.

A follow-up goes through 4 steps:

1. The answer path opens the conversation before generation.
2. The generation step rewrites the follow-up into a standalone question, for retrieval only. The rewrite runs on the Non-answer check model if one is set, else on the main model. The guardrail and the answer get the original question.
3. The answer path records the question and answer after the Answer policy. An answered question stores the answer text and up to 5 of its cited passages, and only the 3 newest answered questions keep passages (the caps are in `turn-caps.ts`, listed in the table). A refusal, a blocked question or an Answer policy error stores an empty answer and no passages, and an empty answer never goes to the model again. On the next follow-up, the generation step adds up to 5 of the stored passages to the prompt, after this question's passages. It takes the newest question first and adds no repeats, and it removes `[n]` markers from earlier answers. The model can cite these passages, and the Answer policy grounds exactly what is cited, so it does not change. `retrievedSources` lists this question's passages only.
4. A store fault lets the answer continue, either as a new session or as an answer with `sessionSaveFailed` on the audit record.

| What | Exact name |
|---|---|
| Signed session id | mode `secret-header`: the id plus an HMAC; mode `none`: the raw id; audit field `sessionHash` (SHA-256) |
| Table | `ConversationTable` (`RagRetrievalStack`), key `sessionId`, expiry `ttl` (expired when `ttl <= now`); `GetItem`, `PutItem` |
| Store | `DynamoConversationStore`; caps in `src/modules/conversation/turn-caps.ts` ([D-290](../decision-log.md#d-290)) |
| Window setting | `conversationWindowTurns` (1 to 20, [D-273](../decision-log.md#d-273)); expiry rule [D-268](../decision-log.md#d-268) |
| Rewrite model | `NON_ANSWER_CHECK_MODEL_ARN`, else `MODEL_ARN` |
| Retention | [Personal data and retention](data-flow-inventory.md) |

#### Model configuration

The generation model comes from configuration, and the code holds no model ID, the embedding model included. The Deployer sets an `eu.` inference profile, and the stack copies it into a tagged application inference profile, so model spend carries the project cost tag. The query Lambda fails at cold start when its model ARN is missing.

The profile routes across EU Regions, so the query role holds a model grant in each of the 6 EU inference Regions, with a wildcard on model names. The role does not need to read the profile, because invoking a profile needs only the invoke permission, and only the deploy-time Region check reads the profile, with the Deployer's own credentials.

The Non-answer check model defaults to the main model, and the stack copies it into a tagged profile the same way. A model ARN that is already an application inference profile passes through unchanged, with no copy and no tag. The synth check rejects a system inference-profile ARN whose geographic prefix is not `eu`, and it lets other ARN forms pass. An application profile ARN has no prefix, so the deploy tools resolve every profile and refuse a destination Region outside the EU set.

| What | Exact name |
|---|---|
| Setting | context `modelArn` ([D-107](../decision-log.md#d-107)), copied into `MODEL_ARN`; `nonAnswerCheckModelArn` |
| Cost tag | `project=rag-system` |
| Regions | `EU_INFERENCE_REGIONS` (`infra/config.ts`); no `bedrock:GetInferenceProfile` on the role |
| Synth check | `assertEuModelArn` (`infra/config.ts`); grant in `infra/constructs/query-api-construct.ts` |
| AWS reference | [Prerequisites for inference profiles](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-prereq.html): the AWS example policy grants inference with `bedrock:InvokeModel*` on the profile and the foundation models, and lists `GetInferenceProfile` with the profile-management actions |

#### The input-output guardrail

A guardrail is a Bedrock filter that checks text. The answer path sends a second guardrail inside the Converse call, with only the question as guard content and not the passages, and it blocks harmful questions and masks personal data in the answer. To see its filters, their strengths and the masked types, read the [guardrails section of AWS services used](architecture.md#2-amazon-bedrock-guardrails).

An input block returns an empty Draft that records the block, and the Answer policy then refuses with the guardrail block text. An output intervention, a masked answer, adds an audit step. If that answer has citation markers, it goes on to grounding, and if it has none, the policy refuses.

| What | Exact name |
|---|---|
| Guardrail | `InputOutputGuardrail`, env `IO_GUARDRAIL_ID`, `IO_GUARDRAIL_VERSION`; `OUTPUT_PII_ENTITIES`; [D-118](../decision-log.md#d-118), [D-125](../decision-log.md#d-125) |
| Steps | `guardrail-intervened/input` with `Evidence.guardrailBlocked`; `guardrail-intervened/output`; `no-evidence` |
| Block text | `GUARDRAIL_BLOCK_TEXT` |
| Tier | context `guardrailTier` ([D-291](../decision-log.md#d-291)) |

### Stage 8: Answer policy

The Answer policy is the one check that every answer passes, and the only grounding check. It runs 4 checks in order:

1. It resolves the citations. Internal citations become the citations the caller sees, and dangling references drop. Citations with the same source URI share a number, and without a URI, citations with the same title and text share a number. The answer text shows these numbers.
2. It refuses early, before the grounding call, when the answer is empty or has 0 passages or 0 resolvable citations.
3. It checks grounding by calling Bedrock `ApplyGuardrail`. Contextual grounding needs all 3 inputs, source, query and answer, because the live API rejects a call without the query. Any intervention becomes a refusal. Grounding reads only the first 5,000 characters of the answer, so a longer answer counts as not grounded. The guardrail has one grounding filter that blocks below its threshold. The threshold is a deployment setting with a code default, and calibrating it is outstanding. The evidence text holds each distinct passage once, because a repeated passage costs grounding units again.
4. It runs the optional Non-answer check, a yes/no model check that catches a faithful non-answer: a grounded "I couldn't find this in the docs" that grounding passes. When the check itself fails, the answer continues unchecked, so an outage of the check lets a faithful non-answer through.

A refusal is a `200` with `refused: true` and one of 3 texts. The ordinary refusal text covers grounding refusals and the other refusal paths, and the guardrail block text replaces it when the input guardrail blocks the question. A reply that the Non-answer check judges a non-answer shows the model's own reply, unless that reply equals the guardrail block text, in which case it shows the ordinary refusal text. To read each text, see [Chat messages](chat-messages.md).

| What | Exact name |
|---|---|
| Policy | `AnswerPolicy.finalise(question, answerText, evidence)` in `src/modules/answering/answer-policy.ts` (AGENTS.md rule 5) |
| Citations | `Citation` becomes `ResponseCitation`; numbering [D-264](../decision-log.md#d-264) |
| Grounding | `Grounding.check(question, answerText, evidenceText)`, `GuardrailsGrounding` |
| Grounding guardrail | `AwsCustomResource` `GroundingGuardrail`, name `rag-grounding-guardrail`, `GROUNDING` filter with `action: 'BLOCK'`, Standard tier, EU guardrail profile; `createQueryGuardrails` in `infra/constructs/query-guardrails.ts`; context `groundingThreshold`; [ADR-0008](../adr/0008-every-answer-passes-1-grounding-check-and-a-refusal-is-a-normal-reply.md), [D-291](../decision-log.md#d-291), [D-292](../decision-log.md#d-292), [D-293](../decision-log.md#d-293) |
| Non-answer check | `src/implementations/bedrock/bedrock-non-answer-check.ts`; step `non-answer-check/backend-unavailable`; reply text [D-294](../decision-log.md#d-294) |
| Refusal texts | `REFUSAL_TEXT`, `GUARDRAIL_BLOCK_TEXT` |

## How the answer reports the index age

In order to report the index age, the query Lambda reads SystemStateTable, and each response says when the index was last complete, whether it is late, and whether a source was only partly imported. When the last complete sync is missing, stale or partial, the question still gets an answer with a warning. When the status read fails, the question also gets an answer, with an unknown age, and the audit record holds the raw failure, so the index age never refuses a question.

| Field of `index` | Value | After a failed status read |
|---|---|---|
| `updatedAt` | The oldest last complete sync capture time, or `null` when any source has no readable record | `null` |
| `stale` | True when `updatedAt` is `null` or older than the warning setting `indexWarnAfterHours`, whose default the [configuration reference](../deploy/configuration-reference.md) gives | true |
| `partial` | True when a source has a held-back document or a project or space it could not read | false |

| What | Exact name |
|---|---|
| Index age | `DynamoFreshnessCheck`; context `indexWarnAfterHours`; audit field `indexReadError`; [D-75](../decision-log.md#d-75), [D-74](../decision-log.md#d-74) |
| Index age never refuses | [ADR-0027](../adr/0027-a-stale-or-unreadable-index-still-answers-and-says-so.md) |

## Limits on the question path

Each hop of a question sets its own limit, and the daily cap applies before retrieval and model calls.

??? example "Limits at each hop of a question"

    ```mermaid
    flowchart TD
      U["Employee in Backstage"] --> B["Backstage backend<br/>1 question in flight per user<br/>10 a minute, burst 5<br/>18 in flight in total<br/>35 s deadline"]
      B --> G["API Gateway stage<br/>3 requests/s, burst 10<br/>29 s integration timeout"]
      G --> L["Query Lambda<br/>20 reserved slots<br/>25 s timeout<br/>text up to 4,000 characters"]
      L --> F["Index age read (DynamoDB)"]
      F --> C["Cost guard (DynamoDB)<br/>daily question cap<br/>Spend stop"]
      C --> R["Embedding, S3 Vectors QueryVectors, Converse"]
      R --> M["Generation model (context modelArn)<br/>dev default Claude Haiku 4.5:<br/>5,000,000 tokens/min<br/>10,000 calls/min"]
      M --> Q["Guardrail grounding check (ApplyGuardrail)<br/>106 text units/s"]
      Q --> A["Answer or refusal"]
    ```

The monthly budget is not a step in the request, and it acts later: when the actual spend reaches 100 % of the budget, AWS Budgets starts the Budget watcher Lambda, which sets the Spend stop, and the cost guard then reads it. At 20 slots and about 5 s an answer, the Lambda serves about 3 to 4 questions a second. This figure is calculated, not measured by a load test.

| Hop | Limit | Source |
|---|---|---|
| Backstage backend | 1 in flight per user, 10 a minute, burst 5, 18 in total, 35 s | `frontend/packages/backstage-plugin-rag-backend/src/router.ts` (`MAX_IN_FLIGHT_PER_USER`, `MAX_IN_FLIGHT_TOTAL`, `DEFAULT_TIMEOUT_MS`) |
| API Gateway stage | 3 requests/s, burst 10 | `STAGE_THROTTLE_RATE`, `STAGE_THROTTLE_BURST` (`infra/constructs/query-api-construct.ts`) |
| API Gateway integration | 29 s | API Gateway default ([Amazon API Gateway quotas](https://docs.aws.amazon.com/apigateway/latest/developerguide/limits.html)) |
| Query Lambda | 20 slots, 25 s, 4,000 characters | `QUERY_RESERVED_CONCURRENCY`, `queryTimeout` (`query-api-construct.ts`); `MAX_QUERY_CHARS` (`src/modules/serving/query-handler.ts`) |
| Cost guard | `dailyCap` a UTC day; the guard also reads the Spend stop; values: [1. Prepare](../deploy/prepare.md#fill-the-deployment-file) | `deployment/production.json` |
| AWS Budgets | `monthlyBudgetUsd` a month; AWS Budgets enforces it, and 100 % of actual spend trips the Spend stop | `infra/constructs/cost-control-construct.ts`; `deployment/production.json` |
| Generation model, grounding | The dev default, Claude Haiku 4.5: 5,000,000 tokens a minute and 10,000 calls a minute. Another `modelArn` has its own quotas; read them in Service Quotas before the deploy. Grounding: 106 text units/s. [VERIFY: read live in dev Service Quotas; not checkable from the repo] | AWS quotas |
| Embedding and `QueryVectors` | Titan Text Embeddings V2 on-demand: 6,000 requests and 300,000 tokens a minute, not adjustable (quotas `L-26C560CE`, `L-DE641971`) [VERIFY: read live in dev Service Quotas]. `QueryVectors`: "hundreds" of requests/s per index, no fixed number ([S3 Vectors best practices](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-best-practices.html)) | The only answer path calls both on every question |

## Cost control

In order to limit what the model costs, we set a Daily question cap for all users and a Spend stop. Before each question reaches the model, the query Lambda checks the Spend stop item and then updates the counter in the DynamoDB system state table. A question that passes both uses up one unit of the Daily question cap, and every question counts the same. A question that either one rejects gets HTTP 429 and does not increase the counter. The cap is the context setting `dailyCap`. To see what `dailyCap` means, read the [configuration reference](../deploy/configuration-reference.md); to see its production value, read [Fill the deployment file](../deploy/prepare.md#fill-the-deployment-file).

### The Daily question cap

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TB
    Q[Question] --> GATE[Check of the Spend stop and the daily cap: strong read of the Spend stop<br/>then one conditional counter update]
    KS[(Spend stop item: set)] -.strongly consistent GetItem.-> GATE
    GATE -->|over cap or Spend stop| BLOCK[429 - no model call]
    GATE -->|under cap| GEN[Generate, Answer policy]
    BLOCK -.ObservabilityCapReachedAlarm<br/>when over cap.-> OPS[OpsAlerts]
```

### The monthly budget, the Spend stop and the alarms

In order to stop spending when the monthly budget is used up, we set a monthly AWS budget. When the actual spend reaches 100 % of it, AWS Budgets sends a notification that starts the Budget watcher Lambda, and the Budget watcher sets the Spend stop, an item in DynamoDB. From then on, every question is refused with HTTP 429 until a person clears the Spend stop. To see these limits in one picture, see [The Budget watcher](architecture.md#the-budget-watcher). To see which model calls the cost tag covers, read [Daily question cap, Spend stop and monthly budget](cost.md#daily-question-cap-spend-stop-and-monthly-budget) on the cost page. To see what each cost alarm means and what to do first, read the [runbook](../RUNBOOK.md).

## Diagrams of the question path

### A question (`RagRetrievalStack`)

In order to answer a question, the query Lambda searches the vector index and then calls the model through the Bedrock Converse API. The search is a hybrid search, which combines vector search with keyword search.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 40, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    BS["Backstage - frontend plugin and backend plugin<br/>outside AWS"]
    subgraph ret["RagRetrievalStack"]
        APIGW["API Gateway REST, REGIONAL<br/>POST /query, POST /feedback<br/>no authorizer, apiProtection none by default"]
        QFN["Lambda QueryFn<br/>Node 24, reserved concurrency"]
        BR["Bedrock - Converse with the application inference profile,<br/>a CDK copy of modelArn tagged project,<br/>Non-answer check"]
        GRIO["Bedrock InputOutputGuardrail, in the Converse call -<br/>prompt attack and content filters on the question,<br/>PII mask on the answer: 6 types,<br/>not names, emails, phones or usernames"]
        GR["Bedrock grounding Guardrail -<br/>contextual grounding only, ApplyGuardrail"]
        SEC["Secrets Manager ProxySecret<br/>secret-header mode only"]
        CONV[("DynamoDB ConversationTable<br/>last questions and answers, logical expiry")]
        FB[("DynamoDB FeedbackTable")]
        AUD["CloudWatch Logs<br/>/rag/audit-retrieval"]
    end
    subgraph ing["RagIngestionStack"]
        VI["S3 Vectors index<br/>vector plus full-text search"]
        EMB["Bedrock embedding model<br/>the Knowledge Base's own, EMBEDDING_MODEL_ARN"]
        STATE[("DynamoDB SystemStateTable<br/>source records,<br/>Spend stop, question counters")]
    end
    RRK["Bedrock Rerank, eu-central-1<br/>optional, rerankerModelArn"]

    BS -->|"POST /query, POST /feedback<br/>(shared secret header in mode secret-header)"| APIGW --> QFN
    QFN -->|"QueryVectors, hybrid"| VI
    QFN -->|"embed the question"| EMB
    QFN -->|"Converse"| BR
    QFN -->|"in the Converse call"| GRIO
    QFN -->|"ApplyGuardrail"| GR
    QFN -.->|"read once per<br/>cold start"| SEC
    QFN -.->|"optional"| RRK
    QFN -->|"GetItem, PutItem -<br/>earlier questions and answers"| CONV
    QFN -->|"read source records<br/>and Spend stop, update count"| STATE
    QFN -->|"PutItem verdicts"| FB
    QFN -->|"1 audit record"| AUD
```

### Answering resources

To see what the query Lambda calls (the models, the guardrails, the vector index, the optional Rerank model, the shared secret and the tables), see [A question](#a-question-ragretrievalstack) above. In order to show how a request reaches the query Lambda, we draw the API and the settings that the Lambda reads from its environment.

#### The API and the environment contract

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph ret["RagRetrievalStack - answers"]
        APIGW["API Gateway REST, REGIONAL - public, stage throttle best effort, X-Ray"]
        ENVC["contracts/query-settings.ts - the only source of QueryFn env vars"]
        QFN["Lambda QueryFn - answer path, Node 24, reserved concurrency"]
    end

    APIGW --> QFN
    ENVC -->|"toQueryLambdaEnv<br/>writes env at synth"| QFN
```

#### The query Lambda reads the vector index, the embedding model, Rerank and the secret

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    subgraph ing["RagIngestionStack - owns the Corpus"]
        VB["S3 vector index - hybrid search"]
        EMB["Bedrock embedding model - the Knowledge Base's own, EMBEDDING_MODEL_ARN"]
    end

    subgraph ret["RagRetrievalStack - answers"]
        QFN["Lambda QueryFn - answer path, Node 24, reserved concurrency"]
        SEC["Secrets Manager ProxySecret - secret-header mode only"]
    end

    subgraph central["eu-central-1"]
        RRK["Bedrock Rerank - only with rerankerModelArn"]
    end

    QFN -->|"embed the<br/>question"| EMB
    QFN -->|"QueryVectors -<br/>hybrid"| VB
    QFN -.->|"Rerank,<br/>optional"| RRK
    QFN -.->|"read once per<br/>cold start"| SEC
```

### Sequence: question to answer

In order to answer a question, we send each request from API Gateway (the AWS service that receives the HTTP call) to the query Lambda. The picture of the answer generation on AWS shows the AWS services that a query Lambda run calls.

<div role="region" aria-label="Answer generation on AWS: API Gateway, the steps of 1 query Lambda run, S3 Vectors, Bedrock and the DynamoDB tables. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/diagrams/answer-generation.svg"><img src="../assets/diagrams/answer-generation.svg" alt="Answer generation on AWS: API Gateway, the steps of 1 query Lambda run, S3 Vectors, Bedrock and the DynamoDB tables" style="width: 1900px; max-width: none;"></a>
</div>

[![A single search and answer compared with an agent loop](../assets/slides/no-agent-loop.png)](../assets/slides/no-agent-loop.png)

[View the steps](../assets/slides/no-agent-loop.gif)

We answer each question with one search and one model call, not with an agent loop (the comparison above). The question path below highlights the query Lambda.

[![The question path, with the query Lambda and its index age read and check of the Spend stop and daily cap highlighted](../assets/slides/access-routes.png)](../assets/slides/access-routes.png)

Every question takes the same steps. Before any model call, the query Lambda reads how old the index is and checks the Spend stop and the daily question cap in `SystemStateTable`. It then opens the conversation, Bedrock generates an answer through the Converse API, the Answer policy checks it, and the Lambda records the question and its answer.

The result is one outcome, a `QueryOutcome`, which holds either the answer or a Refusal, with the index age and the retrieved sources. The query Lambda's serving code (the code in `src/modules/serving` that turns the outcome into an HTTP reply) uses that outcome twice.

First it writes the audit record, and if that write fails, the request is refused. Then it builds the response. To read each step in words, read [The question path end to end](#the-question-path-end-to-end) above.

<div role="region" aria-label="The runtime sequence of one question, from the API to the reply. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/question-path.png"><img src="../assets/slides/question-path.png" alt="The runtime sequence of one question, from the API to the reply" style="width: 1200px; max-width: none;"></a>
</div>

[View the steps](../assets/slides/question-path.gif)

<div role="region" aria-label="Each check can end the request with a refusal. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/refusal.png"><img src="../assets/slides/refusal.png" alt="Each check can end the request with a refusal" style="width: 1200px; max-width: none;"></a>
</div>

[View the steps](../assets/slides/refusal.gif)

#### The request is checked

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant U as Browser - Backstage chat widget
    participant BP as Backstage backend plugin - router.ts
    participant GW as API Gateway REST - public
    participant L as QueryFn - lambda-handler and handleQuery
    participant A as CloudWatch audit log

    U->>BP: POST /query with text and, for a follow-up, x-rag-session-id
    BP->>BP: check the Backstage sign-in, build new headers with the x-rag-user hash
    alt 1 question already in flight for this user, 18 in flight in total, or no question allowance left (burst 5, refills 10 a minute)
        BP-->>U: 429 with Retry-After
    else admitted
        BP->>GW: POST /query, plus x-rag-shared-secret in secret-header mode
    end
    GW->>L: proxy event
    L->>L: secret-header mode only - check x-rag-shared-secret
    L->>L: check the origin and the content type, decode the JSON body - handleQuery then checks the text
    alt missing or wrong shared secret
        L->>A: auditRejected - best effort
        L-->>U: 403 request/forbidden
    else browser origin not allowed
        L->>A: auditRejected - best effort
        L-->>U: 403 request/disallowed-origin
    else content type is not application/json
        L->>A: auditRejected - best effort
        L-->>U: 415 request/unsupported-media-type
    else body is not JSON, or text is missing, not a string or over the length limit
        L->>A: auditRejected - best effort
        L-->>U: 400 request/malformed
    else valid
        Note over L,A: the request goes to the answer path - next diagram
    end
```

#### The index age read and the check of the Spend stop and the daily cap

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant L as QueryFn - lambda-handler and handleQuery
    participant R as AnswerPath.run
    participant DF as DynamoDB SystemStateTable - source records
    participant DC as DynamoDB SystemStateTable - spend-stop and count

    opt secret-header mode and a session token sent -
        L->>L: openSession - a session id signed for another User starts a new Conversation
    end
    L->>R: run with the request deadline
    R->>DF: Index age - strongly consistent read of the last complete syncs
    alt status read fails or has unprocessed keys
        DF-->>R: unknown index age and readError
        Note over R: audit record carries indexReadError, answering continues
    else status read succeeds
        DF-->>R: index updatedAt, stale, partial
    end
    R->>DC: check of the Spend stop and the daily cap - strong read of the Spend stop, then one conditional counter update
    alt over cap or Spend stop
        DC-->>R: blocked
        Note over R: outcome is cost/over-cap or cost/spend-stop with index
    else allowed - one unit used
        Note over R,DC: generation follows in the next diagram
    end
```

#### The generation: Converse with hybrid search

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant R as AnswerPath.run - with Conversation and ConverseGeneration
    participant CT as DynamoDB ConversationTable
    participant B as Bedrock - models (embedding in eu-west-1, Converse through the eu. profile)
    participant SV as S3 Vectors index
    participant RR as Bedrock Rerank - eu-central-1

    opt a sessionId was sent
        R->>CT: GetItem - the last questions and answers, an expired ttl or a fault starts a new session
        R->>B: Converse - rewrite the follow-up into a standalone question, for retrieval only
    end
    R->>B: InvokeModel - embed the question with the Knowledge Base's embedding model
    R->>SV: QueryVectors - vector plus keyword on AMAZON_BEDROCK_TEXT, top k numberOfResults, or rerankCandidates when rerankerModelArn is set, deprecated filtered
    SV-->>R: passages fused with RRF - vector-only with hybridFallback while the text field builds
    opt rerankerModelArn set
        R->>RR: Rerank the passages - keeps passagesToModel
    end
    R->>B: Converse - Evidence numbered, input-output guardrail in-call, answer cites markers
    B-->>R: Draft - cited subset, or an empty Draft on an input block or unknown marker
```

#### The Answer policy, the audit record and the response

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 112, "actorMargin": 14, "messageMargin": 25}}}%%
sequenceDiagram
    participant U as Browser - Backstage chat widget
    participant L as QueryFn - lambda-handler and handleQuery
    participant R as AnswerPath.run - with AnswerPolicy and Conversation
    participant G as Bedrock grounding Guardrail
    participant B as Bedrock - model (eu. profile)
    participant CT as DynamoDB ConversationTable
    participant A as CloudWatch audit log

    R->>G: Answer policy - the guardrail grounding check, ApplyGuardrail with source, Question and answer
    G-->>R: grounded or intervened - an answer clamped at 5000 characters counts as not grounded -
    opt Non-answer check wired
        R->>B: does the answer answer the Question - on a fault the answer continues, with a step -
    end
    R->>CT: PutItem - record the question and answer after the Answer policy, a refused question with an empty answer, a fault sets sessionSaveFailed
    R-->>L: one QueryOutcome - result, index, retrievedSources
    L->>A: toAuditRecord - outcome, status, citedUris, retrievedSources, steps, latencyMs, sessionHash, hybridFallback, sessionSaveFailed
    alt audit write fails
        L->>L: log audit-delivery-failed - ObservabilityAuditDeliveryFailedAlarm -
        L-->>U: 502 - the request is refused
    else audit written
        L-->>U: toResponse - answer or Refusal, citations, index, traceId, sessionId
    end
```

## Where the exact names live

| Section | Exact names |
|---|---|
| Sequence: question to answer | The outcome of the answer path is `QueryOutcome` (`result`, `index`, `retrievedSources`). The guardrail grounding check runs in `AnswerPolicy` and calls `ApplyGuardrail`. Generation calls `Converse`, and the vector query is `QueryVectors`.  The `sessionId` travels in the header `x-rag-session-id`, the table is `ConversationTable`, the rewrite is in `ConverseGeneration`, and the expiry rule is D-268. `x-rag-user` carries a SHA-256 hash of the Backstage user, `signSession` signs the session token that travels in `x-rag-session-id`, and the audit field is `sessionHash`. |
| Cost control | The cap is context `dailyCap` (production value: [1. Prepare, "Fill the deployment file"](../deploy/prepare.md#fill-the-deployment-file)). The org-wide decision is ADR-0007. The Spend stop is the item `spend-stop` in SystemStateTable, read with `GetItem` ([D-138](../decision-log.md#d-138)). The profile tag is `project=rag-system` (ADR-0007). Alarms: `ObservabilityCapReachedAlarm`, `CostControlBudgetWatcherUnrecognisedAlarm`, `CostControlBudgetWatcherErrorsAlarm`, `CostControlSpendStopSetAlarm`. The notices are in `infra/constructs/cost-control-construct.ts`. |
| Mermaid check | `pnpm run lint:mermaid` (`scripts/lint-mermaid.mjs`) checks every diagram on this page. |
