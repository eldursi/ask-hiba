# Answering

In order to answer an employee's question, the query Lambda runs 1 fixed path for every question. Before any model call, it reads the index age and checks the [Spend stop](../glossary.md#spend-stop) and [Daily question cap](../glossary.md#daily-question-cap). It then searches the vector index, calls Bedrock `Converse`, runs the [Answer policy](../glossary.md#answer-policy), and records the conversation turn. Each reply is an answer with cited sources or a Refusal. For exact settings, follow-up rules, model grants and per-hop limits, read the [Question path reference](question-path-reference.md).

??? example "Step through a question"

    <div class="hiba-player" data-player="question"></div>

## The question path, end to end

### The request reaches the query Lambda

In order to ask a question, the employee types it in the chat inside Backstage, and the browser posts the question text to the Backstage backend plugin, which passes it on to API Gateway, the AWS service that receives the HTTP call. A follow-up question also sends the session id of the last answer. API Gateway passes the request to the query Lambda, whose entry sends feedback to the feedback handler and every question to the query handler.

??? example "The question path through Backstage, API Gateway and the query Lambda"

    [![The question path, with the query Lambda and its index age read and check of the Spend stop and daily cap highlighted](../assets/slides/access-routes.png)](../assets/slides/access-routes.png)

In order to reject a bad request before it costs anything, the API entry and the query handler check the shared secret (when required), browser origin, content type, JSON body and question length, logging rejections best effort. The query handler then assigns a trace id (the id the chat sends back with Feedback), starts the latency clock and runs the answer path under the request deadline. To see each check rule and HTTP status, read [Request checks](question-path-reference.md#request-checks), [What each failure returns](failure-modes.md#what-each-failure-returns) and the [Code tour](code-tour.md).

### The answer path

In order to treat every question the same way, the answer path runs 6 fixed steps and turns every failure into a typed outcome instead of raising an error:

1. Read the index age from `SystemStateTable`.
2. Check the Spend stop (the item closing `/query` until cleared) and the Daily question cap; either block returns HTTP 429 with no model call.
3. Open the conversation (starting a new conversation on a first question).
4. Retrieve passages and generate the answer.
5. Run the Answer policy.
6. Save the question and answer in `ConversationTable`.

??? example "Answer generation on AWS"

    <div role="region" aria-label="Answer generation on AWS: API Gateway, the steps of 1 query Lambda run, S3 Vectors, Bedrock and the DynamoDB tables. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
      <a href="../assets/diagrams/answer-generation.svg"><img src="../assets/diagrams/answer-generation.svg" alt="Answer generation on AWS: API Gateway, the steps of 1 query Lambda run, S3 Vectors, Bedrock and the DynamoDB tables" style="width: 1900px; max-width: none;"></a>
    </div>

In order to find the passages that answer the question, the generation step embeds the question with the embedding model of the Knowledge Base and runs a hybrid search on the S3 Vectors index, which combines vector search with keyword search. When the deploy sets a reranker model, Bedrock Rerank in eu-central-1 reorders the passages and keeps a set number of them. The generation step then sends the numbered passages and the question to the model through Converse, and the model cites the passages by their numbers. The input-output guardrail, a Bedrock filter that blocks harmful questions and masks personal data in the answer, runs inside the same Converse call. For a follow-up, the generation step first rewrites the question into a standalone question for the search, and it adds passages that the earlier answers cited to the prompt.

We answer each question with one retrieval pass and a fixed set of calls, not an agentic loop. On a successful answer with the Non-answer check enabled, a first question makes 2 logical `Converse` calls (answer generation and the Non-answer check) and a follow-up makes 3 (adding the standalone rewrite). Embedding, S3 Vectors search, grounding (`ApplyGuardrail`) and optional Rerank run alongside them under the same 1 unit of the daily cap ([Cost](cost.md#daily-question-cap-spend-stop-and-monthly-budget)).

??? example "A single search and answer compared with an agentic loop"

    [![A single search and answer compared with an agentic loop](../assets/slides/no-agent-loop.png)](../assets/slides/no-agent-loop.png)

    [View the steps](../assets/slides/no-agent-loop.gif)

In order to release only answers that the passages support, the Answer policy first resolves citations (refusing if nothing resolves), then runs the [Grounding](../glossary.md#grounding) check and, when enabled, the [Non-answer check](../glossary.md#non-answer-check). Any failed check returns a [Refusal](../glossary.md#refusal) (HTTP 200, not an error). To see each check and the 3 refusal texts, read [Stage 8: Answer policy](question-path-reference.md#stage-8-answer-policy).

??? example "Each check can end the request with a refusal"

    <div role="region" aria-label="Each check can end the request with a refusal. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
      <a href="../assets/slides/refusal.png"><img src="../assets/slides/refusal.png" alt="Each check can end the request with a refusal" style="width: 1200px; max-width: none;"></a>
    </div>

    [View the steps](../assets/slides/refusal.gif)

### The reply and the audit record

In order to answer the caller and keep a record of every question, the serving module writes the audit record to CloudWatch before sending the HTTP response. If that write fails on an answered request, the caller gets an error instead of the answer. To see all response and audit fields, read [The audit record and the response](question-path-reference.md#the-audit-record-and-the-response).

??? example "The runtime sequence of one question, from the API to the reply"

    <div role="region" aria-label="The runtime sequence of one question, from the API to the reply. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
      <a href="../assets/slides/question-path.png"><img src="../assets/slides/question-path.png" alt="The runtime sequence of one question, from the API to the reply" style="width: 1200px; max-width: none;"></a>
    </div>

    [View the steps](../assets/slides/question-path.gif)

### Feedback on an answer

In order to rate an answer, the employee sends its trace id with an up or down verdict, and the query Lambda stores the verdict in the feedback table. The verdict never touches retrieval, cost or the answer path. When the verdict is down, an EventBridge Pipe sends an email about it to the ops topic, the SNS topic that emails the alert address. To see how the Pipe filters, retries and keeps failed records, read [Feedback on an answer](question-path-reference.md#feedback-on-an-answer).

## What the reader sees

Each reply holds either the answer text with numbered citations to the source pages, or a Refusal with one of 3 texts, and to read each text, see [Chat messages](chat-messages.md). The reply also says when the index was last complete, whether it is late, and whether a source was only partly imported. A late or partial index still answers, with a warning, and an index whose status cannot be read also answers, with an unknown age. To see the exact rule of each of these fields, read [How the answer reports the index age](question-path-reference.md#how-the-answer-reports-the-index-age).

Each reply carries a session id, which the chat sends with the next question, and "New conversation" in the chat drops it. Every reply also carries the trace id, which the chat sends with a rating.

## API protection modes

In order to control who can call the API, we run it in one of 2 protection modes, which a context setting selects, and an unknown mode fails synth. To read why we offer both modes, see [the API decision](../adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md). Neither mode has single sign-on or per-user authorisation, and in production item 1 in [1. Prepare](../deploy/prepare.md#decisions-and-values-to-settle) picks the mode.

In the default mode, `none`, there is no authentication. Anyone with the API URL can ask questions and, through the answers and citations, read the indexed corpus, so the mode carries a confidentiality risk and a cost risk. This is an accepted risk because the corpus holds only content that every employee can read, as [the corpus decision](../adr/0010-the-corpus-holds-only-content-that-every-employee-can-read.md) records. Backstage is the intended route, but nothing enforces it: there is no resource policy and no IP allowlist. The stage throttle, the reserved concurrency and the daily cap limit cost and abuse, but they do not limit who can read. A follow-up conversation is not bound to a user either, so whoever holds a session id can continue that conversation. The unfilled template in `deployment/production.json` leaves `apiProtection` unset, so production defaults to `none` unless the Owner chooses `secret-header` in Prepare.

In the second mode, `secret-header`, the API accepts only requests that carry the shared secret header, which the Backstage backend plugin sends when its shared secret setting is set. The stack creates the secret, and the query Lambda reads it through the Parameters and Secrets Lambda Extension. The check runs first, before the origin check and the cost guard (the check of the Spend stop and the Daily question cap), and a missing or wrong header gets 403 `request/forbidden`. In this mode a follow-up conversation is bound to the user that the backend plugin names in a second header, which carries a SHA-256 hash of the Backstage user.

The API has no Lambda authorizer in either mode. A rejected request is audited on a best-effort basis, while an answered request needs its audit record.

| Name | What it is |
|---|---|
| `apiProtection` | The context setting that selects the mode |
| `deployment/production.json` | The production deployment file |
| `x-rag-shared-secret` | The shared secret header |
| `rag.sharedSecret` | The setting of the Backstage backend plugin that holds the secret |
| `ProxySecret` | The secret that the stack creates |
| `x-rag-user` | The header with the hash of the Backstage user |

## Cost control

In order to limit what the model costs, the query Lambda checks the [Spend stop](../glossary.md#spend-stop) and the [Daily question cap](../glossary.md#daily-question-cap) in the DynamoDB system state table before any model call. A question blocked by either limit gets HTTP 429 with no model call. To see how the daily cap, monthly budget, Budget watcher, Spend stop and cost alarms work together, read [Cost](cost.md#daily-question-cap-spend-stop-and-monthly-budget).
