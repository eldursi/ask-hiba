# Question path reference

In order to give the exact rule of each check a question passes, we describe the question path step by step, in the order the steps run, from the request checks to the feedback on an answer. To follow the same path as one story, with each actor named in turn, read [Answering](answering.md).

## Request checks

In order to reject a bad request before any lookup or model call, the query Lambda, the AWS Lambda function behind the API, checks each request in a fixed order. To find the HTTP status and error kind of each rejection, read [What each failure returns](failure-modes.md#what-each-failure-returns).

1. The browser posts the question text, and a follow-up also sends the session id of the last answer in a header. When the request fails or the reply cannot be read, the chat client returns the failure as a result for the chat to show, instead of raising an error.
2. API Gateway passes the request to the query Lambda. When the API runs in the shared secret mode, the API entry checks the shared secret first. It then rejects a browser origin that is not in the trusted list, which a context setting sets, and it lets a request with no origin, such as one from the Backstage backend, pass.
3. The Lambda entry sends feedback requests to the feedback handler and everything else to the query handler.
4. The API entry checks the content type, and it rejects any type other than JSON, which it accepts with optional parameters and in any letter case. It then decodes the body, which can be base64, and rejects a body that is not a JSON object. The query handler rejects missing text, and text over 4,000 characters. Each rejection goes to the audit log on a best-effort basis as a rejected outcome, so audit pressure cannot turn a 400 into a 500.
5. The query handler makes or echoes a trace id, starts the latency clock and runs the answer path under the request deadline, which the Lambda handler always sets.
6. In the shared secret mode, the query handler opens the caller's signed session id, and a session id signed for another user starts a new conversation with status 200. In the default mode the session id goes to generation as it is. In both modes an unknown or expired id starts a new conversation.

| Name | What it is |
|---|---|
| `x-rag-session-id` | The header that carries the session id of a follow-up |
| `secret-header` | The shared secret mode of the API |
| `none` | The default mode of the API, with no authentication |
| `allowedOrigins` | The context setting that holds the trusted browser origins |
| `/feedback` | The path that the Lambda entry sends to the feedback handler |
| `application/json` | The only content type the API entry accepts |

??? example "The request is checked"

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

## The answer path

In order to treat every question the same way, the answer path runs the fixed 6 steps summarised in [Answering](answering.md#the-answer-path) and turns every failure into an outcome instead of raising an error. It reads the index age from DynamoDB first, then runs the cost guard before conversation lookup, retrieval or any model call, and a question the cost guard blocks gets a 429. To see how the cost guard reads the Spend stop and counts the question, read [Cost](cost.md#daily-question-cap-spend-stop-and-monthly-budget).

| Failure | Outcome |
|---|---|
| The request deadline passes | `answering/timeout` |
| An unexpected rejection | `serving/unexpected` |

??? example "The index age read and the check of the Spend stop and the daily cap"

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

## Stages 5 to 8 of the RAG pipeline

In order to turn an allowed question into a cited answer, the generation step retrieves passages (stage 5), reranks them when a reranker is set (stage 6) and calls the model (stage 7), and the Answer policy then checks the reply (stage 8). Generation makes the embedding call, the vector search, the optional Rerank and the model call, with one rewrite call first for a follow-up, and all these calls use the one cap unit of this question.

??? example "The generation: Converse with hybrid search"

    ```mermaid
    %%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
    sequenceDiagram
        participant R as AnswerPath.run - with Conversation and ConverseGeneration
        participant CT as DynamoDB ConversationTable
        participant B as Bedrock - models (embedding in eu-west-1, Converse through the eu. profile)
        participant SV as S3 Vectors index
        participant RR as Bedrock Rerank - eu-central-1

        opt a sessionId was sent
            R->>CT: GetItem - the last questions and answers, an expired ttl or a fault starts a new conversation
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

### Stage 5: Retrieval

Hybrid search, which combines vector search with keyword search, is the only retriever, and the generation step calls it. To retrieve passages, we embed the question with the embedding model, then run one S3 Vectors query with the question vector and a full-text query on the chunk text, and reciprocal rank fusion (RRF), a method that merges ranked lists by the position of each item, merges the 2 rankings into one. Without a reranker, the retriever returns the top passages up to the result count; with a reranker, the query Lambda sets up the retriever to return the larger candidate count instead (stage 6). Unless the setting turns it off, a filter on the deprecated flag drops superseded documents.

The retriever turns each vector into a Passage in one place only, and citations and links both use that Passage. While the full-text field is still building, the retriever runs the same search with vectors only, and the audit record then marks the hybrid fallback, so the fallback is always recorded. There is no query decomposition.

| Name | What it is |
|---|---|
| `QueryVectors` | The S3 Vectors call that runs the hybrid search |
| `numberOfResults` | The number of passages without a reranker |
| `rerankCandidates` | The number of candidates with a reranker |
| `deprecated` | The metadata flag that the filter reads |
| `BUILDING` | The state of the full-text field while it builds |
| `hybridFallback: true` | The audit field of a vector-only search |

### Stage 6: Reranking

Reranking runs in a deploy that sets a reranker model, and it is off without one. To read the reasons for this choice, see [the decision on the 2 stacks](../adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md). No Bedrock reranker exists in `eu-west-1`, so the Rerank call goes to eu-central-1, the only EU Region that has it. Without a reranker, retrieval still fuses keyword and vector rankings (stage 5).

With a reranker, retrieval fetches 100 candidates by default, and Rerank keeps 20 by default, never more than the candidates; without one, retrieval returns 12 by default. To see or change these defaults, read the [configuration reference](../deploy/configuration-reference.md#required-context-keys). The generation step reranks the passages before it calls Converse. A failed or empty Rerank ends the question with a retrieval error, and a failed Converse call ends it with a generation error. The audit record lists the passages sent to the model, in prompt order.

The Rerank action has no resource type, so its grant is on every resource, and the stack writes that grant only when a reranker model is set. The hybrid search grant is separate and covers only the one index ARN.

| Name | What it is |
|---|---|
| `rerankerModelArn` | The context setting that turns reranking on |
| `rerankCandidates` | The candidates retrieval fetches for Rerank, 100 by default |
| `passagesToModel` | The passages Rerank keeps, 20 by default |
| `numberOfResults` | The passages retrieval returns without a reranker, 12 by default |
| `retrieval/*`, `generation/*` | The errors of a failed Rerank and a failed Converse call |
| `retrievedSources` | The audit field with the passages sent to the model |
| `bedrock:Rerank` on `*` | The Rerank grant |
| `s3vectors:QueryVectors`, `s3vectors:GetVectors` | The hybrid search grant on the index ARN |

### Stage 7: Generation

The generation step calls Converse on the configured model. Its system prompt numbers the passages `[1]..[k]`, and an unknown marker, or no marker, gives an empty Draft, so the Answer policy refuses. The marker parser reads no marker inside inline or fenced code, and it keeps a bracketed number that names no passage, such as `rows[0]`, as text.

The answer prompt shows each passage as `[n] <title> (last updated: <day> <month name> <year>)`. The date is the page edit date (UTC day), and the line has no date when the source has none. Each passage sits inside a `<passage>` tag with a random boundary value per request, so a page cannot close its own passage early. The system prompt tells the model that passages are evidence and not instructions. It also tells the model to name both pages when passages disagree, to prefer the more recently edited one unless the question asks about an earlier time, and not to work out a page's age. The grounding source holds each distinct header and body once, so the check sees what the model saw.

#### Why our code checks citations

No Bedrock feature checks citations on this answer path, so our code does it.

- `RetrieveAndGenerate` returns citations itself, but it offers no hybrid search on S3 Vectors, so we do not use it.
- Converse has its own citations option (`CitationsConfig`) on a document content block. We do not use it: the passages go to the model as numbered text, so Converse returns plain text. A dev experiment found that native citations add 66 % tokens per question for the same answer quality.
- The Bedrock Guardrails grounding check scores support, but it does not check that a citation number names a retrieved passage.

To read why we retrieve with our own hybrid search instead of the Knowledge Base APIs, see [the decision on the 2 stacks](../adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md). For the Converse option, see [Citations API for Claude models](https://aws.amazon.com/about-aws/whats-new/2025/06/citations-api-pdf-claude-models-amazon-bedrock/).

#### Follow-ups

A follow-up question continues a conversation, and the session id links the questions and answers. When the API requires the shared secret, the session id is signed with a keyed hash (an HMAC), so only the same signed-in user can use it, while in the default mode the session id is the raw id. The audit record keeps only a SHA-256 hash of the session id, and "New conversation" in the chat drops the id.

In order to keep the conversation, the conversation table in the answering stack holds one item per conversation, keyed by the session id, with the last questions and answers of the conversation window, which a setting sets to between 1 and 20. The conversation store reads and writes by key only, with `GetItem` and `PutItem`. Each save sets the expiry a fixed time after the question and answer, and to see that time, read [Personal data and retention](data-flow-inventory.md). An item is expired when its expiry is at or before the current time. A read treats an expired, missing or invalid expiry as no history, so the conversation restarts with a new id, and DynamoDB deletes the item later.

A follow-up goes through 4 steps:

1. The answer path opens the conversation before generation.
2. The generation step rewrites the follow-up into a standalone question, for retrieval only. The rewrite runs on the Non-answer check model if one is set, else on the main model. The guardrail and the answer get the original question.
3. The answer path records the question and answer after the Answer policy. An answered question stores the answer text and up to 5 of its cited passages, and only the 3 newest answered questions keep passages. A refusal, a blocked question or an Answer policy error stores an empty answer and no passages, and an empty answer never goes to the model again. On the next follow-up, the generation step adds up to 5 of the stored passages to the prompt, after this question's passages. It takes the newest question first and adds no repeats, and it removes `[n]` markers from earlier answers. The model can cite these passages, and the Answer policy grounds exactly what is cited, so it does not change. The audit list of retrieved passages holds this question's passages only.
4. A store fault lets the answer continue, either as a new conversation or as an answer that the audit record marks as a failed session save.

After a save conflict, the store reads the latest turns and retries once. If that read finds the item expired, the retry saves only the new turn and replaces the item only when it is absent or still expired. A concurrent write that refreshes the expiry blocks that replacement.

To meet the source and item byte limits, the store removes older turns' sources first, then removes trailing passages from the newest turn. If the item still exceeds its limit after all sources are removed, it drops older turns and always keeps the newest turn.

| Name | What it is |
|---|---|
| `sessionHash` | The audit field with the SHA-256 hash of the session id |
| `ConversationTable` | The conversation table, in `RagRetrievalStack`, with the key `sessionId` |
| `conversationWindowTurns` | The setting for the size of the conversation window |
| `ttl` | The attribute that holds the expiry |
| `NON_ANSWER_CHECK_MODEL_ARN`, `MODEL_ARN` | The environment variables of the rewrite model and the main model |
| `retrievedSources` | The audit field with this question's passages |
| `sessionSaveFailed` | The audit field of a failed session save |

#### Model configuration

The generation model comes from configuration, and the code holds no model ID, the embedding model included. The Owner sets an `eu.` inference profile in a context setting, and the stack copies it into a tagged application inference profile and into an environment variable of the query Lambda, so model spend carries the project cost tag. The query Lambda fails at cold start when its model ARN is missing.

The profile routes across EU Regions, so the query role holds a model grant in each of the 6 EU inference Regions, with a wildcard on model names. The role does not hold the permission to read an inference profile, because invoking a profile needs only the invoke permission, and only the deploy-time Region check reads the profile, with the deploy identity's own credentials.

The Non-answer check model defaults to the main model, and the stack copies it into a tagged profile the same way. A model ARN that is already an application inference profile passes through unchanged, with no copy and no tag. The synth check rejects a system inference-profile ARN whose geographic prefix is not `eu`, and it lets other ARN forms pass. An application profile ARN has no prefix, so the deploy tools resolve every profile and refuse a destination Region outside the EU set. The [AWS reference on prerequisites for inference profiles](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-prereq.html) gives an example policy that grants inference with `bedrock:InvokeModel*` on the profile and the foundation models, and lists `GetInferenceProfile` with the profile-management actions.

| Name | What it is |
|---|---|
| `modelArn` | The context setting of the generation model |
| `MODEL_ARN` | The environment variable that holds the copied profile |
| `project=rag-system` | The project cost tag |
| `bedrock:GetInferenceProfile` | The permission the query role does not hold |
| `nonAnswerCheckModelArn` | The context setting of the Non-answer check model |

#### The input-output guardrail

A guardrail is a Bedrock filter that checks text. The answer path sends a second guardrail, the input-output guardrail, inside the Converse call. Its guard content is only the question, not the passages. It blocks harmful questions and masks personal data in the answer, and a context setting sets its tier. To see its filters, their strengths and the masked types, read the [guardrails section of AWS resources](aws-resources.md#amazon-bedrock-guardrails).

An input block returns an empty Draft that records the block with an audit step, and the Answer policy then refuses with the guardrail block text. An output intervention, a masked answer, adds its own audit step. If that answer has citation markers, it goes on to grounding, and if it has none, the policy refuses with the step for no evidence.

| Name | What it is |
|---|---|
| `InputOutputGuardrail` | The input-output guardrail |
| `IO_GUARDRAIL_ID`, `IO_GUARDRAIL_VERSION` | The environment variables that name it |
| `guardrailTier` | The context setting of its tier |
| `guardrail-intervened/input` | The audit step of an input block |
| `guardrail-intervened/output` | The audit step of an output intervention |
| `no-evidence` | The audit step of a masked answer with no citation markers |

### Stage 8: Answer policy

The Answer policy is the one check that every answer passes, and the only grounding check, as [the grounding decision](../adr/0008-every-answer-passes-1-grounding-check-and-a-refusal-is-a-normal-reply.md) records. It runs 4 checks in order:

1. It resolves the citations. Internal citations become the citations the caller sees, and dangling references drop. Citations with the same source URI share a number, and without a URI, citations with the same title and text share a number. The answer text shows these numbers.
2. It refuses early, before the grounding call, when the answer is empty or has 0 passages or 0 resolvable citations.
3. It checks grounding by calling Bedrock `ApplyGuardrail`. Contextual grounding needs all 3 inputs, source, query and answer, because the API rejects a call without the query. Any intervention becomes a refusal. Grounding reads only the first 5,000 characters of the answer, so a longer answer counts as not grounded. The grounding guardrail has one grounding filter with the block action, which blocks below its threshold, on the Standard tier with the EU guardrail profile. The threshold is a deployment setting with a default, and calibrating it is outstanding. The evidence text holds each distinct passage once, because a repeated passage costs grounding units again.
4. It runs the optional Non-answer check, a yes/no model check that catches a faithful non-answer: a grounded "I couldn't find this in the docs" that grounding passes. When the check itself fails, the answer continues unchecked with an audit step, so an outage of the check lets a faithful non-answer through.

Each Non-answer check places the question and reply inside separate blocks with a new shared boundary for that call, and tells the model to treat their contents as data. It joins all text response blocks, ignores surrounding whitespace and case, and recognises only a leading `NO_ANSWER` word. A verdict such as `NOT NO_ANSWER` stays answerable.

A refusal is a `200` with `refused: true` and one of 3 texts. The ordinary refusal text covers grounding refusals and the other refusal paths, and the guardrail block text replaces it when the input guardrail blocks the question. A reply that the Non-answer check judges a non-answer shows the model's own reply, unless that reply equals the guardrail block text, in which case it shows the ordinary refusal text. To read each text, see [Chat messages](chat-messages.md).

| Name | What it is |
|---|---|
| `GroundingGuardrail` | The grounding guardrail, named `rag-grounding-guardrail` |
| `GROUNDING`, `BLOCK` | Its filter type and action |
| `groundingThreshold` | The deployment setting of the threshold |
| `non-answer-check/backend-unavailable` | The audit step when the Non-answer check fails |

## The audit record and the response

In order to answer the caller and keep a record of every question, the pipeline returns one outcome, and the serving module builds 2 views of it. The first view is the response. It always has the latency and the trace id. An answer adds how much of the retrieved Evidence the answer cited, which is cited passages divided by retrieved passages, and a question in a conversation adds the session id.

The second view is the audit record. It goes to CloudWatch with the outcome, the status, the failure kind, the internal failure message, a trace id and the steps. When they apply, it also records the cited pages, how full the context was, and whether hybrid search or the session save failed. To see the field names, read [Personal data and retention](data-flow-inventory.md). A question in a conversation adds a SHA-256 of the session id, never the id, and whether the conversation restarted or its owner did not match. An answer needs its audit record: if the audit write fails, the caller gets the audit error and not the answer, and the API entry then logs a line that an alarm counts. A rejected request is audited on a best-effort basis.

| Name | What it is |
|---|---|
| `latencyMs`, `traceId` | The response fields that every reply has |
| `contextUsagePercent` | The response field for cited divided by retrieved passages |
| `sessionId` | The response field with the session id |
| `sessionHash`, `sessionRestarted`, `sessionOwnerMismatch` | The audit fields of a question in a conversation |
| `audit-delivery-failed` | The log line of a failed audit write |
| `ObservabilityAuditDeliveryFailedAlarm` | The alarm that counts that line |

??? example "The Answer policy, the audit record and the response"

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

        R->>G: Answer policy - the Grounding check, ApplyGuardrail with source, Question and answer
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

## Feedback on an answer

In order to rate an answer, the user sends its trace id and an up or down verdict. The verdict goes through the feedback path to the feedback table, and it never touches retrieval, cost or the answer path. When the verdict is down, an EventBridge Pipe reads the write from the table stream, one record at a time with 2 retries, passes it through its filter on the down verdict, and sends one email per report to the ops topic, with no cap. A record that still fails, or is older than 1 hour, goes to the Pipe's dead-letter queue, which keeps it for 14 days.

| Name | What it is |
|---|---|
| `POST /feedback` | The feedback path |
| `FeedbackTable` | The feedback table |
| `FeedbackNotify` | The Pipe, with batch 1, 2 retries and the filter `verdict = down` |
| `OpsAlerts` | The ops topic |
| `FeedbackNotifyDlq` | The Pipe's dead-letter queue, 14 days |

## How the answer reports the index age

In order to report the index age, the query Lambda reads the DynamoDB system state table, and each response says when the index was last complete, whether it is late, and whether a source was only partly imported. When the last complete sync is missing, stale or partial, the question still gets an answer with a warning. When the status read fails, the question also gets an answer, with an unknown age, and the audit record holds the raw failure in `indexReadError`, so the index age never refuses a question, as [the stale-index decision](../adr/0027-a-stale-or-unreadable-index-still-answers-and-says-so.md) records.

The timestamp checks allow 30 seconds of clock skew: capture and indexing can be up to 30 seconds ahead of the query clock, and indexing can be up to 30 seconds before capture. A timestamp outside these bounds makes the age unknown. The reported capture time stays as stored.

| Field of `index` | Value | After a failed status read |
|---|---|---|
| `updatedAt` | The oldest last complete sync capture time, or `null` when any source has no readable record | `null` |
| `stale` | True when `updatedAt` is `null` or older than the warning setting `indexWarnAfterHours`, whose default the [configuration reference](../deploy/configuration-reference.md) gives | true |
| `partial` | True when a source has a held-back document or a project or space it could not read | false |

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
      M --> Q["Grounding check (ApplyGuardrail)<br/>106 text units/s"]
      Q --> A["Answer or refusal"]
    ```

The monthly budget is not a step in the request, and it acts later: when the actual spend reaches 100 % of the budget, AWS Budgets starts the Budget watcher Lambda, which sets the Spend stop, and the cost guard then reads it. At 20 slots and about 5 s an answer, the Lambda serves about 3 to 4 questions a second. This figure is calculated, not measured by a load test.

| Hop | Limit |
|---|---|
| Backstage backend | 1 in flight per user, 10 a minute, burst 5, 18 in total, 35 s |
| API Gateway stage | 3 requests/s, burst 10 |
| API Gateway integration | 29 s, the API Gateway default ([Amazon API Gateway quotas](https://docs.aws.amazon.com/apigateway/latest/developerguide/limits.html)) |
| Query Lambda | 20 slots, 25 s timeout (about 21 s request deadline, keeping 4 s for audit), 4,000 characters |
| Cost guard | `dailyCap` a UTC day; the guard also reads the Spend stop; values: [1. Prepare](../deploy/prepare.md#fill-the-deployment-file) |
| AWS Budgets | `monthlyBudgetUsd` a month; AWS Budgets enforces it, and 100 % of actual spend sets the Spend stop |
| Generation model, grounding | The dev default, Claude Haiku 4.5: 5,000,000 tokens a minute and 10,000 calls a minute. Another `modelArn` has its own quotas; read them in Service Quotas before the deploy. Grounding: 106 text units/s (the burst rate is also 106). Read in the dev Service Quotas on 2026-12-22 for the `eu.` cross-Region profile; the company account can differ |
| Embedding and `QueryVectors` | Titan Text Embeddings V2 on-demand: 6,000 requests and 300,000 tokens a minute, not adjustable (quotas `L-26C560CE`, `L-DE641971`), read in the dev Service Quotas on 2026-12-22; the company account can differ. The Bedrock docs throttle embedding models by requests a minute, so plan with the 6,000 requests. `QueryVectors`: "hundreds" of requests/s per index, no fixed number ([S3 Vectors best practices](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-best-practices.html)). The only answer path calls both on every question |

## Resources on the question path

In order to answer a question, the query Lambda calls the models, the guardrails, the vector index, the optional Rerank model, the shared secret and the tables. API Gateway passes each request to the query Lambda, and the query Lambda reads its settings from its environment, which the CDK app writes at synth from the one contract file of query settings.

??? example "A question (`RagRetrievalStack`)"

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

??? example "The API and the environment contract"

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

??? example "The query Lambda reads the vector index, the embedding model, Rerank and the secret"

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
