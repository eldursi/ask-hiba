# Code tour: 1 question through the code

This page follows 1 question from the employee's browser to the audit record. Each step explains what happens in plain words, and then lists the file and the symbol (a function, class or constant name) that does the work. We name symbols and not line numbers, because a symbol stays correct after a refactor and a line number does not (the [architecture reference](architecture.md) explains this rule). If a symbol is not found, the code moved. Search for it and trust the code.

The sync is not on this path; the [worked example](#worked-example-from-a-sample-document-to-a-cited-answer) below follows 1 sample page through it.

Words used below:

- An **interface** is a type in `src/modules/interfaces/`. The core code calls the interface and does not know which AWS service is behind it.
- An **implementation** is a class in `src/implementations/` that implements an interface with a real AWS service, or a fake for tests.
- A **Draft** is the generated text, its Evidence and the retrieved sources, before the answer policy checks it.

## The path, layer by layer

A question passes through 10 layers. The steps below say what the layer does, where the code lives, and what happens when it stops.

### 1. Browser

The chat widget in Backstage sends the text of the question. A follow-up also sends the session id of the last answer in a header. When the reply arrives, the view-model turns it into what the screen shows, including the index age.

**Code:** `frontend/packages/backstage-plugin-rag/src/chat/client.ts` `RagClient.query`; `frontend/packages/backstage-plugin-rag/src/chat/conversation.ts` `addTurn`; `frontend/packages/backstage-plugin-rag/src/chat/answer-view-model.ts` `toAnswerView`

**Names:** the body is `{text}`; the header is `x-rag-session-id`, which carries the `sessionId` of the last answer.

**If it stops:** `RagClient` returns an error result. It does not throw.

### 2. Backstage backend

The backend plugin forwards the body and adds the identity of the caller. It adds a SHA-256 hash of the user, and it adds the shared secret when one is set. On a query it also forwards the session id, and it applies the per-user and total limits.

**Code:** `frontend/packages/backstage-plugin-rag-backend/src/router.ts` `createRouter`, `createQueryLimiter`

**Names:** the headers are `x-rag-user` and `x-rag-session-id`; the secret is set in `rag.sharedSecret`; the route is `/query`; the timeout is `DEFAULT_TIMEOUT_MS`.

**If it stops:** No answer in 35 s: 504. API unreachable: 502. Over a limit: 429.

### 3. API Gateway

The API is a public REST API. By default it checks nothing, an owner-accepted choice. In the other mode the Backstage backend plugin sends a shared secret in the `x-rag-shared-secret` header, and the Lambda checks it.

**Code:** `infra/api-protection.ts` `MODES`; `infra/constructs/query-api-construct.ts` `STAGE_THROTTLE_RATE`, `STAGE_THROTTLE_BURST`

**Names:** the default mode is `none`; the other mode is `secret-header` (ADR-0020).

**If it stops:** 3 requests per second, burst 10: 429.

### 4. API entry (the Lambda entry)

It checks the shared secret first when the mode is `secret-header`, then the browser origin, the content type and the body. A rejected request is audited on a best-effort basis.

**Code:** `src/implementations/serving/entry.ts` `handler`; `src/implementations/serving/lambda-handler.ts` `makeQueryHandler`; `src/modules/serving/query-handler.ts` `MAX_QUERY_CHARS` (4,000)

**If it stops:** Wrong secret or origin: 403. Wrong content type: 415. Bad body: 400.

### 5. Serving

Serving runs the pipeline under a deadline, then builds 2 views of the 1 outcome: the HTTP response and the audit record. In mode `secret-header` it also opens the session id of the caller, which is signed, and signs the returned id for the same user.

**Code:** `src/modules/serving/query-handler.ts` `handleQuery`, `toResponse`, `toAuditRecord`, `ERROR_PRESENTATION`; `src/modules/serving/session-binding.ts` `openSession`, `signSession`

**If it stops:** `ERROR_PRESENTATION` maps each typed error into 429, 504 or 502.

### 6. Answer path

All questions take the same single answer path. It runs a freshness check, then the cost guard, then generation, and last the answer policy.

**Code:** `src/modules/answer-path/answer-path.ts` `AnswerPath.run`; `src/implementations/dynamo/dynamo-freshness-check.ts` `DynamoFreshnessCheck.readIndex`

**Index state:** A stale index still answers and warns. A failed status read answers with an unknown index age and records the raw failure in the audit record.

### 7. Cost guard

The cost guard makes 1 strongly consistent read to check the Spend stop, and then 1 conditional update to count the question. SystemStateTable stores both items.

**Code:** `src/implementations/dynamo/dynamo-cost-guard.ts` `DynamoCostGuard.authorizeAnswer`

**Names:** the Spend stop is the item `pk=spend-stop`; the count is the item `pk=count#<date>`; the cap is the context `dailyCap` (values: [deployer guide](../deployer-guide.md), "The file, filled").

**If it stops:** Over the daily cap, or Spend stop set: 429.

### 8. Generation

Generation finds the sources and writes the text, and it returns a Draft. The answer path gives it the answered turns of the Conversation, and a follow-up is first rewritten into a standalone question. Then the hybrid retriever embeds the question and queries S3 Vectors with vector and keyword search, which returns the top 12 passages (`numberOfResults`). With a reranker (`rerankerModelArn`), it returns 100 candidates (`rerankCandidates`), Rerank keeps 20 (`passagesToModel`) and those go to the model. After that, `Converse` runs with the input-output guardrail inside the call. The answer path saves the turn after the Answer policy.

**Code:** `src/modules/interfaces/answer-generation.ts` `AnswerGeneration`; `src/implementations/bedrock/converse-generation.ts` `ConverseGeneration`; `src/implementations/s3vectors/hybrid-retrieval.ts` `hybridRetriever`; `src/implementations/dynamo/dynamo-conversation-store.ts` `DynamoConversationStore`; `src/modules/conversation/conversation.ts` (the saved turn)

**Names:** `ConverseGeneration` is the 1 production implementation; the S3 Vectors call is `QueryVectors`; the count of 12 comes from `QUERY_SETTINGS.numberOfResults` in `contracts/query-settings.ts`.

**If it stops:** Timeout: 504. An unknown citation marker, no citation marker or a blocked question gives an empty Draft, so the answer policy refuses. Empty model text is a backend error (502). A conversation-store fault lets the answer continue without a saved turn, and the audit record shows `sessionSaveFailed`.

### 9. Answer policy

The answer policy resolves the citations, runs the 1 grounding check, and then runs the Non-answer check.

**Code:** `src/modules/answering/answer-policy.ts` `AnswerPolicy.finalise`

**Names:** the class is `AnswerPolicy`.

**If it stops:** No support: 200 with `refused: true`, a Refusal.

### 10. Audit

The audit step writes the audit record with its steps and the latency. A conversation turn adds a hash of the session id, and never the id itself. It also adds 2 flags for a restarted session and for an owner mismatch. It can also add a flag for a hybrid fallback, a flag for a failed session save and the raw failure of an index age read. An answered question must have its audit record, and without the record the answer is withheld.

**Code:** `src/modules/serving/query-handler.ts` `AUDIT_FAILURE_POLICY`; `src/implementations/cloudwatch/cloudwatch-audit-log.ts` `CloudWatchAuditLog.recordQuery`

**Names:** the fields are `sessionHash` (a SHA-256 of the id), `sessionRestarted`, `sessionOwnerMismatch`, `hybridFallback` and `sessionSaveFailed`.

**If it stops:** Write fails: 502 and the answer is withheld.

The wiring for all of this is in 1 file, and it is the only wiring file that names implementations.

**Code:** `src/compose.ts` `createProductionApp` (AGENTS.md rule 3)

## Worked example: from a sample document to a cited answer

This section follows 1 real document of the repository and 1 real question through the code, first through the sync and then through the answer path. The document describes `checkout-api`, a fictional payments service of the sample corpus, which is the set of invented company pages that dev deploys and the Evaluation set use. `checkout-api` is not part of the API of HIBA.

**Names:** the document is `sample-corpus/services/checkout-api.md`, and its metadata file is `sample-corpus/services/checkout-api.md.metadata.json`.

### The sync half: from the page to the index

The page starts with front matter, which is a block of `key: value` lines between 2 `---` lines. It declares a title, 3 identifiers and a date:

```markdown
---
title: checkout-api Service
identifiers: service-repo:payments/checkout-api, route:/api/payments, feature-flag:new_checkout_v2
date: 2024-01-06
---
```

The body below it says, among other things, that `checkout-api` serves the public route `/api/payments` behind the API gateway.

1. **Import.** When the page sits in a configured GitLab project, the scope run reads it. The scope run is the shared import loop that lists 1 project or space, reads the changed documents and writes them in batches. The importer removes the front matter, normalizes the line endings and trailing whitespace, and then computes a SHA-256 of the text, a fingerprint that changes whenever the text changes. It writes the body only when no stored copy exists, the SHA differs from the stored one, or the key is marked for a fresh write. The metadata file is checked the same way, separately. Then the importer writes the body and, next to it, the metadata file to the Corpus bucket. A metadata file is the JSON file that the Knowledge Base reads to attach attributes, such as the title and the page URL, to every chunk of the document.

   **Names:** `runScope` in `ingestion/core/scope-run.ts`; `GitLabScopeAdapter.read` in `ingestion/core/gitlab-scope-adapter.ts`; `cleanMarkdown`, `normalize` and `buildMetadata` in `ingestion/core/gitlab-content.ts`; `contentSha` in `ingestion/core/formats.ts`; the write rule is rule 5 in `ingestion/core/plan.ts`; `documentKey` and `metadataKey` in `ingestion/core/state.ts`. The keys are `gitlab/<project>/services/checkout-api.md` and the same key plus `.metadata.json`.

   In a dev deploy with no configured project, the scope run does not touch this page. Instead, CDK copies the whole sample corpus, with its prepared metadata files, into the Corpus bucket. The prepared files have the same shape as the files the importer writes. They hold a placeholder `commit` and the front-matter date, where a real import writes the commit SHA and the date of the last commit of the file.

   **Names:** `SeedCorpus` in `infra/ingestion-stack.ts`; the prefix is `gitlab/meridian/handbook/`.

2. **Metadata identifiers.** An identifier is an exact string that names a thing, such as a route or a feature flag. The importer turns each declared `kind:value` pair into `kind#value`, keeps only the 4 known kinds and at most 10 identifiers, and writes them as 1 string list. For this page, the metadata file holds:

   ```json
   "identifiers": {
     "value": {
       "stringListValue": ["service-repo#payments/checkout-api", "route#/api/payments", "feature-flag#new_checkout_v2"],
       "type": "STRING_LIST"
     }
   }
   ```

   The identifiers serve evaluation drafting, and the answer path does not read them. Hybrid search reads the page text, which contains `/api/payments`.

   **Names:** `parseIdentifiers`, `identifierKey`, `IDENTIFIER_KINDS` and `MAX_METADATA_IDENTIFIERS` in `ingestion/core/gitlab-content.ts`; the test `ingestion/core/metadata-identifiers.test.ts` ("declared identifiers become a string list of exact keys") uses this exact page.

3. **Ingestion job.** An ingestion job is the step where the Knowledge Base reads the Corpus bucket and updates the index; steps 4 and 5 happen inside it. After an import, the IndexSource machine starts 1 job for the source and polls it until it ends.

   **Names:** `StartIngestionJob` in `infra/constructs/index-machine.ts`.

4. **Chunking.** The Knowledge Base cuts the body into chunks, which are the pieces of 1 document that the index stores. It uses semantic chunking: it splits between sentences where the meaning changes most, with chunks of at most 512 tokens, a buffer of 1 sentence on each side to find the breakpoints, and a breakpoint at the 95th percentile. The repository has no chunking code.

   **Names:** `chunkingStrategy: 'SEMANTIC'` and `semanticChunkingConfiguration` in `infra/constructs/s3-vectors-kb-construct.ts`.

5. **Embedding.** The Knowledge Base turns each chunk into an embedding, a list of numbers that stands for the meaning of the text, with the configured embedding model. Then it stores the chunk text, the embedding and the metadata in the S3 Vectors index.

   **Names:** context `embeddingModelArn`, with no default in code: dev reads it from `cdk.json`, production from `deployment/production.json`.

6. **Finalisation.** Only a job that ends `COMPLETE` with 0 failed documents, after a complete import, records a last complete sync for the source, with the time the import captured the source. Every response reports the oldest of these times across the configured sources as the index age, and an unknown age when a record is missing or invalid.

   **Names:** `finalise` and its outcomes `jobFailed`, `documentsFailed` and `importIncomplete` in `ingestion/handlers/finalise-index.ts`; `indexStatus` in `src/implementations/dynamo/dynamo-freshness-check.ts`.

### The question half: from the question to the answer

The Evaluation set holds the question "what service serves /api/payments?" and expects `services/checkout-api.md` as the source. The answer path runs the same steps for it as for every question, in this order.

1. **Freshness check.** The answer path reads the last complete sync of each source. A stale index still answers, and the response reports the index age. A failed status read answers with an unknown index age and records the raw failure in the audit record.

   **Names:** `AnswerPath.run` in `src/modules/answer-path/answer-path.ts`; `DynamoFreshnessCheck.readIndex` in `src/implementations/dynamo/dynamo-freshness-check.ts`.

2. **Cost guard.** The cost guard checks the Spend stop and counts the question against the daily question cap, before any model call. The question counts also when it ends in a Refusal.

   **Names:** `DynamoCostGuard.authorizeAnswer` in `src/implementations/dynamo/dynamo-cost-guard.ts`; context `dailyCap`, default `DEFAULT_DAILY_CAP` (40) in `contracts/query-settings.ts`.

3. **Retrieval.** The answer path opens the Conversation, and then generation retrieves the passages, which are the chunks a search returns for 1 question. Hybrid search embeds the question with the same embedding model and sends 1 query to S3 Vectors with a meaning part and a keyword part, so the exact words `/api/payments` in the page text count. Without a reranker it returns the top 12 passages by default. With a reranker, which is a model that orders passages by relevance to the question, it returns 100 candidates by default and the reranker keeps 20. By default, a filter drops passages of deprecated pages.

   **Names:** `ConverseGeneration.generate` in `src/implementations/bedrock/converse-generation.ts`; `hybridRetriever` in `src/implementations/s3vectors/hybrid-retrieval.ts`; `QUERY_SETTINGS.numberOfResults` in `contracts/query-settings.ts`; `rerankerModelArn`, `DEFAULT_RERANK_CANDIDATES` and `DEFAULT_PASSAGES_TO_MODEL` in `contracts/query-settings.ts`.

4. **Draft generation.** The model receives the passages numbered `[1]` to `[k]`, each headed by its title and page edit date, for example `checkout-api Service (last updated: 6 January 2024)`. It writes the answer text with `[n]` markers that point to the passages.

   **Names:** `ConverseGeneration`; `passageHeader` in `src/core/passage-header.ts`.

5. **Citation check.** A citation is a link from a part of the answer to the passage that supports it. Generation reads the markers: a marker with no matching passage, or no marker at all, gives an empty Draft. Then the answer policy resolves each citation to its passage, lists each source once, and refuses a Draft with no resolvable citation.

   **Names:** `parseCitationMarkers` in `src/implementations/bedrock/converse-generation.ts`; `resolveCitations` in `src/modules/answering/answer-policy.ts`.

6. **Grounding check.** Grounding is the check that the cited passages support the answer. The answer policy sends the passages, the question and the answer to the grounding guardrail, and any intervention refuses the answer. The guardrail blocks an answer that scores below the grounding threshold. The code default is 0.7. Production sets 0.6, and a dev deploy gets 0.6 only when it passes `--context groundingThreshold=0.6`.

   **Names:** `GuardrailsGrounding` in `src/implementations/bedrock/guardrails-grounding.ts`; context `groundingThreshold` in `contracts/query-settings.ts`.

7. **Non-answer check.** The non-answer check asks a model whether a grounded reply really answers the question. A reply such as "the docs do not say" passes grounding but fails this check, and becomes a Refusal that shows the model's own reply. When the check itself fails, the answer goes out and the audit record keeps the failure.

   **Names:** `BedrockNonAnswerCheck` in `src/implementations/bedrock/bedrock-non-answer-check.ts`; context `nonAnswerCheck`, on by default.

8. **Release.** Generation checks the citation markers in step 5. `AnswerPolicy.finalise` then resolves the citations, runs the grounding check and the non-answer check, and it is the only place that releases an answer. It puts the renumbered markers back into the text. After it, the answer path records the turn in the Conversation, and serving builds the response and the audit record.

   **Names:** `AnswerPolicy.finalise` in `src/modules/answering/answer-policy.ts`; `toResponse` in `src/modules/serving/query-handler.ts`.

### The response: 1 answer and 1 Refusal

The 2 bodies below are illustrative output, not a recorded answer. They show the real field names of the response. The `snippet` is the full passage text, shortened here. Every answer and Refusal also carries `sessionId`, which the chat sends back for a follow-up.

Illustrative output, not a recorded answer, for "what service serves /api/payments?":

```json
{
  "latencyMs": 4200,
  "traceId": "<API Gateway request id>",
  "sessionId": "<session id>",
  "answer": "The checkout-api service serves the public route /api/payments, behind the API gateway. [1]",
  "citations": [
    {
      "snippet": "`checkout-api` handles the customer checkout flow: cart validation, payment authorization, and\norder creation. It serves the public route **`/api/payments`** behind the API gateway. ...",
      "title": "checkout-api Service",
      "sourceUri": "https://gitlab.example.com/meridian/handbook/-/blob/main/services/checkout-api.md",
      "modifiedAt": 1704499200
    }
  ],
  "refused": false,
  "contextUsagePercent": 8,
  "index": { "updatedAt": "<last complete sync, ISO 8601>", "stale": false, "partial": false }
}
```

The sample corpus does not hold company revenue, so the Evaluation set expects a Refusal for "what was Meridian's Q3 revenue in dollars?". When the model writes no citation marker, the Draft is empty, and the answer policy returns the fixed refusal text with no citations.

Illustrative output, not a recorded answer, for "what was Meridian's Q3 revenue in dollars?":

```json
{
  "latencyMs": 3100,
  "traceId": "<API Gateway request id>",
  "sessionId": "<session id>",
  "answer": "I couldn't find an answer to this in the docs.",
  "citations": [],
  "refused": true,
  "contextUsagePercent": 0,
  "index": { "updatedAt": "<last complete sync, ISO 8601>", "stale": false, "partial": false }
}
```

A Refusal is a 200 response, not an error. The reason for it, such as the step `no-evidence`, goes only to the audit record and never into the response.

**Names:** `AnswerBody` and `toResponse` in `src/modules/serving/query-handler.ts`; `ResponseCitation` in `src/core/entities/entities.ts`; `REFUSAL_TEXT` in `src/modules/answering/answer-policy.ts`; the cases `e1` and `r2` in `eval/evaluation_set.json`.

## 3 extension points

This section describes 3 extension points: 1 interface, 1 settings file and 1 filter.

### AnswerGeneration: how an answer is generated

The interface has 1 method. It takes the question and the history, and it returns a Draft with the text, the Evidence and the retrieved sources. It has 1 production implementation and 1 fake for tests. The production one retrieves the passages, runs an optional Rerank in eu-central-1, and then calls `Converse`. It turns the `[n]` markers outside code into citations, and an unknown marker gives an empty Draft, so the answer policy refuses. The retrieval step is a function, and the hybrid retriever is the only one. The fake serves as the test double, and the implementation and the fake pass 1 shared test.

| What | Where it lives |
|---|---|
| The method | `AnswerGeneration.generate(question, history)` |
| The production implementation | `ConverseGeneration` in `src/implementations/bedrock/converse-generation.ts` |
| The citation parser | `parseCitationMarkers` in the same file |
| The retriever | `hybridRetriever` in `src/implementations/s3vectors/hybrid-retrieval.ts`; it maps results with `toPassage` in the same file |
| The retrieval function type | `Retriever` in `src/modules/interfaces/retriever.ts` |
| The follow-up turns | `ConversationTable`, behind `ConversationStore` |
| The test double | `FakeAnswerGeneration` in `src/implementations/fake/fake-answer-generation.ts` |
| The wiring | `src/compose.ts` |
| The implementation's test | `src/implementations/bedrock/answer-generation-fake-contract.test.ts` |

### The query settings: every query Lambda setting in 1 file

Every setting of the query Lambda has 1 row in 1 file. A row holds the environment variable, the CDK context key that sets it, whether it is required or optional, the parser with its range, the default and who reads it. The infrastructure parses the context once, writes the variables, and the Lambda reads them at cold start. A bad value fails synth and cold start with the same message, and a missing required variable fails the cold start. A test checks both sides.

| What | Where it lives |
|---|---|
| The settings file | `contracts/query-settings.ts` ([D-104](../decision-log.md#d-104)) |
| The context parser | `parseQueryContext` in `contracts/query-settings.ts`; `infra/retrieval-stack.ts` calls it |
| The environment writer | `toQueryLambdaEnv` in `contracts/query-settings.ts`; `infra/constructs/query-api-construct.ts` calls it |
| The settings reader | `readQuerySettings` in `contracts/query-settings.ts`; `src/compose.ts` calls it |
| The test of both sides | `tests/architecture/env-contract.architecture.test.ts` |

### The input-output guardrail: a second filter inside the call

A guardrail is a Bedrock filter that checks text. The system has 2 guardrails: the grounding guardrail, which the answer policy calls after generation, and the input-output guardrail, which is sent inside the `Converse` call with only the question as guard content. [AWS services used](services.md#2-amazon-bedrock-guardrails) lists the filters and the masked types.

On an input block, generation returns an empty Draft that carries a block flag. The answer policy then refuses with a fixed text, "I can't help with this request.", and not the usual refusal text. An input block records the step `guardrail-intervened/input`. An output intervention records `guardrail-intervened/output`. A cited, masked answer goes on to the grounding check, and the answer policy keeps that step in the audit record, whether it answers or refuses. An output intervention that blocks the answer carries no citation marker, so the answer policy refuses it before grounding.

| What | Where it lives |
|---|---|
| The guardrail declaration | `InputOutputGuardrail` in `infra/constructs/query-guardrails.ts`; its id is passed as `IO_GUARDRAIL_ID` |
| The masked types | `OUTPUT_PII_ENTITIES` |
| The reasons for the masking | [D-118](../decision-log.md#d-118) and [D-125](../decision-log.md#d-125) |
| The block flag | `guardrailBlocked`, set in `toDraft` in `src/implementations/bedrock/converse-generation.ts` |
| The refusal texts | `GUARDRAIL_BLOCK_TEXT` and `REFUSAL_TEXT`, used in `src/modules/answering/answer-policy.ts` |
| The audit step values | `guardrail-intervened/input` and `guardrail-intervened/output` |

## Where to change what

| I want to… | File | Test that pins it |
|---|---|---|
| Change the model, the temperature or the answer length | CDK context `modelArn`, `generationTemperature`, `generationMaxTokens`; parsers and defaults in `contracts/query-settings.ts` (rows `generationTemperature`, default 0.2, and `generationMaxTokens`, default 800). The tagged model profile copy is declared in `infra/retrieval-stack.ts` (`taggedProfile`). | `tests/model-config.test.ts`, `infra/model-region-check.test.ts`, `tests/silent-limits.test.ts` |
| Change retrieval settings (top-k, the deprecated filter) | `contracts/query-settings.ts` (`QUERY_SETTINGS.numberOfResults`); `src/implementations/s3vectors/hybrid-retrieval.ts` (`hybridRetriever`) | `src/implementations/s3vectors/hybrid-retrieval.test.ts` |
| Add a generation path | A new class that implements `AnswerGeneration`, wired in `src/compose.ts` | `src/implementations/bedrock/answer-generation-fake-contract.test.ts`, `tests/architecture/interface-fake-coverage.architecture.test.ts` |
| Change refusal or grounding rules | `src/modules/answering/answer-policy.ts` (`AnswerPolicy.finalise`) | `src/modules/answering/answer-policy.test.ts`, `tests/architecture/guardrail-version.architecture.test.ts` |
| Add an error or change a status code | `src/core/errors/errors.ts`, then `ERROR_PRESENTATION` in `src/modules/serving/query-handler.ts` | `src/modules/serving/query-handler.test.ts`, `tests/architecture/query-response-contract.architecture.test.ts` |
| Add a response or audit field | `QueryOutcome` in `src/modules/answer-path/answer-path.ts`, then `toResponse` or `toAuditRecord` in `query-handler.ts` | `src/modules/answer-path/answer-path.test.ts`, `src/modules/serving/query-handler.test.ts` |
| Change what an answer shows | `frontend/packages/backstage-plugin-rag/src/chat/answer-view-model.ts` (the chat widget renders it) | `frontend/packages/backstage-plugin-rag/test/chat/answer-view-model.test.ts` |
| Add an AWS resource | `infra/constructs/` | A new or extended test in `tests/architecture/` (rule 9) |
| Add a document source | 1 adapter in `ingestion/core/<source>-scope-adapter.ts` (`list`, `read`), its content module, client and handler; follow `ingestion/AGENTS.md`, "Adding a source". | `ingestion/source-isolation.test.ts`, `tests/architecture/sync-alarms.architecture.test.ts`, `tests/architecture/sync-cadence.architecture.test.ts`, `tests/architecture/sync-machines.architecture.test.ts`, `tests/ingestion-engine-synth.test.ts` |
| Add an API protection mode | `infra/api-protection.ts` (`MODES`), the API entry check in `src/implementations/serving/lambda-handler.ts` (`hasSharedSecret`), the plugin side in `frontend/packages/backstage-plugin-rag-backend/src/router.ts` (`createRouter`). A new mode needs an ADR. | `infra/api-protection.test.ts`, `tests/architecture/query-api.architecture.test.ts` |
| Add a query Lambda setting | 1 row in `contracts/query-settings.ts`; written by `toQueryLambdaEnv`, read by `readQuerySettings` | `tests/architecture/env-contract.architecture.test.ts` |
| Change a sync timeout, retrier, ownership expiry or the schedule | `SYNC_TIMING` and its neighbours in `infra/constructs/sync-timing.ts`; the per-source rate and concurrency settings in `sourceImportSettings` (context `sourceImport.<source>`). Inside the Lambdas: `TIME_MARGIN_MS` (120 s) in `ingestion/core/scope-worker.ts` and `BATCH_SIZE` (25) in `ingestion/core/scope-run.ts`; `CLEANUP_TIME_MARGIN_MS` (60 s) in `ingestion/handlers/cleanup-removed-content.ts` and `CLEANUP_BATCH` (1,000) in `ingestion/core/cleanup-by-prefix.ts` | `infra/constructs/sync-timing.test.ts`, `tests/architecture/sync-cadence.architecture.test.ts`, `infra/constructs/import-batch-steps.test.ts`, `ingestion/core/scope-worker.test.ts`, `ingestion/handlers/cleanup-removed-content.test.ts` |
| Change which personal data the answer masks | `OUTPUT_PII_ENTITIES` in `infra/constructs/query-guardrails.ts`; `ioGuardrailVersionDescription` changes the version description so CloudFormation publishes a new guardrail version | `tests/architecture/guardrail-version.architecture.test.ts` (block "output PII list and its version fingerprint (D-118)") |
| Change how follow-up questions keep their session | `src/modules/serving/session-binding.ts`; `SESSION_HEADER` and `USER_HEADER` in `contracts/http-headers.ts`, read in `src/implementations/serving/lambda-handler.ts`; `src/modules/conversation/conversation.ts` (the window and what is stored), the rewrite in `src/implementations/bedrock/converse-generation.ts` and `TTL_SECONDS` in `src/implementations/dynamo/dynamo-conversation-store.ts`; the client in `frontend/packages/backstage-plugin-rag/src/chat/conversation.ts` | `src/modules/answer-path/answer-path.test.ts`, `src/modules/serving/query-handler.test.ts`, `src/implementations/serving/lambda-handler.test.ts`, `src/modules/conversation/conversation.test.ts`, `src/implementations/bedrock/converse-generation.test.ts`, `src/implementations/dynamo/dynamo-conversation-store.test.ts` |
| Change the configured projects or spaces | `gitlabProjects` and `confluenceSpaces` in `deployment/production.json`, then a redeploy; CDK writes them into the importer package (`allowlistJson`, `bundledFiles` in `infra/constructs/ingestion-function.ts`) | `infra/constructs/importer-lambda.test.ts`, `ingestion/aws/allowlist.test.ts` |
| Add or rename an alarm | 1 of the 9 alarm files in `infra/constructs/` (AGENTS.md, "Alarms"), plus a row in `docs/RUNBOOK.md` | `tests/architecture/alarm-names.architecture.test.ts` |

## Next

The last Start here page is the [glossary](../glossary.md). Developers then read the [domain model](../domain-model.md). The [docs home](../index.md) has every reading path, and the [architecture reference](architecture.md) and [dependencies](dependencies.md) go deeper on the code and its packages.
