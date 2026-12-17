# Call the API by hand

This page shows how to send questions and feedback to the HIBA API directly, without the Backstage chat, and how to read the replies. We use it to check a deploy and to look at the raw response.

We call the API with Bruno, a desktop app and command line tool that sends HTTP requests and checks the replies. The repository holds a Bruno collection of 8 requests, and each request checks that its reply has the expected status and body.

## Run the collection in the Bruno app

This section runs the collection from the desktop app.

1. Install [Bruno](https://www.usebruno.com/).
2. In Bruno, choose Open Collection and select the `bruno/rag-system` folder.
3. Pick the environment in the top right: `dev` or `template`. The API address, `baseUrl`, is empty in the `dev` environment on purpose, because each person sets it on their own machine to the API endpoint of their account. Do not commit it. For another account, copy the `template` environment and set `baseUrl` the same way. Keep the trailing slash.
4. Run the requests one by one, or run the whole folder. Run "Query - grounded question" before the 2 feedback requests, because it captures the trace id that they send.
5. After a deploy, read the API endpoint again and compare it with `baseUrl`. The API needs TLS 1.2 or newer, and Bruno already uses it.

| What | Exact name |
|---|---|
| The collection folder | `bruno/rag-system` |
| The environment files | `environments/dev.bru` and `environments/template.bru` |
| The API endpoint | stack output `QueryApiEndpoint` |

## Run the collection with the Bruno CLI

This section runs the same collection from a terminal.

1. Install the CLI once. It is not a dependency of this repository: `pnpm add -g @usebruno/cli`.
2. From the `bruno/rag-system` folder, run `bru run --env dev`.
3. The CLI runs the requests in their `seq` order and prints each assertion as pass or fail. It exits with a non-zero code when one fails.
4. To run 1 request, name its file: `bru run "Query - out of corpus.bru" --env dev`.

### Against production

You can also run the collection against production, but only when the API runs in mode `none`.

1. Copy `environments/template.bru` to `environments/prod.bru`. Set `baseUrl` to the `QueryApiEndpoint` output of `RagRetrievalStack`, with the trailing slash. Leave `sharedSecret` empty. Do not commit the copy.
2. From the `bruno/rag-system` folder, run `bru run --env prod`.
3. "Query - out of corpus", "Query - empty text", "Feedback - thumbs up" and "Query - prompt attack blocked" pass. The run spends 4 questions of the daily question cap, and "Feedback - thumbs down" also sends 1 email to the production alarm inbox.
4. In production, "Query - wrong shared secret" is skipped. "Query - grounded question" and "Query - identifier" ask about the dev sample pages, so they can fail on company pages.

## The shared secret header

This section explains the 1 setting that changes between the 2 API protection modes. The API has 2 modes:

- In mode `none`, the default, the API has no authentication. The [system map](system/system-map.md#access) explains what that means.
- In mode `secret-header`, the API accepts a request only when it carries the header `x-rag-shared-secret` with the right value. Otherwise it answers 403 with the error kind `request/forbidden`.

By default the collection sends the shared secret header on every request, and "Query - wrong shared secret" overrides it with a wrong value on purpose. The environment variable `sharedSecret` is empty in `dev` and `template`. In mode `none` the API ignores the header, so you change nothing.

In mode `secret-header`, set `sharedSecret` to the secret value in the Bruno app and mark it as a secret variable, so that Bruno keeps it out of the file. Do not write the value into any file in this repository.

| What | Exact name |
|---|---|
| The setting that picks the mode | context `apiProtection` |
| The header the collection sends | `x-rag-shared-secret: {{sharedSecret}}` |
| The decision on both modes | [ADR-0020](adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) |

## What each request proves

This section lists the 8 requests and what a pass shows. Each request that passes the cost guard spends 1 question of the org-wide daily question cap, and a request rejected for a wrong secret or the Spend stop spends none. The [configuration reference](deploy/configuration-reference.md) gives the cap values.

| seq | Request | What it proves | Spends a question |
| --- | --- | --- | --- |
| 1 | `Query - grounded question` | A normal question gets status 200, `refused: false`, at least 1 citation, a `traceId` and the `index` fields. The body has no `trace` field, because the guardrail trace goes only to the audit record. It captures `sessionId` for request 3. | yes |
| 2 | `Query - out of corpus` | A question the docs cannot answer gets status 200, `refused: true` and no citations. | yes |
| 3 | `Query - identifier` | A question with an error code gets status 200. Hybrid search finds the identifier, and there is no exact lookup. It is a follow-up: it sends request 1's `sessionId` in the `x-rag-session-id` header. | yes |
| 4 | `Query - empty text` | A body with empty text gets 400 `request/malformed` at the API entry. | no |
| 5 | `Feedback - thumbs up` | `POST /feedback` accepts the `traceId` from request 1 and answers `ok: true`. | no |
| 7 | `Query - wrong shared secret` | In mode `secret-header`, a wrong secret gets 403 `request/forbidden`. When `sharedSecret` is empty (mode `none`), Bruno skips this request. | no |
| 8 | `Query - prompt attack blocked` | The input guardrail blocks a prompt-attack question: status 200, `refused: true`, no citations, and the sentence "I can't help with this request." | yes |
| 9 | `Feedback - thumbs down` | `POST /feedback` accepts a thumbs-down with a `category` and a `comment` and answers `ok: true`. It also sends 1 email to the alarm inbox within about 1 minute, which you check by hand. A second run on the same `traceId` sends another email. | no |

Requests 1, 2, 3 and 8 spend 4 questions per run. Request 4 sends empty text on purpose, so it answers 400 and spends none, even if the API is in mode `none`. The `seq` column has no 6.

## The session header

This section explains how a follow-up question keeps the earlier turn. An answer can carry `sessionId`. When you send it back in the header `x-rag-session-id` with the next question, the answer keeps the earlier turn in mind. Request 3 does this with the value that request 1 captured.

In mode `secret-header` the value is a token signed for the user in the `x-rag-user` header that asked. The collection sends no `x-rag-user`, so Bruno's own token keeps working for Bruno. A value that the API cannot continue starts a new conversation and still answers 200. The API returns a `sessionId` and keeps the turns in `ConversationTable`. When request 1 returned no `sessionId`, for example after a 429, request 3 sends no header.

## What a refusal can mean

This section explains why the body of a refusal never says its cause. A refusal is a 200 with `refused: true`, `citations: []` and 1 of 3 texts:

- A grounding refusal, or a refusal from another path, says "I couldn't find an answer to this in the docs."
- A judged non-answer shows the model's own reply, counted as refused.
- A guardrail block says "I can't help with this request."

The body never says why, so these causes look the same:

- The docs hold no passage that answers the question.
- The grounding check failed: the passages did not support the answer.
- The non-answer check said the answer is a non-answer.
- The input guardrail blocked the question as a prompt attack or harmful content. The audit record keeps the step `guardrail-intervened/input`, and the body does not carry it.
- The answer was very long. The grounding check reads only the first 5,000 characters of an answer, so for a longer answer the service refuses instead of returning an answer that the check did not read. The audit record keeps the step `grounding:input-truncated`.

The reason for a refusal, and on any request the guardrail and session steps, go to the `steps` field of the audit record only. They never appear in the body. [Chat messages](system/chat-messages.md) shows how the chat displays each refusal.

## Related pages

- [Chat messages and when they show](system/chat-messages.md): every reply, warning and error the chat shows.
- [Release checks](release-checks.md): the checks that call the API after a deploy.
- [Update the dev account](deploy-dev-from-a-laptop.md): deploy and test a change in dev.
- [Ask a question](system/journey-employee.md): the entry page of Use HIBA.

All pages: [docs home](index.md).
