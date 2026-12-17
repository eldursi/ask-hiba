# Call the API by hand

To check a deploy and to read the raw response to a question or to feedback, we call the HIBA API directly, without the Backstage chat. We use Bruno, a desktop app and command line tool that sends HTTP requests and checks the replies. The repository holds a Bruno collection of 8 requests, and each request checks that its reply has the expected status and body.

## Run the collection in the Bruno app

1. Install [Bruno](https://www.usebruno.com/).
2. In Bruno, choose Open Collection and select the `bruno/rag-system` folder.
3. Pick the environment in the top right, `dev` or `template`, and set `baseUrl` to the API endpoint of your account, with the trailing slash. `baseUrl` is empty in `dev` because each person sets it on their own machine, so do not commit it.
4. For another account, copy the `template` environment and set `baseUrl` the same way.
5. Run the requests one by one, or run the whole folder. Run "Query - grounded question" before the 2 feedback requests, because it captures the trace id that they send.
6. After a deploy, read the API endpoint again and compare it with `baseUrl`. The API needs TLS 1.2 or newer, and Bruno already uses it.

| What | Exact name |
|---|---|
| The collection folder | `bruno/rag-system` |
| The environment files | `environments/dev.bru` and `environments/template.bru` |
| The API endpoint | stack output `QueryApiEndpoint` |

## Run the collection with the Bruno CLI

1. Install the CLI once. It is not a dependency of this repository: `pnpm add -g @usebruno/cli`.
2. From the `bruno/rag-system` folder, run `bru run --env dev`.
3. The CLI runs the requests in the order of their `seq` number, the sequence number in each request file, and prints each assertion as pass or fail. It exits with a non-zero code when one fails.
4. To run 1 request, name its file: `bru run "Query - out of corpus.bru" --env dev`.

### Against production

To check production, run the collection against it, but only when the API has no authentication (mode `none`, described in the next section).

1. Copy `environments/template.bru` to `environments/prod.bru`. Set `baseUrl` to the `QueryApiEndpoint` output of `RagRetrievalStack`, with the trailing slash. Leave `sharedSecret` empty. Do not commit the copy.
2. From the `bruno/rag-system` folder, run `bru run --env prod`.
3. "Query - out of corpus", "Query - empty text", "Feedback - thumbs up" and "Query - prompt attack blocked" pass. The run counts 4 questions against the [daily question limit](deploy/configuration-reference.md), and "Feedback - thumbs down" also sends an email to the ops topic, the SNS topic that emails the alert address.
4. In production, "Query - wrong shared secret" is skipped. "Query - grounded question" and "Query - identifier" ask about the dev sample pages, so they can fail on company pages.

## The shared secret header

In order to control who can call the API, we run it in mode `none` or mode `secret-header`, set by context `apiProtection`:

- In mode `none`, the default, the API has no authentication. To see what no authentication means for who can read the indexed corpus, see [Who can call the API](system/system-map.md#who-can-call-the-api).
- In mode `secret-header`, the API accepts a request only when it carries the header `x-rag-shared-secret` with the right value. Otherwise it answers 403 with the error kind `request/forbidden`.

By default the collection sends the shared secret header on every request, and "Query - wrong shared secret" overrides it with a wrong value on purpose. The environment variable `sharedSecret` is empty in `dev` and `template`. In mode `none` the API ignores the header, so you change nothing.

In mode `secret-header`, set `sharedSecret` to the secret value in the Bruno app and mark it as a secret variable, so that Bruno keeps it out of the file. Do not write the value into any file in this repository.

| What | Exact name |
|---|---|
| The setting that picks the mode | context `apiProtection` |
| The header the collection sends | `x-rag-shared-secret: {{sharedSecret}}` |
| The decision on both modes | [ADR-0020](adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) |

## What each request checks

In order to see what each request checks and what it costs, read the table below. Each request that we have not stopped at the daily question limit counts as 1 question, and a request that is refused for a wrong secret or because spending is stopped for the month counts none. To see the limit and how to change it, see the [configuration reference](deploy/configuration-reference.md).

| seq | Request | What it checks | Spends a question |
| --- | --- | --- | --- |
| 1 | `Query - grounded question` | A normal question gets status 200, `refused: false`, at least 1 citation, a `traceId`, the id of the audit record for that question, and the `index` fields, which give the age of the index. The body has no `trace` field, because the guardrail trace goes only to the audit record. It captures `sessionId` for request 3. | yes |
| 2 | `Query - out of corpus` | A question the docs cannot answer gets status 200, `refused: true` and no citations. | yes |
| 3 | `Query - identifier` | A question with an error code gets status 200. The search uses both the meaning of the question and its exact words, so it finds the error code. It is a follow-up: it sends request 1's `sessionId` in the `x-rag-session-id` header. | yes |
| 4 | `Query - empty text` | A body with empty text gets 400 `request/malformed` at the API entry. | no |
| 5 | `Feedback - thumbs up` | `POST /feedback` accepts the `traceId` from request 1 and answers `ok: true`. | no |
| 7 | `Query - wrong shared secret` | In mode `secret-header`, a wrong secret gets 403 `request/forbidden`. When `sharedSecret` is empty (mode `none`), Bruno skips this request. | no |
| 8 | `Query - prompt attack blocked` | The input guardrail blocks a prompt-attack question: status 200, `refused: true`, no citations, and the sentence "I can't help with this request." | yes |
| 9 | `Feedback - thumbs down` | `POST /feedback` accepts a thumbs-down with a `category` and a `comment` and answers `ok: true`. It also sends an email to the ops topic within about 1 minute. Check the inbox of the alert address by hand. A second run with the same `traceId` sends another email. | no |

Requests 1, 2, 3 and 8 spend 4 questions per run. Request 4 sends empty text on purpose, so it answers 400 and spends none, even if the API is in mode `none`. The `seq` column has no 6.

## The session header

A follow-up question keeps the earlier turn through the session header. An answer can carry `sessionId`. When you send it back in the header `x-rag-session-id` with the next question, the API answers the new question with the earlier turn as context. Request 3 does this with the value that request 1 captured.

In mode `secret-header` the value is a token signed for the user in the `x-rag-user` header that asked. The collection sends no `x-rag-user`, so the token is signed for an empty user, and Bruno can send it back for request 3.

The API can return a `sessionId` with an answer and keeps the turns in the ConversationTable, the DynamoDB table that holds conversations. A `sessionId` that the API cannot continue starts a new conversation and still answers 200. When request 1 returned no `sessionId`, for example after a 429, request 3 sends no header.

## What a refusal can mean

In order to read a refusal, note that the reply is a 200 with `refused: true` and no citations, and its text is one of these:

- A refusal from the grounding check, which tests that the passages support the answer, or any other refusal that is not one of the next 2, says "I couldn't find an answer to this in the docs."
- When the non-answer check, a Bedrock model call that tests whether the answer says nothing, judges the answer a non-answer, the body shows the model's own reply, counted as refused.
- A block by the input guardrail, the Bedrock Guardrails check on the question, says "I can't help with this request."

These causes look the same in the body:

- The docs hold no passage that answers the question.
- The grounding check failed: the passages did not support the answer.
- The non-answer check said the answer is a non-answer.
- The input guardrail blocked the question as a prompt attack or harmful content. The audit record, the DynamoDB item we write for every request, keeps the step `guardrail-intervened/input`.
- The answer was very long. The grounding check reads only the start of an answer, up to a fixed length set in the grounding implementation (`GUARD_CONTENT_MAX_CHARS` in `guardrails-grounding.ts`), so for a longer answer the service refuses instead of returning an answer that the check did not read. The audit record keeps the step `grounding:input-truncated`.

The reason for a refusal, and on any request the guardrail and session steps, go to the `steps` field of the audit record, the list of processing steps, only. They never appear in the body. To see the message the chat shows for each kind of refusal, see [Chat messages](system/chat-messages.md).
