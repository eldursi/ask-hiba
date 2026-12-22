# Code tour: a question through the code

In order to show which code does each step of an answer, we follow one question from the employee's browser to the audit record, and we name the functions, classes and constants that do the work, because a name stays correct after a refactor and a line number does not. If a name is not found, search for it and trust the code. The [Code page](code.md) explains this rule.

The sync is not on the path of a question. To see how a page gets into the index, follow the sample document in the [worked example](#from-a-sample-document-to-a-cited-answer) at the end.

To understand more about the terms we use, such as Evidence, the Conversation and a Refusal, see the [glossary](../glossary.md). The Draft, the generated text with its Evidence and its steps, is described in the [domain model](../domain-model.md).

In the code, an interface is a type in `src/modules/interfaces/` that hides which AWS service does the work, and an implementation is a class in `src/implementations/` that does it with a real AWS service, or a fake for tests.

## How a question passes through the code

A question passes through 10 layers, which we follow below in the order of the code. Under each layer, a collapsible box plays the steps of that layer in the question player. To read the exact rule of each check, see the [Answering page](answering.md#the-question-path-end-to-end).

### 1. Browser

The chat widget in Backstage sends the text of the question, and a follow-up also sends the session id of the last answer in a header. When the reply arrives, the answer view-model, the code that makes every display decision for a reply, turns it into what the screen shows, including the index age. When the call fails, the client returns an error result and does not throw.

??? example "Step through the browser"

    <div class="hiba-player" data-player="question" data-steps="ui,reply"></div>

### 2. Backstage backend

The backend plugin forwards the body, adds a SHA-256 hash of the signed-in user, forwards the session id on a follow-up, and adds `x-rag-shared-secret` when configured. It also enforces the Backstage backend per-user and total in-flight limits. To see those values, read [Limits on the question path](question-path-reference.md#limits-on-the-question-path).

When the API gives no answer before the plugin's deadline, the plugin answers 504. When the API is unreachable, it answers 502, and a caller over a limit gets 429.

??? example "Step through the Backstage backend"

    <div class="hiba-player" data-player="question" data-steps="be"></div>

### 3. API Gateway

The API is a public REST API with a stage throttle that returns 429 above its rate. Access protection (`none` or `secret-header`) is enforced at API entry in the query Lambda rather than by an API Gateway authoriser. To read about both modes, see [API protection modes](answering.md#api-protection-modes).

??? example "Step through API Gateway"

    <div class="hiba-player" data-player="question" data-steps="apigw"></div>

### 4. API entry

The API entry Lambda checks the shared secret first when the mode is `secret-header`, and then the browser origin, the content type and the body. A question has a length limit. A wrong secret or origin gets 403, a wrong content type gets 415, and a bad body gets 400.

The API entry Lambda also writes an audit record for a rejected request. If that write fails, the response stays the same.

??? example "Step through the API entry"

    <div class="hiba-player" data-player="question" data-steps="entry"></div>

### 5. Serving

Serving, the module that turns a request into a response, runs the answer path under a deadline and then builds 2 views of one outcome: the HTTP response and the audit record. In mode `secret-header` it also checks the signature of the caller's session id, and signs the returned id for the same user. When a step fails, serving turns the error into an HTTP status: 429 for a limit, 504 for a timeout and 502 for a backend failure or an input the backend rejects.

??? example "Step through serving"

    <div class="hiba-player" data-player="question" data-steps="entry,reply"></div>

### 6. Answer path

Every question takes the same single answer path. The path first runs the freshness check, which reads how old the index is from the DynamoDB system state table, and then the cost guard, which checks whether we have stopped spending for the month or reached the daily question cap (layer 7). It then loads the earlier questions and answers of the Conversation, runs generation and the Answer policy, the single check before an answer is released, and last it records the question and answer.

A stale index still answers and warns. If the read of the index age from the DynamoDB system state table fails, the question is still answered, with an unknown index age, and the error text goes into the audit record.

??? example "Step through the answer path"

    <div class="hiba-player" data-player="question" data-steps="fresh,cost,history,embed,search,llm,policy,judge,save"></div>

### 7. Cost guard

The cost guard checks whether we have stopped spending for the month or reached the daily question cap. It reads the Spend stop item in the DynamoDB system state table with a strongly consistent read, which sees the latest write, and then counts the question in the same table with an update that fails once the daily limit is reached. A question over the daily cap, or any question while the Spend stop is set, gets 429. A question counts also when it ends in a Refusal. The daily question cap is configurable, and the [configuration reference](../deploy/configuration-reference.md) shows where its default is set.

??? example "Step through the cost guard"

    <div class="hiba-player" data-player="question" data-steps="cost"></div>

### 8. Generation

Generation finds the sources and writes the text, and it returns a Draft. The answer path gives it the answered questions of the Conversation, with their answers, and a follow-up is first rewritten into a standalone question.

The hybrid retriever, the code that searches the index, then embeds the question and queries S3 Vectors, the AWS vector storage that holds the index, with vector and keyword search, which returns the top passages. With a reranker configured, the retriever returns more candidates instead, the reranker, an Amazon Bedrock model that orders passages by relevance, keeps the best of them, and those go to the model. After that, the Bedrock `Converse` call, which asks the model to write the answer, runs with a Bedrock guardrail, a filter that screens the question and the reply, applied inside the call.

Generation has one production implementation. When it stops, the result depends on the cause:

- A timeout gives 504.
- An unknown citation marker, no citation marker or a blocked question gives an empty Draft, so the Answer policy refuses.
- Empty model text is a backend error (502).
- A conversation-store fault lets the answer continue without a saved question and answer, and the audit record shows `sessionSaveFailed`.

??? example "Step through generation"

    <div class="hiba-player" data-player="question" data-steps="history,embed,search,llm"></div>

### 9. Answer policy

The Answer policy resolves the citations, runs the Grounding check (the only grounding check in the system), and then runs the Non-answer check, which is on by default. It is the only place that releases an answer. When the sources do not support the answer, the response is 200 with `refused: true`, a Refusal.

??? example "Step through the Answer policy"

    <div class="hiba-player" data-player="question" data-steps="policy,judge"></div>

### 10. Audit

The audit step writes the audit record with its steps and the latency. A question in a conversation adds a hash of the session id, and never the id itself. It also adds a flag when the conversation restarted, and a flag when, in mode `secret-header`, the caller sent a session id that was not signed for it. It can also add a flag when the search fell back from hybrid search to vector search only, a flag for a failed session save, and the error text of a failed read of the index age.

An answered question must have its audit record. Therefore, when the write fails, the response is 502 and the answer is withheld.

??? example "Step through the audit"

    <div class="hiba-player" data-player="question" data-steps="audit"></div>

### The wiring

We wire each interface to its implementation in one file, the only wiring file that names implementations.

### Where each layer lives

| Layer | Code | Names |
|---|---|---|
| 1. Browser | `frontend/packages/backstage-plugin-rag/src/chat/client.ts` `RagClient.query`; `frontend/packages/backstage-plugin-rag/src/chat/conversation.ts` `addTurn`; `frontend/packages/backstage-plugin-rag/src/chat/answer-view-model.ts` `toAnswerView` | The body is `{text}`. The header `x-rag-session-id` carries the `sessionId` of the last answer. |
| 2. Backstage backend | `frontend/packages/backstage-plugin-rag-backend/src/router.ts` `createRouter`; `frontend/packages/backstage-plugin-rag-backend/src/limiter.ts` `createQueryLimiter` | Headers `x-rag-user` and `x-rag-session-id`; the secret is set in `rag.sharedSecret`; the route is `/query`; the timeout is `DEFAULT_TIMEOUT_MS`. |
| 3. API Gateway | `infra/api-protection.ts` `MODES`; `infra/constructs/query-api-construct.ts` `STAGE_THROTTLE_RATE`, `STAGE_THROTTLE_BURST` | Modes `none` (default) and `secret-header` ([ADR-0020](../adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md)); the secret header is `x-rag-shared-secret`. |
| 4. API entry | `src/implementations/serving/entry.ts` `handler`; `src/implementations/serving/lambda-handler.ts` `makeQueryHandler`; `src/modules/serving/query-handler.ts` `MAX_QUERY_CHARS` | |
| 5. Serving | `src/modules/serving/query-handler.ts` `handleQuery`, `toResponse`, `toAuditRecord`, `ERROR_PRESENTATION`; `src/modules/serving/session-binding.ts` `openSession`, `signSession` | |
| 6. Answer path | `src/modules/answer-path/answer-path.ts` `AnswerPath.run`; `src/implementations/dynamo/dynamo-freshness-check.ts` `DynamoFreshnessCheck.readIndex` | |
| 7. Cost guard | `src/implementations/dynamo/dynamo-cost-guard.ts` `DynamoCostGuard.authorizeAnswer` | The Spend stop is the item `pk=spend-stop`; the count is the item `pk=count#<date>`; the cap is the context `dailyCap`. |
| 8. Generation | `src/modules/interfaces/answer-generation.ts` `AnswerGeneration`; `src/implementations/bedrock/converse-generation.ts` `ConverseGeneration`; `src/implementations/s3vectors/hybrid-retrieval.ts` `hybridRetriever`; `src/implementations/dynamo/dynamo-conversation-store.ts` `DynamoConversationStore`; `src/modules/conversation/conversation.ts` (the saved question and answer) | `ConverseGeneration` is the one production implementation; the S3 Vectors call is `QueryVectors`; the passage count is `QUERY_SETTINGS.numberOfResults` in `contracts/query-settings.ts`; the reranker settings are `rerankerModelArn`, `rerankCandidates` and `passagesToModel`. |
| 9. Answer policy | `src/modules/answering/answer-policy.ts` `AnswerPolicy.finalise` | The class is `AnswerPolicy`. |
| 10. Audit | `src/modules/serving/query-handler.ts` `AUDIT_FAILURE_POLICY`; `src/implementations/cloudwatch/cloudwatch-audit-log.ts` `CloudWatchAuditLog.recordQuery` | Fields `sessionHash` (a SHA-256 of the id), `sessionRestarted`, `sessionOwnerMismatch`, `hybridFallback` and `sessionSaveFailed`. |
| Wiring | `src/compose.ts` `createProductionApp` | The rule is rule 3 in [Rules for developers and agents](../agent-rules.md). |

## From a sample document to a cited answer

To see both halves of the system on real data, we follow one real document of the repository through the sync, and then one real question about it through the answer path. The document describes `checkout-api`, a fictional payments service of the sample corpus, which is the set of invented company pages that dev deploys and the Evaluation set use. `checkout-api` is not part of the API of HIBA.

### How the page reaches the index

The page starts with front matter, which is a block of `key: value` lines between 2 `---` lines. It declares a title, 3 identifiers and a date:

```markdown
---
title: checkout-api Service
identifiers: service-repo:payments/checkout-api, route:/api/payments, feature-flag:new_checkout_v2
date: 2024-01-06
---
```

The body below it says, among other things, that `checkout-api` serves the public route `/api/payments` behind the API gateway. The page then goes through these steps:

1. When the page sits in a configured GitLab project, the import workflow first takes the source lock (`lock#gitlab`) in the DynamoDB system state table so only 1 sync writes a source at a time. Inside each project, the scope run reads its S3 state file, writes its owner mark with a conditional ETag write, lists the project, reads the changed documents and writes them in batches. If a worker hits an unsafe failure or times out, the import workflow marks the source lock as draining and waits 960 s for running Lambdas to stop before releasing it, as [Importing and indexing](importing-and-indexing.md#how-importsource-imports-a-source) describes.

    First the importer Lambda's read step removes the front matter and normalises the line endings and trailing whitespace. Then it computes a SHA-256 of the text, a fingerprint that changes whenever the text changes. The importer writes the body only in 3 cases:

    - no stored copy exists;
    - the SHA differs from the stored one;
    - the key is marked for a fresh write.

    The importer checks the metadata file the same way, separately. A metadata file is the JSON file that the Knowledge Base reads to attach attributes, such as the title and the page URL, to every chunk of the document. Then the importer writes the body and, next to it, the metadata file to the Corpus bucket.

    In a dev deploy with no configured project, the scope run does not touch this page. Instead, the AWS CDK deployment, the infrastructure code that builds the stacks, copies the whole sample corpus, with its prepared metadata files, into the Corpus bucket. The prepared files have the same shape as the files the importer writes. They hold a placeholder `commit` and the front-matter date, where a real import writes the commit SHA and the date of the last commit of the file.

    ??? example "Step through the lock and import of the page"

        <div class="hiba-player" data-player="sync" data-steps="lock,child,read,list,write"></div>

2. The importer also writes the identifiers of the page into the metadata file. An identifier is an exact string that names a thing, such as a route or a feature flag. The importer turns each declared `kind:value` pair into `kind#value`, keeps only the 4 known kinds and at most 10 identifiers, and writes them as one string list. For this page, the metadata file holds:

    ```json
    "identifiers": {
      "value": {
        "stringListValue": ["service-repo#payments/checkout-api", "route#/api/payments", "feature-flag#new_checkout_v2"],
        "type": "STRING_LIST"
      }
    }
    ```

    The identifiers are metadata for evaluation drafting, and the answer path does not read them. Hybrid search finds `/api/payments` in the page text. A test uses this exact page.

3. When the import of a source ends, the IndexSource step function, the AWS Step Functions workflow that updates the index, starts one ingestion job for the source and polls it until it ends. An ingestion job is the step where the Bedrock Knowledge Base, the managed service that builds the vector index from the Corpus bucket, reads the bucket and updates the index, and steps 4 and 5 happen inside it.

    ??? example "Step through the start of the ingestion job"

        <div class="hiba-player" data-player="sync" data-steps="send,consume,takeover,job"></div>

4. The Bedrock Knowledge Base cuts the body into chunks, which are the pieces of one document that the index stores. It uses semantic chunking: it splits between sentences where the meaning changes most, with a maximum chunk size, a buffer of sentences on each side to find the breakpoints, and a breakpoint percentile. The repository has no chunking code, and the [chunking ADR](../adr/0021-both-knowledge-base-data-sources-use-semantic-chunking.md) gives the settings.

5. The Knowledge Base then turns each chunk into an embedding, a list of numbers that stands for the meaning of the text, with the configured embedding model, and stores the chunk text, the embedding and the metadata in the S3 Vectors index. The embedding model has no default in code: dev reads it from `cdk.json`, and production from `deployment/production.json`.

    ??? example "Step through the chunks reaching the index"

        <div class="hiba-player" data-player="sync" data-steps="job,vectors"></div>

6. When the job ends, the finalisation Lambda of IndexSource checks the result. Only a job that ends `COMPLETE` with 0 failed documents, after a complete import, makes it record a last complete sync for the source in the DynamoDB system state table, with the time the import captured the source. Every response reports the oldest of these times across the configured sources as the index age, and an unknown age when a record is missing or invalid.

??? example "Step through the last complete sync"

    <div class="hiba-player" data-player="sync" data-steps="commit"></div>

### How the question about the page is answered

The Evaluation set holds the question "what service serves /api/payments?" and expects `services/checkout-api.md` as the source. The answer path runs [layers 6 to 10](#6-answer-path) for it, as for every question, and the [Question path reference](question-path-reference.md#stages-5-to-8-of-the-rag-pipeline) gives the rule and the default count of each step. For this question, retrieval, the generation of the Draft and the Non-answer check, the check that catches a reply saying the docs have no answer, work as follows:

1. The hybrid retriever sends one query to S3 Vectors with a meaning part and a keyword part, so the exact words `/api/payments` in the page text count.
2. The model receives the passages numbered `[1]` to `[k]`, each headed by its title and page edit date, for example `checkout-api Service (last updated: 6 January 2024)`, and writes the answer text with `[n]` markers that point to the passages.
3. A reply such as "the docs do not say" passes grounding but fails the Non-answer check, and becomes a Refusal that shows the model's own reply.

??? example "Step through the search, the draft and the Answer policy"

    <div class="hiba-player" data-player="question" data-steps="search,llm,policy,judge"></div>

### The response for an answer and for a Refusal

In order to show the shape of a response, we give one answer and one Refusal below, with the field names the API returns. The `snippet` is the full passage text, shortened here. Every answer and Refusal also carries `sessionId`, which the chat sends back for a follow-up.

For "what service serves /api/payments?":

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

The sample corpus does not hold company revenue, so the Evaluation set expects a Refusal for "what was Meridian's Q3 revenue in dollars?". When the model writes no citation marker, the Draft is empty, and the Answer policy returns the fixed refusal text with no citations.

For "what was Meridian's Q3 revenue in dollars?":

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
| Source lock and draining | `acquireImport`, `takeOver` and `safeToRecover` in `ingestion/aws/source-lock.ts`; `MarkLockDraining` in `infra/constructs/import-machine.ts`; lock durations and `drainWait` in `infra/constructs/sync-timing.ts` |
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

To inspect any of these files visually with interactive path walkthroughs, open the [Repo explorer](repo-explorer.html). Before changing code in any of these layers, read [When you change something](../when-you-change-something.md) so the matching docs and checks stay in step.
