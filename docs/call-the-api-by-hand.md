# Query the API directly

In order to check a deploy, or to read the raw response to a question or to feedback, we call the HIBA API directly, without the Backstage chat, with [Bruno](https://www.usebruno.com/). The repository holds a Bruno collection of 7 requests, and each request checks that its reply has the expected status and body.

## Before you start

- A deployed `AskHibaRetrievalStack` (dev or production). For a dev branch copy, read `$RETRIEVAL_STACK` of [One copy per branch](deploy-dev-from-a-laptop.md#one-copy-per-branch) wherever this page says `AskHibaRetrievalStack`; set it to `AskHibaRetrievalStack` for production.
- The Bruno desktop app or `@usebruno/cli`.
- The query API URL (with its trailing slash). The command in [Set the names that the checks use](deploy/hand-over.md#set-the-names-that-the-checks-use) reads it from the SSM parameter `/ask-hiba/query-api-url`; in a dev branch copy the name ends with `-<suffix>`.

## Run the collection in the Bruno app

1. In Bruno, choose Open Collection and select the `bruno/ask-hiba` folder.
2. Pick the environment in the top right (`dev` or `template`), and set `baseUrl` to the query API URL from above. `baseUrl` is empty in `dev` because each person sets it locally; do not commit it. For another account, copy `template` and set `baseUrl` the same way.
3. Run the requests one by one, or run the whole folder. Run `Query - grounded question` before the 2 feedback requests, because it captures the `traceId` that they send.
4. Confirm every active request shows green assertions and tests in Bruno's Tests and Assert panel. `Feedback - thumbs down` also delivers 1 email to `opsAlertEmail` within about 1 minute. After any redeploy, read the URL again and check it matches `baseUrl`.

## Run the collection with the Bruno CLI

1. Install the CLI once. It is not a dependency of this repository: `pnpm add -g @usebruno/cli`.
2. From the `bruno/ask-hiba` folder, run `bru run --env dev`.
3. The CLI runs the requests in `seq` order and exits with a non-zero code when an assertion fails.
4. To run 1 request, name its file: `bru run "Query - out of corpus.bru" --env dev`.

### Against production

1. Copy `environments/template.bru` to `environments/prod.bru`. Set `baseUrl` to the query API URL of `AskHibaRetrievalStack`, with the trailing slash. Do not commit the copy.
2. From the `bruno/ask-hiba` folder, run `bru run --env prod`.
3. Confirm `Query - out of corpus`, `Query - empty text`, `Feedback - thumbs up` and `Query - prompt attack blocked` pass. The run counts 4 questions against the [Daily question cap](deploy/configuration-reference.md), and `Feedback - thumbs down` sends an email to `opsAlertEmail`.
4. `Query - grounded question` asks about the dev sample documents, so it can fail on company documents. `Query - identifier` asserts only a 200 status, so an answer or a refusal passes.

## What each request checks

Each request that passes the [Daily question cap](deploy/configuration-reference.md) spends 1 unit; requests rejected at entry or stopped by Spend stop spend none ([Cost](system/cost.md#daily-question-cap-spend-stop-and-monthly-budget)).

| seq | Request | What it checks | Spends a question |
| --- | --- | --- | --- |
| 1 | `Query - grounded question` | A normal question gets status 200, `refused: false`, at least 1 citation, a `traceId` (the id linking the reply to its audit record) and the `index` fields showing index age. The body has no `trace` field, because diagnostic steps go only to the audit record. Captures `sessionId` for request 3. | yes |
| 2 | `Query - out of corpus` | A question the docs cannot answer gets status 200, `refused: true` and no citations. | yes |
| 3 | `Query - identifier` | A question with an error code gets status 200. It is a follow-up that sends request 1's `sessionId` in `x-ask-hiba-session-id`. | yes |
| 4 | `Query - empty text` | A body with empty text gets 400 with the error code `request/malformed` from the query Lambda, before any question is answered. | no |
| 5 | `Feedback - thumbs up` | `POST /feedback` accepts the `traceId` from request 1 and answers `ok: true`. | no |
| 8 | `Query - prompt attack blocked` | The input guardrail blocks a prompt-attack question: status 200, `refused: true`, no citations, and the sentence "I can't help with this request." | yes |
| 9 | `Feedback - thumbs down` | `POST /feedback` accepts a thumbs-down with a `category` and a `comment` and answers `ok: true`. It also sends an email to the ops topic within about 1 minute. Check the inbox of the address in `opsAlertEmail` by hand. A second run with the same `traceId` sends another email. | no |

Requests 1, 2, 3 and 8 spend 4 questions per run. Request 4 sends empty text on purpose, so it answers 400 and spends none, because validation precedes the cost guard.

## The session id header

To continue a conversation on a follow-up question, send the `sessionId` returned by an earlier reply in `x-ask-hiba-session-id` (request 3 sends request 1's `sessionId`). If the API cannot continue that `sessionId`, it starts a new conversation and still returns 200.
