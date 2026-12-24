# Question path reference

Every question passes the same checks in the same order, and each check can end the question with an HTTP status. The audit record keeps the outcome, and the limits of each hop bound the cost and the load.

Stages 5 to 8 of the 8-stage RAG pipeline (retrieval to Answer policy) are below; the [Sync reference](sync-reference.md#stages-1-to-4-of-the-rag-pipeline) holds stages 1 to 4.

## How a question ends

Every question ends in 1 of the exits below, and each exit has an HTTP status. The [Ask a question view](repo-explorer.html#question) of the repo explorer shows 13 scenarios of how a question ends.

The border colour gives the outcome class: orange is a rejected request, blue is a pause or a limit, purple is a refusal, red is a fault, and green is an answer or a feedback reply.

### Before the Lambda

The Backstage backend, API Gateway and the API entry of the Lambda can end a question before the answer path starts.

??? example "Every way a question ends: before the answer path"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 130, "nodeSpacing": 14, "rankSpacing": 26}}}%%
    flowchart TD
      Q(["The chat widget sends a question"]) --> S["Backstage backend: signed in?"]
      S -- no --> X401["401 or 403 sign-in refused"]
      S -- yes --> LIM["18 questions in flight in this backend process?"]
      LIM -- yes --> X429A["429 request/rate-limited"]
      LIM -- no --> THR["API Gateway stage throttle hit?"]
      THR -- yes --> X429B["429 request/rate-limited"]
      THR -- no --> SLOT["Query Lambda has a free reserved slot?"]
      SLOT -- no --> RETRY["API Gateway answers 500. Backstage retries once after 1 to 2 s"]
      RETRY -- second 500 --> X503["503 request/rate-limited"]
      RETRY -- slot free --> RT["Route"]
      SLOT -- yes --> RT
      SLOT -. API unreachable .-> X502A["502 serving/unexpected"]
      SLOT -. plugin deadline passes .-> X504A["504 answering/timeout"]
      RT -- /feedback --> FB["Feedback handler: 200, 400 or 502. Never audited"]
      RT -- /query --> EDGE["Origin, content type and body valid?"]
      EDGE -- no --> XREJ["403, 415 or 400 request/*. Audited best effort"]
      EDGE -- yes --> TXT["Text present and at most 4,000 characters?"]
      TXT -- no --> XREJ
      TXT -- yes --> NEXT(["The answer path starts: next diagram"])
      classDef rejected stroke:#dd6b20,stroke-width:3px
      classDef paused stroke:#2b6cb0,stroke-width:3px
      classDef refused stroke:#6b46c1,stroke-width:3px
      classDef broken stroke:#c53030,stroke-width:3px
      classDef ok stroke:#2f855a,stroke-width:3px
      class X401,XREJ rejected
      class X429A,X429B,X503 paused
      class X502A,X504A broken
      class FB,NEXT ok
    ```

### Before generation

The answer path reads the index age, runs the Cost guard and retrieves passages. The request deadline of about 21 s covers every step from the index read to the conversation save, and it also covers the steps of the next diagram.

??? example "Every way a question ends: up to retrieval"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 130, "nodeSpacing": 14, "rankSpacing": 26}}}%%
    flowchart TD
      IN(["A valid /query request"]) --> IDX
      subgraph DL["Request deadline: about 21 s"]
        DLN["Any step: the deadline passes"] -.-> X504B["504 answering/timeout"]
        IDX["Read index age. A failed read gives an unknown age and answering continues"]
        IDX --> CG["Cost guard: Spend stop set?"]
        CG -- yes --> X429C["429 cost/spend-stop"]
        CG -- no --> CG2["Daily cap reached?"]
        CG2 -- yes --> X429D["429 cost/over-cap"]
        CG2 -- no --> CG3["FreshnessTable call fails?"]
        CG3 -- yes --> X502B["502 cost/backend-unavailable"]
        CG3 -- no --> CONV["Open the conversation. A fault starts a new one"]
        CONV --> RW["Follow-up: rewrite the question. A failed rewrite searches with the original"]
        RW --> RET["Search and optional Rerank succeed?"]
        RET -- no --> X502C["502 retrieval/*"]
        RET -- yes --> ANY["Passages from this turn or earlier turns?"]
        ANY -- none --> EMPTY(["Empty Draft: Rerank and the model are skipped. Answer policy, next diagram"])
        ANY -- some --> MODEL(["Converse call: next diagram"])
      end
      classDef rejected stroke:#dd6b20,stroke-width:3px
      classDef paused stroke:#2b6cb0,stroke-width:3px
      classDef refused stroke:#6b46c1,stroke-width:3px
      classDef broken stroke:#c53030,stroke-width:3px
      classDef ok stroke:#2f855a,stroke-width:3px
      class X429C,X429D paused
      class X502B,X502C,X504B broken
      class EMPTY,MODEL ok
    ```

