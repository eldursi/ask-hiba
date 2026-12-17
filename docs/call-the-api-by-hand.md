# Query the API directly

In order to check a deploy, or to read the raw response to a question or to feedback, we call the HIBA API directly, without the Backstage chat. We do this with Bruno, a desktop app and command line tool that sends HTTP requests and checks the replies. The repository holds a Bruno collection of 8 requests, and each request checks that its reply has the expected status and body.

## Run the collection in the Bruno app

In order to send the requests from the app, follow these steps.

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

In order to run the same requests from a terminal, follow these steps.

1. Install the CLI once. It is not a dependency of this repository: `pnpm add -g @usebruno/cli`.
2. From the `bruno/rag-system` folder, run `bru run --env dev`.
3. The CLI runs the requests in the order of their `seq` number, the sequence number in each request file. It prints each assertion as pass or fail, and it exits with a non-zero code when one fails.
4. To run 1 request, name its file: `bru run "Query - out of corpus.bru" --env dev`.

### Against production

In order to check production, we can run the same collection against it, but only when the API runs in mode `none`, which the next section describes.

1. Copy `environments/template.bru` to `environments/prod.bru`. Set `baseUrl` to the `QueryApiEndpoint` output of `RagRetrievalStack`, with the trailing slash. Leave `sharedSecret` empty. Do not commit the copy.
2. From the `bruno/rag-system` folder, run `bru run --env prod`.
3. "Query - out of corpus", "Query - empty text", "Feedback - thumbs up" and "Query - prompt attack blocked" pass. The run counts 4 questions against the [daily question limit](deploy/configuration-reference.md), and "Feedback - thumbs down" also sends an email to the ops topic, the SNS topic that emails the address in `opsAlertEmail`.
4. In production, "Query - wrong shared secret" is skipped. "Query - grounded question" and "Query - identifier" ask about the dev sample pages, so they can fail on company pages.

## The shared secret header

In order to control who can call the API, we run it in one of 2 protection modes, `none` or `secret-header`. The table at the end of this section names the setting that picks the mode.

- In mode `none`, the default, the API has no authentication. To see what that means for who can read the indexed corpus, see [API protection modes](system/answering.md#api-protection-modes).
- In mode `secret-header`, the API accepts a request only when it carries the header `x-rag-shared-secret` with the right value. Otherwise it answers 403, and the field `kind` of the body holds the error code `request/forbidden`.

By default the collection sends the shared secret header on every request, and "Query - wrong shared secret" overrides it with a wrong value on purpose. The environment variable `sharedSecret` is empty in `dev` and `template`. In mode `none` the API ignores the header, so you change nothing.

In mode `secret-header`, set `sharedSecret` to the secret value in the Bruno app and mark it as a secret variable, so that Bruno keeps it out of the file. Do not write the value into any file in this repository.

| What | Exact name |
|---|---|
| The setting that picks the mode | context `apiProtection` |
| The header the collection sends | `x-rag-shared-secret: {{sharedSecret}}` |
| The decision on both modes | [ADR-0020](adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) |

## What each request checks

In order to see what each request checks and what it costs, read the table below. Each request that passes the check of the daily question limit spends 1 question of the org-wide daily limit. A request that is refused for a wrong secret, or because spending is stopped for the month, spends none. To see the default of the limit and the setting that changes it, read the [configuration reference](deploy/configuration-reference.md).

| seq | Request | What it checks | Spends a question |
| --- | --- | --- | --- |
| 1 | `Query - grounded question` | A normal question gets status 200, `refused: false`, at least 1 citation, a `traceId`, the id that identifies the request, and the `index` fields, which give the age of the index. The body has no `trace` field, because the guardrail trace goes only to the audit record, the entry that the query Lambda writes to the audit log group for each answered request. It captures `sessionId` for request 3. | yes |
| 2 | `Query - out of corpus` | A question the docs cannot answer gets status 200, `refused: true` and no citations. | yes |
| 3 | `Query - identifier` | A question with an error code gets status 200. The search uses both the meaning of the question and its exact words, and there is no exact lookup, so the identifier is found by that search. It is a follow-up: it sends request 1's `sessionId` in the `x-rag-session-id` header. | yes |
| 4 | `Query - empty text` | A body with empty text gets 400 with the error code `request/malformed` from the query Lambda, before any question is answered. | no |
| 5 | `Feedback - thumbs up` | `POST /feedback` accepts the `traceId` from request 1 and answers `ok: true`. | no |
| 7 | `Query - wrong shared secret` | In mode `secret-header`, a wrong secret gets 403 with the error code `request/forbidden`. When `sharedSecret` is empty (mode `none`), Bruno skips this request. | no |
| 8 | `Query - prompt attack blocked` | The input guardrail blocks a prompt-attack question: status 200, `refused: true`, no citations, and the sentence "I can't help with this request." | yes |
| 9 | `Feedback - thumbs down` | `POST /feedback` accepts a thumbs-down with a `category` and a `comment` and answers `ok: true`. It also sends an email to the ops topic within about 1 minute. Check the inbox of the address in `opsAlertEmail` by hand. A second run with the same `traceId` sends another email. | no |

Requests 1, 2, 3 and 8 spend 4 questions per run. Request 4 sends empty text on purpose, so it answers 400 and spends none, even if the API is in mode `none`. The `seq` column has no 6.

## The session header

In order to let a follow-up question use the earlier question and answer as context, the API can return a `sessionId` with an answer, and you send it back in the header `x-rag-session-id` with the next question. The API keeps the earlier question and answer in the ConversationTable, the DynamoDB table that holds conversations, and answers the new question with them as context. Request 3 sends the value that request 1 captured.

In mode `secret-header` the value is a token signed for the user in the `x-rag-user` header that asked. The collection sends no `x-rag-user`, so the API signs the token for an empty user, and the same token works when Bruno sends it back in request 3.

If the API cannot continue the `sessionId` that you send, it starts a new conversation and still answers 200. If request 1 returned no `sessionId`, for example after a 429, Bruno sends request 3 without the header.

## What a refusal can mean

In order to tell why a question was refused, we read the audit record, because the body of a refusal never says the cause. A refusal is a 200 with `refused: true` and no citations, and its text is one of these:

- A refusal from the guardrail grounding check, which tests that the passages support the answer, or any other refusal that is not one of the next 2, says "I couldn't find an answer to this in the docs."
- When the non-answer check, a Bedrock model call that tests whether the reply answers the question or is a non-answer, such as a reply that says it could not find the information, judges the answer a non-answer, the body shows the model's own reply, counted as refused.
- A block by the input guardrail, the Bedrock Guardrails check on the question, says "I can't help with this request."

These causes look the same in the body:

- The docs hold no passage that answers the question.
- The guardrail grounding check failed: the passages did not support the answer.
- The non-answer check said the answer is a non-answer.
- The input guardrail blocked the question as a prompt attack or harmful content. The audit record keeps the step `guardrail-intervened/input`.
- The answer was very long. The guardrail grounding check reads only the first 5,000 characters of an answer, so for a longer answer the service refuses instead of returning an answer that the check did not read. The audit record keeps the step `grounding:input-truncated`.

The reason for a refusal, and on any request the guardrail and session steps, go only to the `steps` field of the audit record, the list of diagnostic steps, and never appear in the body. To see the message the chat shows for each kind of refusal, read [Chat messages](system/chat-messages.md).
