# src/ - the query Lambda

TypeScript, Node 24, ESM. The query Lambda serves `POST /query` and `POST /feedback`. The thumbs-down email has no code here: an EventBridge Pipe sends it (`../infra/constructs/feedback-notify-construct.ts`, D-270).
Rules: see the root AGENTS.md.

## What lives here
- `core/` - entities, the `AppError` unions (`errors/errors.ts`), `Result`. It imports from no other folder.
- `modules/interfaces/` - the interfaces the modules call. AWS-free.
- `modules/router/` - the answer path: `Router.run` returns one `QueryOutcome`.
- `modules/answering/` - `AnswerPolicy.finalise`, the only answer gate (rule 5).
- `modules/conversation/` - `Conversation`: the Router opens it before generation and records the turn after the Answer policy.
- `modules/serving/` - `handleQuery` and `handleFeedback`: the response and the audit record are 2 projections of one outcome.
- `implementations/` - AWS code: `bedrock/`, `s3vectors/` (the hybrid retriever), `dynamo/`, `cloudwatch/`, and `serving/` (the HTTP API entry).
  `fake/` holds test doubles; a fake is not a production implementation (ADR-0012). `test-support/clients.ts` holds the shared mock SDK clients and SDK-shaped errors for implementation tests.
- `implementations/aws-send-client.ts` - `AwsSendClient`, the one narrow client type every implementation takes.
- `implementations/aws-client-config.ts` - the one region and every retry budget: 1 attempt for writes and model calls, 3 for
  the DynamoDB read client (Spend stop, freshness) and the audit log.
  `implementations/bedrock/client.ts` pins the Rerank client to eu-central-1.
- `implementations/bedrock/converse-generation.ts` - `ConverseGeneration`, the 1 answer path (D-203): retrieve, optional Rerank, Converse with the
  input-output guardrail, and the follow-up rewrite from the `history` the Router passes. With a reranker, `compose.ts` retrieves
  `rerankCandidates` (default 100) and Rerank keeps `passagesToModel` (default 20); otherwise retrieval returns `numberOfResults`.
  Each passage reaches the model as `[n] <title> (last updated: <date>)` (`core/passage-header.ts`) inside a `<passage>` tag that carries a random
  per-request boundary, so a page cannot close its own passage; the grounding source uses the same header
  and body, each distinct pair once. `retrievedSources` in the audit record lists the passages sent to the model (D-289).
- `implementations/s3vectors/hybrid-retrieval.ts` - `hybridRetriever`, the only retriever (D-235): 1 embedding with
  the KB's model, then 1 S3 Vectors `QueryVectors` with a vector and a keyword (BM25) part. While the full-text field builds, it
  runs vector-only and the audit record says `hybridFallback`.
- `implementations/dynamo/dynamo-conversation-store.ts` - the `ConversationStore` implementation: 1 item per
  session in `ConversationTable`, the last turns (setting `conversationWindowTurns`, default 6, D-273), TTL 24 h, `GetItem` and a conditional `PutItem` only (D-234).
  A read returns no history when `ttl` is expired (`ttl <= now`), missing or not a number; the Conversation then starts a new session id (D-268).
- `compose.ts` - the wiring file of the query Lambda (rule 3: the 1 wiring file). `createProductionApp` wires from env. Test-only wiring lives in `../tests/support/fake-router.ts`.
  It reads env only through `readQuerySettings` (`../contracts/query-settings.ts`, D-104), which also gives the API entry its
  trusted origins. A new setting is 1 row in that file. No other file in `src/` reads `process.env`
  (`../tests/no-env-reads-in-src.test.ts`).

## Entry points
- Lambda: `implementations/serving/entry.ts` → `implementations/serving/lambda-handler.ts` → `modules/serving/handler.ts`.
- API entry order (`apiEntryChecks` in `lambda-handler.ts`, both routes): in mode `secret-header`, the `x-rag-shared-secret` check (403 `request/forbidden`), then the origin check, then the content type, then the body parse.
- Pipeline (`modules/router/router.ts`): read index age → cost guard → open the conversation → generate → Answer policy → record the turn.
  `FreshnessCheck.readIndex` never blocks answering: a failed status read returns an unknown index age and a stale warning; `indexReadError` keeps the raw failure in the audit record only.

## Replaceable parts
- `AnswerGeneration` hides the answer engine: 1 production implementation, `ConverseGeneration`, and the fake `FakeAnswerGeneration`.
  Since D-203 it is a boundary interface with 1 production implementation (ADR-0012); a second engine is a new implementation behind it.