### Generation to response

The model call, the Answer policy, the conversation save and the audit write decide the last outcomes. The audit write covers every outcome in its box and replaces it with 502 `audit/backend-unavailable` when it fails.

??? example "Every way a question ends: from the model call to the response"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 90, "nodeSpacing": 14, "rankSpacing": 26}}}%%
    flowchart TD
      subgraph AU["Audit write: a failed write gives 502 audit/backend-unavailable"]
        subgraph DL["Request deadline: about 21 s"]
          MODEL["Converse call"]
          EMPTY["Empty Draft from the no-passages shortcut"]
          DLN["Any step: the deadline passes"] -.-> X504C["504 answering/timeout"]
          MODEL -- fault or empty text --> X502D["502 generation/*"]
          MODEL -- "a Draft: cited, or empty after an input block, no marker or unknown marker" --> POL
          EMPTY --> POL
          POL["Answer policy: text, passages and a resolvable citation?"]
          POL -- no --> X200A["200 refused, with the block text after a guardrail block"]
          POL -- yes --> GR["Grounding call fails?"]
          GR -- yes --> X502E["502 grounding/backend-unavailable"]
          GR -- no --> GR2["Grounded?"]
          GR2 -- no --> X200B["200 refused"]
          GR2 -- yes --> NA["Non-answer check judges a non-answer?"]
          NA -- yes --> X200C["200 refused, shows the model reply"]
          NA -- no or check unavailable --> X200D["200 answer with citations"]
          X200A --> SAVE
          X200B --> SAVE
          X200C --> SAVE
          X200D --> SAVE
          X502E --> SAVE
          SAVE["Conversation save. Skipped once the deadline has passed. A failed grounding call is stored as a turn with an empty answer"]
        end
      end
      AU --> OUT(["The response carries the status of its outcome"])
      classDef rejected stroke:#dd6b20,stroke-width:3px
      classDef paused stroke:#2b6cb0,stroke-width:3px
      classDef refused stroke:#6b46c1,stroke-width:3px
      classDef broken stroke:#c53030,stroke-width:3px
      classDef ok stroke:#2f855a,stroke-width:3px
      class X200A,X200B,X200C refused
      class X502D,X502E,X504C broken
      class X200D,OUT ok
    ```

A rejected request has no audit gate: its audit write is best effort.

## Request checks

The query Lambda, the AWS Lambda function behind the API, checks each request in a fixed order, so that a bad request is rejected before any lookup or model call. The status and error kind of each rejection are in [What each failure returns](failure-modes.md#what-each-failure-returns).

1. The browser posts the question text, and a follow-up also sends the session id of the last answer in a header.
2. API Gateway passes the request to the query Lambda. The API entry rejects a browser origin that is not in the trusted list, which a context setting defines, and it lets a request with no origin, such as one from the Backstage backend, pass.
3. The Lambda entry sends feedback requests to the feedback handler and the rest to the query handler.
4. The API entry checks the content type, and it rejects any type other than JSON, which it accepts with optional parameters and in any letter case. It then decodes the body, which can be base64, and rejects a non-object body. The query handler rejects missing text, and text over 4,000 characters. Each rejection goes to the audit log on a best-effort basis as a rejected outcome, so audit pressure cannot turn a 400 into a 500.
5. The query handler makes or echoes a trace id, starts the latency clock and runs the answer path under the request deadline.
6. The conversation store reads the session id when present. An unknown, malformed or expired id starts a new conversation.

??? example "The request is checked"

    ```mermaid
    %%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
    sequenceDiagram
        participant U as Browser - Backstage chat widget
        participant BP as Backstage backend plugin - router.ts
        participant GW as API Gateway REST - public
        participant L as QueryFn - lambda-handler and handleQuery
        participant A as CloudWatch audit log

        U->>BP: POST /query with text and, for a follow-up, x-ask-hiba-session-id
        BP->>BP: check the Backstage sign-in and build new headers
        alt not signed in
            BP-->>U: 401 from the Backstage sign-in check
        else 18 questions in flight in this backend process
            BP-->>U: 429 with Retry-After
        else admitted
            BP->>GW: POST /query
        end
        alt stage throttle hit
            GW-->>BP: 429 request/rate-limited
        else all reserved Lambda slots busy
            GW-->>BP: 500 with the body Internal server error
            BP->>GW: the same POST once more after 1 to 2 s
            Note over BP,GW: a second 500 gives 503 request/rate-limited. An unreachable API gives 502 serving/unexpected, and the plugin deadline gives 504 answering/timeout
        else slot free
            GW->>L: proxy event
        end
        L->>L: check the content type, decode the JSON body - handleQuery then checks the text
        alt content type is not application/json
            L->>A: auditRejected - best effort
            L-->>GW: 415 request/unsupported-media-type
            GW-->>BP: the same response
            BP-->>U: the same response
        else body is not JSON, or text is missing, not a string or over the length limit
            L->>A: auditRejected - best effort
            L-->>GW: 400 request/malformed
            GW-->>BP: the same response
            BP-->>U: the same response
        else valid
            Note over L,A: the request goes to the answer path - next diagram
        end
        Note over L: a feedback request runs the same 3 entry checks and is never audited, not even when rejected
        Note over L: a browser origin that is not trusted gets 403 request/disallowed-origin. Only a browser that calls the API directly sends an Origin header, because the Backstage backend does not
    ```

## The answer path

The answer path runs the fixed 6 steps in [Answering](answering.md#the-answer-path). It reads the index age first, then runs the Cost guard before conversation lookup, retrieval or any model call. [Cost](cost.md#daily-question-cap-spend-stop-and-monthly-budget) describes how the guard reads the Spend stop and counts the question, and [What each failure returns](failure-modes.md#what-each-failure-returns) gives the status of a blocked question and of a failed guard.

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
        participant DF as DynamoDB FreshnessTable

        L->>R: run with the request deadline
        R->>DF: Index age, source records - strongly consistent read of the last complete syncs
        alt status read fails or has unprocessed keys
            DF-->>R: unknown index age and readError
            Note over R: audit record carries indexReadError, answering continues
        else status read succeeds
            DF-->>R: index updatedAt, stale, partial
        end
        R->>DF: check of the Spend stop and the daily cap - strong read of the Spend stop, then one conditional counter update
        alt over cap or Spend stop
            DF-->>R: blocked
            Note over R: outcome is cost/over-cap or cost/spend-stop with index, both 429
        else the FreshnessTable call fails after its retries
            DF-->>R: error
            Note over R: outcome is cost/backend-unavailable with index, 502. The guard fails closed
        else allowed - one unit used
            Note over R,DF: generation follows in the next diagram
        end
        Note over R: the request deadline is checked between steps, and a passed deadline, also during the cost guard's retry wait, gives answering/timeout, 504, with no index
    ```

