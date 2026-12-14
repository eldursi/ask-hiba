# Bruno collection: rag-system query API

Bruno is a desktop app and command line tool that sends HTTP requests and checks the replies. This collection calls the rag-system API and checks that each reply has the expected status and body. It has 8 requests.

## Run it in the Bruno app

1. Install [Bruno](https://www.usebruno.com/).
2. In Bruno, choose Open Collection and select the `bruno/rag-system` folder.
3. Pick the environment in the top right: `dev` or `template`. `baseUrl` is empty in `dev.bru` on purpose: each
   person sets it on their machine to the `QueryApiEndpoint` stack output of their account (do not commit it).
   For another account, copy `environments/template.bru` and set `baseUrl` the same way. Keep the trailing slash.
4. Run requests one by one, or run the whole folder. Run `Query - grounded question` before
   `Feedback - thumbs up` and `Feedback - thumbs down`: it captures the `traceId` that the feedback
   requests send.
5. After a deploy, read `QueryApiEndpoint` again and compare it with `baseUrl`. The API needs TLS 1.2 or
   newer; Bruno already uses it.

## Run it with the Bruno CLI

1. Install the CLI once (it is not a dependency of this repo): `pnpm add -g @usebruno/cli`.
2. From the `bruno/rag-system` folder, run `bru run --env dev`.
3. The CLI runs the requests in their `seq` order and prints each assertion as pass or fail.
   It exits with a non-zero code when one fails.
4. To run one request: `bru run "Query - out of corpus.bru" --env dev`.

### Against production (optional, mode `none` only)

1. Copy `environments/template.bru` to `environments/prod.bru`. Set `baseUrl` to the
   `QueryApiEndpoint` output of `RagRetrievalStack`, with the trailing slash. Leave `sharedSecret`
   empty. Do not commit the copy.
2. From the `bruno/rag-system` folder, run `bru run --env prod`.
3. Worked when: `Query - out of corpus`, `Query - empty text`, `Feedback - thumbs up`
   and `Query - prompt attack blocked` pass. The run spends 4 questions of the Daily question cap.
   `Feedback - thumbs down` also sends 1 email to the production alarm inbox.
4. Expected in production: `Query - wrong shared secret` is skipped. `Query - grounded question` and `Query - identifier` ask about the dev sample pages, so
   they can fail on company pages.

## The secret header (`sharedSecret`)

The API has 2 protection modes. We choose the mode with `apiProtection` (ADR-0020):

- `none` (default): no authentication ([what that means](../docs/system/system-map.md#read-this-first-access-and-status)).
- `secret-header`: the API accepts a request only when it carries the header `x-rag-shared-secret`
  with the right value. Otherwise it answers 403 with `kind: request/forbidden`.

By default the collection sends `x-rag-shared-secret: {{sharedSecret}}` on every request, and the request `Query - wrong shared secret` overrides it with a wrong value on purpose, and the environment variable `sharedSecret` is empty in `dev` and `template`. In mode `none` the API ignores the header, so you change nothing. In mode `secret-header`, set `sharedSecret` to the secret value in the Bruno app and mark it as a secret variable, so that Bruno keeps it out of the file. Do not write the value into any file in this repo.

## What each request proves

Each request that reaches answer generation spends 1 question of the org-wide Daily question cap (values: `DEPLOYER.md`, "The file, filled"). A request rejected for a wrong secret, a Content pause or the Spend stop spends none.

| seq | Request | What it proves | Spends a question |
| --- | --- | --- | --- |
| 1 | `Query - grounded question` | A normal question gets status 200, `refused: false`, at least 1 citation, a `traceId` and the `index` fields. `related`, `lookupFault` and `trace` are not in the body. It captures `sessionId` for request 3. | yes |
| 2 | `Query - out of corpus` | A question the docs cannot answer gets status 200, `refused: true` and no citations. | yes |
| 3 | `Query - identifier` | A question with an error code gets status 200. Hybrid search finds the identifier; there is no exact lookup (ADR-0024). It is a follow-up: it sends request 1's `sessionId` in the `x-rag-session-id` header. | yes |
| 4 | `Query - empty text` | A body with empty text gets 400 `request/malformed` at the API entry. | no |
| 5 | `Feedback - thumbs up` | `POST /feedback` accepts the `traceId` from request 1 and answers `ok: true`. | no |
| 7 | `Query - wrong shared secret` | In mode `secret-header`, a wrong secret gets 403 `request/forbidden`. When `sharedSecret` is empty (mode `none`) Bruno skips this request. | no |
| 8 | `Query - prompt attack blocked` | A prompt-attack question is blocked by the input guardrail: status 200, `refused: true`, no citations, the sentence "I can't help with this request." (a grounding refusal says "I couldn't find an answer to this in the docs."). | yes |
| 9 | `Feedback - thumbs down` | `POST /feedback` accepts a thumbs-down with a `category` and a `comment` and answers `ok: true`. It also sends 1 email to the alarm inbox within about 1 minute (check by hand). A second run on the same `traceId` sends another email (D-270). | no |

Requests 1, 2, 3 and 8 spend 4 questions per run. Request 4 sends empty text on purpose, so it answers 400 and spends none, even if the API is in mode `none`.

## The session header (`x-rag-session-id`)

An answer can carry `sessionId`. When you send it back in the header `x-rag-session-id` with the next question, the answer keeps the earlier turn in mind. Request 3 does this with the value that request 1 captured.

In mode `secret-header` the value is a token signed for the `x-rag-user` that asked. The collection sends no `x-rag-user`, so Bruno's own token keeps working for Bruno. A value that the API cannot continue starts a new conversation and still answers 200. The Converse path returns a `sessionId` and keeps the turns in `ConversationTable`. When request 1 returned no `sessionId` (for example a 429), request 3 sends no header.

## What a refusal can mean

A refusal is a 200 with `refused: true`, `citations: []` and 1 of 3 texts. A grounding refusal or other refusal path says "I couldn't find an answer to this in the docs." A judged non-answer shows the model's own reply, counted as refused (D-294). For a guardrail block (the guardrail cause below) the sentence is "I can't help with this request."

The body never says why. These causes look the same:

- The docs hold no passage that answers the question.
- The grounding check failed: the answer was not supported by the passages.
- The non-answer check said the answer is a non-answer.
- The input guardrail blocked the question as a prompt attack or harmful content. The audit
  record keeps the step `guardrail-intervened/input`. The body does not carry it.
- The answer was very long. The grounding check reads only the first 5,000 characters of an
  answer. If the answer is longer, the service refuses instead of shipping an unchecked tail. The audit
  record keeps the step `grounding:input-truncated`.

## Fields that are not in the body

- `related`: there is no exact lookup and no related links (ADR-0024).
- `steps` (the reason for a refusal, and on any request the guardrail and session steps) goes to the audit record only. It never appears in the body.