- The hybrid retriever (`implementations/s3vectors/hybrid-retrieval.ts`) maps each vector to a Passage with its own `toPassage`. Every SDK error, Bedrock or S3 Vectors, goes through `toRetrievalError` (`implementations/retrieval-error-map.ts`).
- Every other interface has one production implementation and one fake.

## Tests that pin the rules
- `implementations/bedrock/answer-generation-fake-contract.test.ts` - the implementation and the fake return the same Draft; the implementation maps every SDK error to the same kinds.
- `modules/answering/answer-policy.test.ts` - grounding refuses the request; the non-answer check lets the request continue unchecked (rule 5).
- `modules/serving/handler.test.ts` - no internal detail reaches the User; the audit write refuses the request (ADR-0019).
- `implementations/dynamo/source-record.contract.test.ts` - `../contracts/source-record.contract.json`.
- `implementations/serving/lambda-handler.test.ts`, `../tests/api-protection.test.ts` - the 2 `apiProtection` modes.
- `implementations/aws-client-retry-policy.test.ts` - the retry budget of every client factory.
- `../tests/architecture/no-aws-in-core`, `interface-fake-coverage`, `wiring`, `query-response-contract` (`*.architecture.test.ts`) - layering and wiring.
- `../tests/architecture/env-contract.architecture.test.ts` - compose reads nothing outside the query settings. It also pins the Converse + hybrid default.
- `../contracts/query-settings.test.ts` - each setting gives the same value at synth and cold start, and a bad value the same message at both.

## Gotchas
- A new error kind goes in `errors.ts`, `APP_ERROR_KINDS`, the `ERROR_PRESENTATION` record in `modules/serving/handler.ts`, `../contracts/query-response.contract.json` and
  `../frontend/packages/backstage-plugin-rag/src/chat/types.ts`, in 1 change.
- A new response field goes on `QueryOutcome` first, then into the projection that reads it.
- Query settings `presence`: `required` fails synth and cold start; `required-at-cold-start` (`MODEL_ARN`) may be absent at synth, because the dev default sets no model.
- There is no exact lookup and no `related` field (ADR-0024). Every answer comes from hybrid search.
- `ConverseGeneration` sends the input-output guardrail in-call; it does no grounding, which stays the one check in `AnswerPolicy`.
  `ConverseGeneration` guards only the question as guard content; an output intervention goes on to grounding.
  A guardrail block is an empty Draft with `Evidence.guardrailBlocked`; `AnswerPolicy.finalise` refuses it with `GUARDRAIL_BLOCK_TEXT`, not `REFUSAL_TEXT`.
- Module tests can import `implementations/fake/`; production module code cannot.
- The daily question cap (`implementations/dynamo/dynamo-cost-guard.ts`) makes 1 strongly consistent Spend stop `GetItem` (`pk=spend-stop`),
  then 1 conditional counter `UpdateItem` (`pk=count#<date>`), both in SystemStateTable (`SYSTEM_STATE_TABLE_NAME`); no transaction (D-138). `ERROR_PRESENTATION` (`modules/serving/handler.ts`) maps
  `cost/over-cap` and `cost/spend-stop` to 429.
- The query Lambda times out at 25 s; the API entry keeps `QUERY_DEADLINE_AUDIT_RESERVE_MS` (4 s) for the audit write.
- Conversations: the API entry carries `x-rag-session-id` to `handleQuery`. In mode `secret-header` the session is bound to `x-rag-user`
  (`modules/serving/session-binding.ts`, D-122): the answer returns a signed token, and a token signed for someone else starts a new session.
  `Conversation` (`modules/conversation/`) keeps the sessions in `ConversationTable` and stores a turn only after the Answer policy: a refused turn
  is stored with an empty answer and no sources. An answered turn stores its cited passages (`sources`); every cap is in `modules/conversation/turn-caps.ts` and
  `capTurns` runs in `Conversation.record` and in the store's conflict retry (D-290). A follow-up prompt adds up to 5 of them after this turn's passages; the audit `retrievedSources` lists this turn's only. `ConverseGeneration` rewrites a follow-up into a standalone question for retrieval only.
  A session fault never errors: a read fault starts a new session; a save fault sets `sessionSaveFailed`. Overlapping follow-ups: `save` is conditional on `lastTurn`; on a conflict it re-reads, appends the turn under the next number and retries once (D-234). The audit record keeps
  `sessionHash` (SHA-256 of the id, never the raw id), `sessionRestarted`, `sessionOwnerMismatch` and `hybridFallback`.
