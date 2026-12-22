# Query the API directly

In order to check a deploy, or to read the raw response to a question or to feedback, we call the HIBA API directly, without the Backstage chat. We do this with Bruno, a desktop app and command line tool that sends HTTP requests and checks the replies. The repository holds a Bruno collection of 8 requests, and each request checks that its reply has the expected status and body.

## Before you start

Before running the collection, make sure you have:

- A deployed `RagRetrievalStack` (dev or production). For a dev branch copy, read `$RETRIEVAL_STACK` of [One copy per branch](deploy-dev-from-a-laptop.md#one-copy-per-branch) wherever this page says `RagRetrievalStack`; set it to `RagRetrievalStack` for production.
- The [Bruno](https://www.usebruno.com/) desktop app or `@usebruno/cli`.
- The `QueryApiEndpoint` URL (with its trailing slash), read with `cloudformation:DescribeStacks`:

  ```bash
  aws cloudformation describe-stacks --region eu-west-1 --stack-name "$RETRIEVAL_STACK" \
    --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text
  ```

- In API protection mode `secret-header` ([API protection modes](system/answering.md#api-protection-modes)), the `ProxySecret` value (set as a secret variable in Bruno; never commit it).

## Run the collection in the Bruno app

In order to send the requests from the app, follow these steps.

1. In Bruno, choose Open Collection and select the `bruno/rag-system` folder.
2. Pick the environment in the top right (`dev` or `template`), and set `baseUrl` to the `QueryApiEndpoint` URL from above, with its trailing slash. `baseUrl` is empty in `dev` because each person sets it locally; do not commit it. For another account, copy `template` and set `baseUrl` the same way.
3. In mode `secret-header`, set `sharedSecret` as a secret variable in Bruno; in mode `none`, leave `sharedSecret` empty.
4. Run the requests one by one, or run the whole folder. Run `Query - grounded question` before the 2 feedback requests, because it captures the `traceId` that they send.
5. Confirm every active request shows green assertions and tests in Bruno's Tests and Assert panel (in mode `none`, 7 requests pass and `Query - wrong shared secret` is skipped). `Feedback - thumbs down` also delivers 1 email to `opsAlertEmail` within about 1 minute (note that `Query - wrong shared secret` and `Feedback - thumbs down` have not yet run live). After any redeploy, read `QueryApiEndpoint` again and check it matches `baseUrl`.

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

In order to check production, we can run the same collection against it, only when the API runs in mode `none` ([API protection modes](system/answering.md#api-protection-modes)).

1. Copy `environments/template.bru` to `environments/prod.bru`. Set `baseUrl` to the `QueryApiEndpoint` output of `RagRetrievalStack`, with the trailing slash. Leave `sharedSecret` empty. Do not commit the copy.
2. From the `bruno/rag-system` folder, run `bru run --env prod`.
3. Confirm `Query - out of corpus`, `Query - empty text`, `Feedback - thumbs up` and `Query - prompt attack blocked` pass. The run counts 4 questions against the [Daily question cap](deploy/configuration-reference.md), and `Feedback - thumbs down` sends an email to `opsAlertEmail`.
4. In production, `Query - wrong shared secret` is skipped. `Query - grounded question` and `Query - identifier` ask about the dev sample pages, so they can fail on company pages.

## The shared secret header

The collection sends `x-rag-shared-secret: {{sharedSecret}}` on every request, and `Query - wrong shared secret` overrides it with a wrong value on purpose. In mode `none` (default), leave `sharedSecret` empty; the API ignores the header. In mode `secret-header`, set `sharedSecret` as a secret variable in the Bruno app so Bruno keeps it out of files, and never commit it. To read how both protection modes work, see [API protection modes](system/answering.md#api-protection-modes).

## What each request checks

In order to see what each request checks and what it costs, read the table below. Each request that passes the [Daily question cap](deploy/configuration-reference.md) spends 1 unit; requests rejected for a wrong secret or an active Spend stop spend none ([Cost](system/cost.md#daily-question-cap-spend-stop-and-monthly-budget)).

| seq | Request | What it checks | Spends a question |
| --- | --- | --- | --- |
| 1 | `Query - grounded question` | A normal question gets status 200, `refused: false`, at least 1 citation, a `traceId` (the id linking the reply to its audit record) and the `index` fields showing index age. The body has no `trace` field, because diagnostic steps go only to the audit record. Captures `sessionId` for request 3. | yes |
| 2 | `Query - out of corpus` | A question the docs cannot answer gets status 200, `refused: true` and no citations. | yes |
| 3 | `Query - identifier` | A question with an error code gets status 200. Hybrid search uses both the meaning of the question and its exact words to find the identifier. It is a follow-up that sends request 1's `sessionId` in `x-rag-session-id`. | yes |
| 4 | `Query - empty text` | A body with empty text gets 400 with the error code `request/malformed` from the query Lambda, before any question is answered. | no |
| 5 | `Feedback - thumbs up` | `POST /feedback` accepts the `traceId` from request 1 and answers `ok: true`. | no |
| 7 | `Query - wrong shared secret` | In mode `secret-header`, a wrong secret gets 403 with the error code `request/forbidden`. When `sharedSecret` is empty (mode `none`), Bruno skips this request. | no |
| 8 | `Query - prompt attack blocked` | The input guardrail blocks a prompt-attack question: status 200, `refused: true`, no citations, and the sentence "I can't help with this request." | yes |
| 9 | `Feedback - thumbs down` | `POST /feedback` accepts a thumbs-down with a `category` and a `comment` and answers `ok: true`. It also sends an email to the ops topic within about 1 minute. Check the inbox of the address in `opsAlertEmail` by hand. A second run with the same `traceId` sends another email. | no |

Requests 1, 2, 3 and 8 spend 4 questions per run. Request 4 sends empty text on purpose, so it answers 400 and spends none, even if the API is in mode `none`. The `seq` column has no 6.

## The session id header

In order to continue a conversation on a follow-up question, send the `sessionId` returned by an earlier reply in `x-rag-session-id` (request 3 sends request 1's `sessionId`). If the API cannot continue that `sessionId`, it starts a new conversation and still returns 200. In mode `secret-header`, the collection sends no `x-rag-user`, so the API signs the token for an empty user and request 3 can reuse it. If request 1 returned no `sessionId` (for example after a 429), Bruno sends request 3 without the header.

## What a refusal can mean

A [Refusal](glossary.md#refusal) returns HTTP 200 with `refused: true` and no citations; the response body withholds the internal cause, so read the `steps` field of the [Audit record](glossary.md#audit-record) to see why it refused. [Stage 8: Answer policy](system/question-path-reference.md#stage-8-answer-policy) lists every refusal cause and the 3 reply texts (missing evidence or grounding failure, Non-answer check refusal, and Guardrail input block), and [Chat messages](system/chat-messages.md) shows how Backstage renders each one.