## Stages 5 to 8 of the RAG pipeline

To turn an allowed question into a cited answer, the generation step retrieves passages (stage 5), reranks them when a reranker is set (stage 6) and calls the model (stage 7), and the Answer policy then checks the reply (stage 8). All these calls, including the rewrite call for a follow-up, use the one cap unit of this question.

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
        end
        opt the conversation has earlier questions and answers
            R->>B: Converse - rewrite the follow-up into a standalone question, for retrieval only
            Note over R,B: a failed, empty or token-capped rewrite searches with the original question and adds a rewrite-failed step
        end
        R->>B: InvokeModel - embed the search text (the rewrite when history exists) with the Knowledge Base's embedding model
        R->>SV: QueryVectors - vector plus keyword on AMAZON_BEDROCK_TEXT, top k numberOfResults, or rerankCandidates when rerankerModelArn is set, deprecated filtered
        SV-->>R: passages fused with RRF - vector-only with hybridFallback while the text field builds
        opt rerankerModelArn set and passages found
            R->>RR: Rerank the passages - keeps passagesToModel
            Note over R,RR: a failed or empty Rerank ends the question with 502 retrieval/*
        end
        alt nothing retrieved and no cited passages from earlier turns
            Note over R,B: no model call - an empty Draft with the step no-evidence
        else passages found
            R->>B: Converse - Evidence numbered, up to 5 cited passages of earlier turns after this turn's, input-output guardrail in-call, answer cites markers
            B-->>R: Draft - cited subset, or an empty Draft on an input block, no marker or unknown marker. A fault or empty text is 502 generation/*
        end
    ```

### Stage 5: Retrieval

Hybrid search, which combines vector search with keyword search, is the only retriever, and the generation step calls it. We embed the search text with the embedding model, then run one S3 Vectors query with that vector and a full-text query on the chunk text. The keyword query uses the first 1,024 characters of the search text (`QUERY_TEXT_LIMIT` in `src/implementations/s3vectors/hybrid-retrieval.ts`); embedding uses the full search text. Reciprocal rank fusion (RRF), a method that merges ranked lists by the position of each item, merges the 2 rankings into one. Without a reranker, the retriever returns the top passages up to the result count; with a reranker, the query Lambda sets up the retriever to return the larger candidate count instead (stage 6). Unless the setting turns it off, a filter on the deprecated flag drops superseded documents.

While the full-text field is still building, the retriever runs the same search with vectors only, and the audit record marks the hybrid fallback. There is no query decomposition. With answered conversation history, generation attempts a [follow-up rewrite](#follow-ups) to produce the search text. With no answered history, a failed or empty rewrite, or a rewrite that reaches the output token cap, it uses the original question.

### Stage 6: Reranking

Reranking runs in a deploy that sets a reranker model, and the code leaves it off without one. The deploys set one, so every question there is reranked; the [configuration reference](../deploy/configuration-reference.md) names the model. No Bedrock reranker exists in `eu-west-1`, so the Rerank call goes to eu-central-1, the only EU Region that has it.

With a reranker, retrieval fetches 100 candidates by default (`rerankCandidates`), and Rerank keeps 20 by default (`passagesToModel`), never more than the candidates; without one, retrieval returns 12 by default (`numberOfResults`). The [configuration reference](../deploy/configuration-reference.md#required-context-keys) holds these defaults. A failed or empty Rerank ends the question with a retrieval error, and a failed Converse call ends it with a generation error. The audit record lists the passages sent to the model, in prompt order.

The Rerank action has no resource type, so its grant is on every resource, and the stack writes it only when a reranker model is set. The hybrid search grant covers only the one index ARN.

### Stage 7: Generation

The generation step calls Converse on the configured model. Its system prompt numbers the passages `[1]..[k]`, and an unknown marker, or no marker, gives an empty draft, so the Answer policy refuses. The marker parser ignores inline and fenced code and keeps a bracketed number that names no passage as text only when it follows a word character, `)` or a backtick, such as `rows[0]`. A standalone `[0]` or `[9]` that names no passage is an unknown marker.

The answer prompt shows each passage as `[n] <title> (last updated: <day> <month name> <year>)`. The date is the page edit date (UTC day), and the line has no date when the source has none. Each passage sits inside a `<passage>` tag with a random boundary value per request, so a page cannot close its own passage early. The system prompt tells the model that passages are evidence and not instructions. It also tells the model to name both pages when passages disagree, to prefer the more recently edited one unless the question asks about an earlier time, and not to work out a page's age.

#### Follow-ups

A follow-up question continues a conversation using the session ID returned with the last answer, and anyone holding that ID can continue it. The audit record keeps only a SHA-256 hash of the session ID, and "New conversation" in the chat drops the ID.

The conversation table in the answering stack keeps the conversation. It holds one item per conversation, keyed by the session id, with the last questions and answers of the conversation window, which a setting (`conversationWindowTurns`) sets to between 1 and 20. The conversation store reads and writes by key only, with `GetItem` and `PutItem`. Each save sets the expiry a fixed time after the question and answer ([Personal data and retention](data-flow-inventory.md) gives the time). A read treats an expired, missing or invalid expiry as no history, so the conversation restarts with a new id, and DynamoDB deletes the item later.

After the answer path opens the conversation, generation handles the search and the answer separately:

1. With earlier answered questions in the conversation window, generation calls the rewrite model to produce standalone search text. The prompt asks it to return a self-contained message unchanged, to resolve references and short follow-ups only when the conversation supplies clear context, to leave ambiguous messages unchanged and to exclude unrelated context after a topic change. With no answered history, generation searches with the original question and makes no rewrite call.
2. The search text feeds the embedding, the keyword search and Rerank. The rewrite model receives the earlier questions and answers inside `<conversation>` tags and the current message inside `<latest_question>` tags. It runs on the Non-answer check model if one is set, else on the main model. Its prompt asks it to preserve the message's language, form, every part of a multi-part request, identifiers and constraints, and includes 4 examples. The tags are fixed delimiters and do not escape matching tags in user content; the system prompt treats input content, including imitated tags, as data.
3. The answer model receives the original question, the earlier answered turns and the retrieved passages. The input-output Guardrail assesses the original question. The rewritten question supplies the search text; it does not replace the question in the answer prompt.
4. If the rewrite call fails, returns empty text or reports `stopReason: max_tokens`, generation searches with the full original question and records a `rewrite-failed` step. The answer continues with the conversation history. A non-empty rewrite that does not reach the token cap is accepted without a separate check that it preserved the question's meaning or identifiers.

After the Answer policy, the answer path records the question and answer. An answered question stores the answer text and up to 5 of its cited passages, and only the 3 newest answered questions keep passages. A refusal, a blocked question or an Answer policy error stores an empty answer and no passages, and an empty answer never goes to the model again. On the next follow-up, generation adds up to 5 stored passages to the prompt, after this question's passages. It takes the newest question first, skips duplicates, and removes `[n]` markers from earlier answers. The model can cite these passages, and the Answer policy grounds exactly what is cited. The audit list of retrieved passages holds this question's passages only.

A store fault lets the answer continue, as a new conversation or with a failed session save marked in the audit record.

#### Why we rewrite before search

A follow-up such as "How do I roll it back?" lacks the subject of the earlier question, so generation rewrites it into a standalone question for search only. The rewrite can drop an identifier or carry an old topic into a new question, and the fallback does not detect a plausible but wrong rewrite. [Status and risks](status-and-risks.md#conversation-retrieval) records the unmeasured retrieval quality.

#### Model configuration

The code holds no model ID. The model ARNs are context settings, as the [required](../deploy/configuration-reference.md#required-context-keys) and [optional](../deploy/configuration-reference.md#optional-context-keys) context keys list, and the stack copies the generation model and the Non-answer check model into tagged application inference profiles so model spend carries the project cost tag. The query Lambda fails at cold start when its model ARN is missing, and the synth check rejects a system inference-profile ARN whose geographic prefix is not `eu`.

#### The input-output Guardrail

The input-output Guardrail runs inside the Converse call, and its guard content is only the question, not the passages. Its filters, strengths and masked types are in the [Guardrails section of AWS resources](aws-resources.md#amazon-bedrock-guardrails).

An input block returns an empty draft that records the block with an audit step, and the Answer policy then refuses with the Guardrail block text. An output intervention, a masked answer, adds its own audit step. If that answer has citation markers, it goes on to grounding, and if it has none, the policy refuses with the step for no evidence.

### Stage 8: Answer policy

Every answer passes the Answer policy, the only Grounding check, as [the grounding decision](../adr/0008-every-answer-passes-1-grounding-check-and-a-refusal-is-a-normal-reply.md) records. It runs 4 checks in order:

1. It resolves the citations. Internal citations become the citations the caller sees, and dangling references drop. Citations with the same source URI share a number, and without a URI, citations with the same title and text share a number. The answer text shows these numbers.
2. It refuses early, before the grounding call, when the answer is empty or has 0 passages or 0 resolvable citations.
3. It checks grounding by calling Bedrock `ApplyGuardrail`. Contextual grounding needs all 3 inputs, source, query and answer, because the API rejects a call without the query. Any intervention becomes a refusal. Grounding reads only the first 5,000 characters of the answer, so a longer answer counts as not grounded. It also cuts the evidence at 50,000 characters and the question at 1,000, and records the step `grounding:input-truncated` for each cut ([Q8.7](failure-modes-question-path.md#q87-the-evidence-is-over-50000-characters), [Q8.4](failure-modes-question-path.md#q84-a-question-over-1000-characters)). The threshold is a deployment setting with a default; the [Guardrails section of AWS resources](aws-resources.md#amazon-bedrock-guardrails) holds the settings. The evidence text holds each distinct passage once, because a repeated passage costs grounding units again.
4. It runs the optional Non-answer check, a yes/no model check that catches a faithful non-answer: a grounded "I couldn't find this in the docs" that grounding passes. When the check itself fails, the answer continues unchecked with an audit step, so an outage of the check lets a faithful non-answer through.

A refusal is a `200` with `refused: true` and one of 3 texts. The ordinary refusal text covers grounding refusals and the other refusal paths, and the Guardrail block text replaces it when the input Guardrail blocks the question. A reply that the Non-answer check judges a non-answer shows the model's reply, unless that reply equals the Guardrail block text, in which case it shows the ordinary refusal text. [Chat messages](chat-messages.md) holds each text.

## The audit record and the response

The serving module builds 2 views of the 1 outcome of the pipeline, the response for the caller and the audit record. The first view is the response. It always has the latency and the trace id. An answer adds how much of the retrieved evidence the answer cited, which is cited passages divided by retrieved passages, and a question in a conversation adds the session id.

The second view is the audit record. It goes to CloudWatch with the outcome, the status, the failure kind, the internal failure message, a trace id and the steps. When they apply, it also records the cited pages, how full the context was, and whether hybrid search or the session save failed. [Personal data and retention](data-flow-inventory.md) lists the field names. A question in a conversation adds a SHA-256 of the session id, never the id, and whether the conversation restarted or its owner did not match. Every outcome of the answer path needs its audit record: if the audit write fails, the caller gets a 502 `audit/backend-unavailable` and not the answer, the refusal or the error, and the API entry then logs a line that an alarm counts. A rejected request is audited on a best-effort basis.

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

        alt the answer is empty, or there are 0 passages or 0 resolvable citations
            Note over R: early refusal before the grounding call - 200 refused, with the guardrail block text after an input block
        else evidence to check
            R->>G: Answer policy - the Grounding check, ApplyGuardrail with source, Question and answer
            G-->>R: grounded or intervened - an answer clamped at 5000 characters counts as not grounded -
            Note over R,G: a failed call is 502 grounding/backend-unavailable, and an intervention is a 200 refusal
            opt Non-answer check wired
                R->>B: does the answer answer the Question - on a fault the answer continues, with a step -
                Note over R,B: a non-answer is a 200 refusal that shows the model reply
            end
        end
        opt the deadline has not passed
            R->>CT: PutItem - record the question and answer after the Answer policy, a refused question with an empty answer, a fault sets sessionSaveFailed
        end
        R-->>L: one QueryOutcome - result, index, retrievedSources
        L->>A: toAuditRecord - outcome, status, citedUris, retrievedSources, steps, latencyMs, sessionHash, hybridFallback, sessionSaveFailed
        alt audit write fails
            L->>L: log audit-delivery-failed - ObservabilityAuditDeliveryFailedAlarm -
            L-->>U: 502 audit/backend-unavailable - through API Gateway and the Backstage backend
        else audit written
            L-->>U: toResponse - answer or refusal, citations, index, traceId, sessionId - through API Gateway and the Backstage backend
        end
    ```

## Feedback on an answer

To rate an answer, the user sends its trace id and an up or down verdict. The verdict goes to the feedback table and does not affect retrieval, cost or the answer path. A down verdict sends one email to the ops topic through an EventBridge Pipe; [Feedback emails](../RUNBOOK.md#feedback-emails) describes the email and the dead-letter queue.

## How the answer reports the index age

The query Lambda reads the `FreshnessTable` DynamoDB table, and each response says when the index was last complete, whether it is late, and whether a source was only partly imported. A missing, stale or partial last complete sync still gets an answer with a warning. A failed status read also gets an answer, with an unknown age, and the audit record holds the raw failure in `indexReadError`, so the index age never refuses a question, as [the stale-index decision](../adr/0027-a-stale-or-unreadable-index-still-answers-and-says-so.md) records.

| Field of `index` | Value | After a failed status read |
|---|---|---|
| `updatedAt` | The oldest last complete sync capture time, or `null` when any source has no readable record | `null` |
| `stale` | True when `updatedAt` is `null` or older than the warning setting `indexWarnAfterHours`, whose default the [configuration reference](../deploy/configuration-reference.md) gives | true |
| `partial` | True when a source has a held-back document or a project or space it could not read | false |

## Limits on the question path

The query Lambda has a 25 s timeout, a request deadline of about 21 s that keeps 4 s for the audit, and the other limits below. The diagram lists hops with their limits and leaves out the conversation, Rerank and Non-answer check calls and the audit write.

??? example "Limits at each hop of a question"

    ```mermaid
    flowchart TD
      U["Employee in Backstage"] --> B["Backstage backend<br/>18 in flight per backend process<br/>35 s deadline"]
      B --> G["API Gateway stage<br/>3 requests/s, burst 10<br/>29 s integration timeout"]
      G --> L["Query Lambda<br/>20 reserved slots<br/>25 s timeout<br/>text up to 4,000 characters"]
      L --> F["Index age read (DynamoDB)"]
      F --> C["Cost guard (DynamoDB)<br/>daily question cap<br/>Spend stop"]
      C --> R["Embedding, S3 Vectors QueryVectors, Converse"]
      R --> M["Generation model (context modelArn)<br/>dev default Claude Haiku 4.5:<br/>5,000,000 tokens/min<br/>10,000 calls/min"]
      M --> Q["Grounding check (ApplyGuardrail)<br/>106 text units/s"]
      Q --> A["Answer or refusal"]
    ```

The monthly budget is not a step in the request: AWS Budgets notifies the Budget watcher at 100 % of actual spend, the Budget watcher sets the Spend stop, and the Cost guard reads it later ([Cost](cost.md#daily-question-cap-spend-stop-and-monthly-budget) gives the chain).

| Hop | Limit |
|---|---|
| Cost guard | `dailyCap` per UTC day; the guard also reads the Spend stop; values: [Prepare the deploy](../deploy/prepare.md#fill-the-deployment-file) |
| AWS Budgets | `monthlyBudgetUsd` per month; AWS Budgets enforces it, and 100 % of actual spend sets the Spend stop |
| Generation model, grounding | These are AWS account quotas that no file in the repo sets, and the account can differ, so read them in Service Quotas before the deploy. The diagram gives the dev default model's quotas and the grounding rate (the grounding burst rate is also 106); another `modelArn` has its own quotas |
| Embedding and `QueryVectors` | Titan Text Embeddings V2 on-demand: 6,000 requests and 300,000 tokens a minute, not adjustable (an AWS quota that no file in the repo sets; the account can differ). The Bedrock docs throttle embedding models by requests a minute, so plan with the 6,000 requests. `QueryVectors`: "hundreds" of requests/s per index, no fixed number ([S3 Vectors best practices](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-best-practices.html)). The answer path calls both on every question |

## Resources on the question path

To answer a question, the query Lambda calls the models, the Guardrails, the vector index, the Rerank model and the tables, and reads its settings from its environment, which the CDK app writes at synth from the one contract file of query settings.

??? example "A question (`AskHibaRetrievalStack`)"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 40, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
    flowchart TD
        BS["Backstage - frontend plugin and backend plugin<br/>outside AWS"]
        subgraph ret["AskHibaRetrievalStack"]
            APIGW["API Gateway REST, REGIONAL<br/>POST /query, POST /feedback<br/>no authorizer"]
            QFN["Lambda QueryFn<br/>Node 24, reserved concurrency"]
            BR["Bedrock - Converse with the application inference profile,<br/>a CDK copy of modelArn tagged project,<br/>Non-answer check"]
            GRIO["Bedrock InputOutputGuardrail, in the Converse call -<br/>prompt attack and content filters on the question,<br/>PII mask on the answer: 6 types,<br/>not names, emails, phones or usernames"]
            GR["Bedrock grounding Guardrail -<br/>contextual grounding only, ApplyGuardrail"]
            CONV[("DynamoDB ConversationTable<br/>last questions and answers, logical expiry")]
            FB[("DynamoDB FeedbackTable")]
            AUD["CloudWatch Logs<br/>/ask-hiba/audit-retrieval"]
        end
        subgraph ing["AskHibaIngestionStack"]
            VI["S3 Vectors index<br/>vector plus full-text search"]
            EMB["Bedrock embedding model<br/>the Knowledge Base's own, EMBEDDING_MODEL_ARN"]
            STATE[("DynamoDB FreshnessTable<br/>source records,<br/>Spend stop, question counters")]
        end
        RRK["Bedrock Rerank, eu-central-1<br/>rerankerModelArn"]

        BS -->|"POST /query, POST /feedback"| APIGW --> QFN
        QFN -->|"QueryVectors, hybrid"| VI
        QFN -->|"embed the question"| EMB
        QFN -->|"Converse"| BR
        QFN -->|"in the Converse call"| GRIO
        QFN -->|"ApplyGuardrail"| GR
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
        subgraph ret["AskHibaRetrievalStack - answers"]
            APIGW["API Gateway REST, REGIONAL - public, stage throttle best effort, X-Ray"]
            ENVC["contracts/query-settings.ts - the only source of QueryFn env vars"]
            QFN["Lambda QueryFn - answer path, Node 24, reserved concurrency"]
        end

        APIGW --> QFN
        ENVC -->|"toQueryLambdaEnv<br/>writes env at synth"| QFN
    ```

??? example "The query Lambda reads the vector index, the embedding model, and Rerank"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
    graph LR
        subgraph ing["AskHibaIngestionStack - owns the Corpus"]
            VB["S3 vector index - hybrid search"]
            EMB["Bedrock embedding model - the Knowledge Base's own, EMBEDDING_MODEL_ARN"]
        end

        subgraph ret["AskHibaRetrievalStack - answers"]
            QFN["Lambda QueryFn - answer path, Node 24, reserved concurrency"]
        end

        subgraph central["eu-central-1"]
            RRK["Bedrock Rerank - rerankerModelArn"]
        end

        QFN -->|"embed the<br/>question"| EMB
        QFN -->|"QueryVectors -<br/>hybrid"| VB
        QFN -.->|"Rerank"| RRK
    ```
