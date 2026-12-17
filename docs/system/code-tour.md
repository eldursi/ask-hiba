# Code tour: 1 question through the code

This page follows 1 question from the employee's browser to the audit record. Each step explains in plain words what happens, and the tables at the end of each half name the file and the symbol that does the work. A symbol is a function, class or constant name.

We name symbols and not line numbers, because a symbol stays correct after a refactor and a line number does not. The [architecture reference](architecture.md) explains this rule. Therefore, if a symbol is not found, the code moved: search for it and trust the code.

The sync is not on this path. The [worked example](#worked-example-from-a-sample-document-to-a-cited-answer) below follows 1 sample page through it.

Words used below:

- An interface is a type in `src/modules/interfaces/`. The core code calls the interface and does not know which AWS service is behind it.
- An implementation is a class in `src/implementations/` that implements an interface with a real AWS service, or a fake for tests.
- A Draft is the generated text, its Evidence and the retrieved sources, before the answer policy checks it.

## The path, layer by layer

A question passes through 10 layers. Each step below says what the layer does and what happens when it stops, and the table at the end of this section names the code.

### 1. Browser

The chat widget in Backstage sends the text of the question. A follow-up also sends the session id of the last answer in a header. When the reply arrives, the view-model turns it into what the screen shows, including the index age. When the call fails, the client returns an error result and does not throw.

### 2. Backstage backend

The backend plugin forwards the body and adds the identity of the caller. It adds a SHA-256 hash of the user, and it adds the shared secret when one is set. On a query it also forwards the session id, and it applies the per-user and total limits.

When the API gives no answer in 35 s, the plugin answers 504. When the API is unreachable, it answers 502, and a caller over a limit gets 429.

### 3. API Gateway

The API is a public REST API. By default it checks nothing, an owner-accepted choice. In the other mode the Backstage backend plugin sends a shared secret in a header, and the Lambda checks it. The stage allows 3 requests per second with a burst of 10, and it answers 429 above that.

### 4. API entry (the Lambda entry)

The Lambda entry checks the shared secret first when the mode is `secret-header`, then the browser origin, the content type and the body. A question can hold up to 4,000 characters. A rejected request is audited on a best-effort basis.

A wrong secret or origin gets 403, a wrong content type gets 415, and a bad body gets 400.

### 5. Serving

Serving runs the pipeline under a deadline, then builds 2 views of the 1 outcome: the HTTP response and the audit record. In mode `secret-header` it also opens the session id of the caller, which is signed, and signs the returned id for the same user. When a step fails, serving maps each typed error into 429, 504 or 502.

### 6. Answer path

All questions take the same single answer path. It runs a freshness check, then the cost guard, then generation, and last the answer policy.

A stale index still answers and warns. A failed status read answers with an unknown index age and records the raw failure in the audit record.

### 7. Cost guard

The cost guard makes 1 strongly consistent read to check the Spend stop, and then 1 conditional update to count the question. The system state table stores both items. A question over the daily cap, or any question while the Spend stop is set, gets 429. The [configuration reference](../deploy/configuration-reference.md) gives the cap values.

### 8. Generation

Generation finds the sources and writes the text, and it returns a Draft. The answer path gives it the answered turns of the Conversation, and a follow-up is first rewritten into a standalone question.

Then the hybrid retriever embeds the question and queries S3 Vectors with vector and keyword search, which returns the top 12 passages. With a reranker configured, the retriever returns 100 candidates instead, the reranker keeps 20, and those go to the model. After that, `Converse` runs with the input-output guardrail inside the call. The answer path saves the turn after the Answer policy.

Generation has 1 production implementation. When it stops, the result depends on the cause:

- A timeout gives 504.
- An unknown citation marker, no citation marker or a blocked question gives an empty Draft, so the answer policy refuses.
- Empty model text is a backend error (502).
- A conversation-store fault lets the answer continue without a saved turn, and the audit record shows `sessionSaveFailed`.

### 9. Answer policy

The answer policy resolves the citations, runs the 1 grounding check, and then runs the Non-answer check. When the sources do not support the answer, the response is 200 with `refused: true`, a Refusal.

### 10. Audit

The audit step writes the audit record with its steps and the latency. A conversation turn adds a hash of the session id, and never the id itself. It also adds 2 flags for a restarted session and for an owner mismatch. It can also add a flag for a hybrid fallback, a flag for a failed session save and the raw failure of an index age read.

An answered question must have its audit record. Therefore, when the write fails, the response is 502 and the answer is withheld.

### The wiring

The wiring for all of this is in 1 file, and it is the only wiring file that names implementations. The root `AGENTS.md` states this as rule 3.

### Where each layer lives

| Layer | Code | Names |
|---|---|---|
| 1. Browser | `frontend/packages/backstage-plugin-rag/src/chat/client.ts` `RagClient.query`; `frontend/packages/backstage-plugin-rag/src/chat/conversation.ts` `addTurn`; `frontend/packages/backstage-plugin-rag/src/chat/answer-view-model.ts` `toAnswerView` | The body is `{text}`. The header `x-rag-session-id` carries the `sessionId` of the last answer. |
| 2. Backstage backend | `frontend/packages/backstage-plugin-rag-backend/src/router.ts` `createRouter`, `createQueryLimiter` | Headers `x-rag-user` and `x-rag-session-id`; the secret is set in `rag.sharedSecret`; the route is `/query`; the timeout is `DEFAULT_TIMEOUT_MS`. |
| 3. API Gateway | `infra/api-protection.ts` `MODES`; `infra/constructs/query-api-construct.ts` `STAGE_THROTTLE_RATE`, `STAGE_THROTTLE_BURST` | Modes `none` (default) and `secret-header` ([ADR-0020](../adr/0020-api-protection-none-or-secret-header.md)); the secret header is `x-rag-shared-secret`. |
| 4. API entry | `src/implementations/serving/entry.ts` `handler`; `src/implementations/serving/lambda-handler.ts` `makeQueryHandler`; `src/modules/serving/query-handler.ts` `MAX_QUERY_CHARS` | |
| 5. Serving | `src/modules/serving/query-handler.ts` `handleQuery`, `toResponse`, `toAuditRecord`, `ERROR_PRESENTATION`; `src/modules/serving/session-binding.ts` `openSession`, `signSession` | |
| 6. Answer path | `src/modules/answer-path/answer-path.ts` `AnswerPath.run`; `src/implementations/dynamo/dynamo-freshness-check.ts` `DynamoFreshnessCheck.readIndex` | |
| 7. Cost guard | `src/implementations/dynamo/dynamo-cost-guard.ts` `DynamoCostGuard.authorizeAnswer` | The Spend stop is the item `pk=spend-stop`; the count is the item `pk=count#<date>`; the cap is the context `dailyCap`. |
| 8. Generation | `src/modules/interfaces/answer-generation.ts` `AnswerGeneration`; `src/implementations/bedrock/converse-generation.ts` `ConverseGeneration`; `src/implementations/s3vectors/hybrid-retrieval.ts` `hybridRetriever`; `src/implementations/dynamo/dynamo-conversation-store.ts` `DynamoConversationStore`; `src/modules/conversation/conversation.ts` (the saved turn) | `ConverseGeneration` is the 1 production implementation; the S3 Vectors call is `QueryVectors`; the count of 12 is `QUERY_SETTINGS.numberOfResults` in `contracts/query-settings.ts`; the reranker settings are `rerankerModelArn`, `rerankCandidates` (100) and `passagesToModel` (20). |
| 9. Answer policy | `src/modules/answering/answer-policy.ts` `AnswerPolicy.finalise` | The class is `AnswerPolicy`. |
| 10. Audit | `src/modules/serving/query-handler.ts` `AUDIT_FAILURE_POLICY`; `src/implementations/cloudwatch/cloudwatch-audit-log.ts` `CloudWatchAuditLog.recordQuery` | Fields `sessionHash` (a SHA-256 of the id), `sessionRestarted`, `sessionOwnerMismatch`, `hybridFallback` and `sessionSaveFailed`. |
| Wiring | `src/compose.ts` `createProductionApp` | |

## Worked example: from a sample document to a cited answer

This section follows 1 real document of the repository and 1 real question through the code, first through the sync and then through the answer path. The document describes `checkout-api`, a fictional payments service of the sample corpus, which is the set of invented company pages that dev deploys and the Evaluation set use. `checkout-api` is not part of the API of HIBA.

### The sync half: from the page to the index

The page starts with front matter, which is a block of `key: value` lines between 2 `---` lines. It declares a title, 3 identifiers and a date:

```markdown
---
title: checkout-api Service
identifiers: service-repo:payments/checkout-api, route:/api/payments, feature-flag:new_checkout_v2
date: 2024-01-06
---
```

The body below it says, among other things, that `checkout-api` serves the public route `/api/payments` behind the API gateway. The page then takes these steps:

1. Import. When the page sits in a configured GitLab project, the scope run reads it. The scope run is the shared import loop that lists 1 project or space, reads the changed documents and writes them in batches. The importer removes the front matter, normalizes the line endings and trailing whitespace, and then computes a SHA-256 of the text, a fingerprint that changes whenever the text changes. It writes the body only when no stored copy exists, the SHA differs from the stored one, or the key is marked for a fresh write. The metadata file is checked the same way, separately. Then the importer writes the body and, next to it, the metadata file to the Corpus bucket. A metadata file is the JSON file that the Knowledge Base reads to attach attributes, such as the title and the page URL, to every chunk of the document.

   In a dev deploy with no configured project, the scope run does not touch this page. Instead, CDK copies the whole sample corpus, with its prepared metadata files, into the Corpus bucket. The prepared files have the same shape as the files the importer writes. They hold a placeholder `commit` and the front-matter date, where a real import writes the commit SHA and the date of the last commit of the file.

2. Metadata identifiers. An identifier is an exact string that names a thing, such as a route or a feature flag. The importer turns each declared `kind:value` pair into `kind#value`, keeps only the 4 known kinds and at most 10 identifiers, and writes them as 1 string list. For this page, the metadata file holds:

   ```json
   "identifiers": {
     "value": {
       "stringListValue": ["service-repo#payments/checkout-api", "route#/api/payments", "feature-flag#new_checkout_v2"],
       "type": "STRING_LIST"
     }
   }
   ```

   The identifiers serve evaluation drafting, and the answer path does not read them. Hybrid search reads the page text, which contains `/api/payments`. A test uses this exact page.

3. Ingestion job. An ingestion job is the step where the Knowledge Base reads the Corpus bucket and updates the index, and steps 4 and 5 happen inside it. After an import, the IndexSource machine starts 1 job for the source and polls it until it ends.

4. Chunking. The Knowledge Base cuts the body into chunks, which are the pieces of 1 document that the index stores. It uses semantic chunking: it splits between sentences where the meaning changes most, with chunks of at most 512 tokens, a buffer of 1 sentence on each side to find the breakpoints, and a breakpoint at the 95th percentile. The repository has no chunking code.

5. Embedding. The Knowledge Base turns each chunk into an embedding, a list of numbers that stands for the meaning of the text, with the configured embedding model. Then it stores the chunk text, the embedding and the metadata in the S3 Vectors index. The embedding model has no default in code: dev reads it from `cdk.json`, and production from `deployment/production.json`.

6. Finalisation. Only a job that ends `COMPLETE` with 0 failed documents, after a complete import, records a last complete sync for the source, with the time the import captured the source. Every response reports the oldest of these times across the configured sources as the index age, and an unknown age when a record is missing or invalid.

### The question half: from the question to the answer

The Evaluation set holds the question "what service serves /api/payments?" and expects `services/checkout-api.md` as the source. The answer path runs the same steps for it as for every question, in this order.

1. Freshness check. The answer path reads the last complete sync of each source. A stale index still answers, and the response reports the index age. A failed status read answers with an unknown index age and records the raw failure in the audit record.

2. Cost guard. The cost guard checks the Spend stop and counts the question against the daily question cap, before any model call. The question counts also when it ends in a Refusal. The cap default is 40.

3. Retrieval. The answer path opens the Conversation, and then generation retrieves the passages, which are the chunks a search returns for 1 question. Hybrid search embeds the question with the same embedding model and sends 1 query to S3 Vectors with a meaning part and a keyword part, so the exact words `/api/payments` in the page text count. Without a reranker it returns the top 12 passages by default. With a reranker, which is a model that orders passages by relevance to the question, it returns 100 candidates by default and the reranker keeps 20. By default, a filter drops passages of deprecated pages.

4. Draft generation. The model receives the passages numbered `[1]` to `[k]`, each headed by its title and page edit date, for example `checkout-api Service (last updated: 6 January 2024)`. It writes the answer text with `[n]` markers that point to the passages.

5. Citation check. A citation is a link from a part of the answer to the passage that supports it. Generation reads the markers: a marker with no matching passage, or no marker at all, gives an empty Draft. Then the answer policy resolves each citation to its passage, lists each source once, and refuses a Draft with no resolvable citation.

6. Grounding check. Grounding is the check that the cited passages support the answer. The answer policy sends the passages, the question and the answer to the grounding guardrail, and any intervention refuses the answer. The guardrail blocks an answer that scores below the grounding threshold. The code default is 0.7. Production sets 0.6, and a dev deploy gets 0.6 only when it passes `--context groundingThreshold=0.6`.

7. Non-answer check. The non-answer check asks a model whether a grounded reply really answers the question. A reply such as "the docs do not say" passes grounding but fails this check, and becomes a Refusal that shows the model's own reply. When the check itself fails, the answer goes out and the audit record keeps the failure. The check is on by default.

8. Release. Generation checks the citation markers in step 5. The answer policy then resolves the citations, runs the grounding check and the non-answer check, and it is the only place that releases an answer. It puts the renumbered markers back into the text. After it, the answer path records the turn in the Conversation, and serving builds the response and the audit record.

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

### Where each step of the example lives

| Step | Code and names |
|---|---|
| The document | `sample-corpus/services/checkout-api.md`, with its metadata file `sample-corpus/services/checkout-api.md.metadata.json` |
| Import | `runScope` in `ingestion/core/scope-run.ts`; `GitLabScopeAdapter.read` in `ingestion/core/gitlab-scope-adapter.ts`; `cleanMarkdown`, `normalize` and `buildMetadata` in `ingestion/core/gitlab-content.ts`; `contentSha` in `ingestion/core/formats.ts`; the write rule is rule 5 in `ingestion/core/plan.ts`; `documentKey` and `metadataKey` in `ingestion/core/state.ts`. The keys are `gitlab/<project>/services/checkout-api.md` and the same key plus `.metadata.json`. |
| Dev seed | `SeedCorpus` in `infra/ingestion-stack.ts`; the prefix is `gitlab/meridian/handbook/` |
| Metadata identifiers | `parseIdentifiers`, `identifierKey`, `IDENTIFIER_KINDS` and `MAX_METADATA_IDENTIFIERS` in `ingestion/core/gitlab-content.ts`; the test `ingestion/core/metadata-identifiers.test.ts` ("declared identifiers become a string list of exact keys") |
| Ingestion job | `StartIngestionJob` in `infra/constructs/index-machine.ts` |
| Chunking | `chunkingStrategy: 'SEMANTIC'` and `semanticChunkingConfiguration` in `infra/constructs/s3-vectors-kb-construct.ts` |
| Embedding | context `embeddingModelArn` |
| Finalisation | `finalise` and its outcomes `jobFailed`, `documentsFailed` and `importIncomplete` in `ingestion/handlers/finalise-index.ts`; `indexStatus` in `src/implementations/dynamo/dynamo-freshness-check.ts` |
| Freshness check | `AnswerPath.run` in `src/modules/answer-path/answer-path.ts`; `DynamoFreshnessCheck.readIndex` in `src/implementations/dynamo/dynamo-freshness-check.ts` |
| Cost guard | `DynamoCostGuard.authorizeAnswer` in `src/implementations/dynamo/dynamo-cost-guard.ts`; context `dailyCap`, default `DEFAULT_DAILY_CAP` in `contracts/query-settings.ts` |
| Retrieval | `ConverseGeneration.generate` in `src/implementations/bedrock/converse-generation.ts`; `hybridRetriever` in `src/implementations/s3vectors/hybrid-retrieval.ts`; `QUERY_SETTINGS.numberOfResults`, `rerankerModelArn`, `DEFAULT_RERANK_CANDIDATES` and `DEFAULT_PASSAGES_TO_MODEL` in `contracts/query-settings.ts` |
| Draft generation | `ConverseGeneration`; `passageHeader` in `src/core/passage-header.ts` |
| Citation check | `parseCitationMarkers` in `src/implementations/bedrock/converse-generation.ts`; `resolveCitations` in `src/modules/answering/answer-policy.ts` |
| Grounding check | `GuardrailsGrounding` in `src/implementations/bedrock/guardrails-grounding.ts`; context `groundingThreshold` in `contracts/query-settings.ts` |
| Non-answer check | `BedrockNonAnswerCheck` in `src/implementations/bedrock/bedrock-non-answer-check.ts`; context `nonAnswerCheck` |
| Release | `AnswerPolicy.finalise` in `src/modules/answering/answer-policy.ts`; `toResponse` in `src/modules/serving/query-handler.ts` |
| The response | `AnswerBody` and `toResponse` in `src/modules/serving/query-handler.ts`; `ResponseCitation` in `src/core/entities/entities.ts`; `REFUSAL_TEXT` in `src/modules/answering/answer-policy.ts`; the cases `e1` and `r2` in `eval/evaluation_set.json` |

## Next

The last Start here page is the [glossary](../glossary.md). Developers then read the [domain model](../domain-model.md), and [When you change something](../when-you-change-something.md) says where each kind of change goes. The [docs home](../index.md) has every reading path, and the [architecture reference](architecture.md) and [dependencies](dependencies.md) go deeper on the code and its packages.
