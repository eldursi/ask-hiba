# Architecture reference

The system follows 4 rules of structure, runs a pipeline of 8 stages, and takes 2 paths at run time, a question and a sync. Developers who change the code need all three. Read the [code tour](code-tour.md) first, because it follows one question through the code, and then come back here for the whole design.

We cite each file by its path and a symbol (a function, class or constant name), not a line number, because a symbol stays correct after a refactor and grep finds it, and each section ends with the exact names in the repository. Where the prose and the code disagree, the code is right. To understand more about the terms we use, such as the Deployer, the Non-answer check and the Eval judge, see the [glossary](../glossary.md). The system is drawn in [Diagrams](diagrams.md), and the [repo explorer](repo-explorer.html) describes every file.

## The shape of the code

The code follows 4 rules of structure, and the tests or the lint check each one.

### Interfaces and implementations

The application code that holds the rules knows nothing about AWS. Instead, it calls AWS through interfaces, which are TypeScript types that name an operation and hide which service does it, and all AWS SDK use stays in the implementations, the code behind each interface. The code has 9 interface files, and every one of them uses only the domain types and the `Result` type. A lint rule and an architecture test together enforce the rule.

An interface to an outside service has 1 production implementation and 1 fake for the tests: `AnswerGeneration`, for example, has `ConverseGeneration` and a fake. We call an interface swappable only when it has 2 production implementations, because a fake does not show that a second service fits, and no interface meets that rule.

A second generation path is one new class and a switch in the wiring file, and `modules/` and `core/` do not change. A replacement of any other interface is one new file plus one line in the wiring file. Operations that can refuse the request return `Result`, and the index age read returns its status and an optional read failure instead. The retriever inside `AnswerGeneration` is a function, not an interface.

| Interface | Method | Production implementation |
|---|---|---|
| `AnswerGeneration` | `generate(question, history)` → `Draft`, the answer text with its evidence and retrieved sources, which generation hands to the Answer policy, the one check every answer passes before the caller sees it (stage 8) | `ConverseGeneration` |
| `CostGuard` | `authorizeAnswer()` → `Result<void, CostGuardError>`: checks the Spend stop, which blocks all answers, and counts 1 question against the daily cap, the limit on questions each day; every fresh attempt uses 1 allowance | `DynamoCostGuard` |
| `FreshnessCheck` | `readIndex()` → the index age and an optional `readError` | `DynamoFreshnessCheck` |
| `Grounding` | `check(question, answerText, evidenceText)` | `GuardrailsGrounding` |
| `NonAnswerCheck` | the yes/no check on a grounded answer | `BedrockNonAnswerCheck` |
| `AuditLog` | `recordQuery(event)`: source IP, time, Question text, outcome, status, error kind | `CloudWatchAuditLog` |
| `Feedback` | stores 1 verdict per answer | `DynamoFeedback` |
| `ConversationStore` | `recent(sessionId)`, `save(sessionId, turns)` | `DynamoConversationStore` |

| What | Exact name |
|---|---|
| The 9 interface files | `src/modules/interfaces/`: `answer-generation.ts`, `retriever.ts`, `cost-guard.ts`, `freshness-check.ts`, `grounding.ts`, `non-answer-check.ts`, `audit-log.ts`, `conversation-store.ts`, `feedback.ts` |
| Domain types and `Result` | `src/core/entities/entities.ts`, `src/core/result/result.ts` |
| AWS SDK use | `src/implementations/**` |
| The 2 checks | ESLint `no-restricted-imports`, `tests/architecture/no-aws-in-core.architecture.test.ts` (AGENTS.md rule 3) |
| Fakes | `src/implementations/fake/`; `FakeAnswerGeneration` |
| Wiring and retriever | `src/compose.ts`; generation in `src/implementations/bedrock/`; `Retriever`, `hybridRetriever` |
| Swappable rule | [ADR-0012](../adr/0012-a-port-is-a-real-seam-only-with-2-production-adapters.md), [D-203](../decision-log.md#d-203) |

### The wiring file

Only one file, the wiring file, names the concrete implementations. It wires the query Lambda and returns the answer path, the audit log and the feedback object, plus the trusted browser origins and, in mode `secret-header`, the shared secret. The same file declares the shape of that object, and it reads the environment through one settings reader, so a missing required variable fails at cold start and names the variable. The tests build their own answer path on fakes, without the Non-answer check, so the main query path runs with no AWS.

The feedback email has no code in `src/`. Instead, an EventBridge Pipe reads the feedback table's stream and sends the email.

| What | Exact name |
|---|---|
| Wiring file | `src/compose.ts`: `createProductionApp(env)` returns `{ answerPath, auditLog, feedback, trustedOrigins }`, plus `sharedSecret` in mode `secret-header`, and declares `ProductionApp` |
| Settings reader | `readQuerySettings` (`contracts/query-settings.ts`) |
| Fake wiring for tests | `createFakeAnswerPath` in `tests/support/fake-answer-path.ts` |
| Feedback Pipe | `FeedbackNotify`, [D-270](../decision-log.md#d-270) |

### How errors are returned

Every interface that can fail returns a `Promise` of a `Result`, and the errors are discriminated unions, so nothing throws across a module boundary. The index age read is the one exception: it returns the index status and an optional read failure, because a failed read still answers. The serving layer maps every error kind, the `kind` value that names each error, to an HTTP status and a message in one table, and the compiler checks that the table lists every kind. As a result, a new error kind is a compile error and not an unexplained 500.

| What | Exact name |
|---|---|
| Error unions | `src/core/errors/errors.ts` (AGENTS.md rule 4) |
| Index age read | `readIndex(): Promise<IndexRead>` in `src/modules/interfaces/freshness-check.ts` |
| HTTP mapping | `ERROR_PRESENTATION` in `src/modules/serving/query-handler.ts`, checked by `satisfies Record<AppError['kind'], ...>` |
| Audit detail for each kind | `auditDetailForError`, which ends in `assertNever` (`src/core/assert.ts`) |

<a id="2-application-stacks-with-a-one-way-dependency"></a>

### The ingestion and retrieval stacks

The system deploys as 2 application stacks: the ingestion stack owns the corpus, and the retrieval stack owns the answers. The retrieval stack imports 5 values from the ingestion stack and nothing else:

1. SystemStateTable, which holds the source records, the source locks, the Spend stop and the counters;
2. the configured-source list;
3. the shared ops topic, the SNS topic that emails the address in `opsAlertEmail`;
4. the vector index ARN, for hybrid search;
5. the embedding model ARN, for hybrid search.

The retrieval stack never reads the Corpus bucket or the importer internals, and ingestion never depends on retrieval.

A third stack serves this docs site. It exists only when the `docsStack` setting is on, and it needs the built `site/` folder. There is no chat UI stack, and every stack deploys to `eu-west-1` and asserts that Region at synth time.

| What | Exact name |
|---|---|
| The 2 stacks | `infra/ingestion-stack.ts` (`RagIngestionStack`), `infra/retrieval-stack.ts` (`RagRetrievalStack`); the 5 values: `RetrievalStackProps` |
| Docs stack | `infra/docs-stack.ts` (`RagDocsStack`), `--context docsStack=true` |
| Region assertion | `infra/app.ts`, `infra/region.ts` `assertEuWest1`, `infra/config.ts` |

### What each folder owns

Each top-level folder owns one part of the system, and the source, ingestion, infrastructure, frontend, evaluation and test folders each have their own `AGENTS.md`. The table names the folders, and the [repo explorer](repo-explorer.html) describes each file in them.

| Folder | What it owns |
|---|---|
| `src/core/` | The domain words and rules with no AWS: `Result`, the entities, the error union, `assertNever`, the passage header line (`passage-header.ts`) and the helper that puts steps in front of a Draft's steps (`prepend-draft-steps.ts`) |
| `src/modules/` | The application: the answer path, the Answer policy, the conversation, the request handlers and the interfaces |
| `src/implementations/` | The AWS code, 1 folder per service (`bedrock`, `s3vectors`, `dynamo`, `cloudwatch`, `serving`, `secrets`), plus `fake` and `test-support` |
| `src/compose.ts` | The wiring file |
| `ingestion/` | The importers: `core/` (sync rules, no AWS), `sources/` (HTTP clients), `aws/` (S3, DynamoDB, Step Functions), `handlers/` (Lambda entry points) |
| `infra/` | The CDK app, the stacks, `constructs/`, and `lambdas/`, which holds the Budget watcher, the opt-in eval runner and the dev source mock |
| `frontend/` | The 2 Backstage plugins, in their own pnpm workspace ([Chat widget](chat-widget.md)) |
| `eval/` | The Evaluation: the evaluation set, the pass marks, the live runner, the offline scorer and the opt-in Eval judge |
| `contracts/` | Values and file formats that 2 or more folders share: JSON files and pure TypeScript modules |
| `tests/` | Tests that span folders: CDK synth tests, architecture tests, script and doc tests. Unit tests sit next to the code they test |
| `scripts/` | The toolchain check, the dev deploy and pre-deploy checks, the production deploy, the quick check, the dev wizard and the repo explorer builder (`scripts/repo-explorer/`); `infra/AGENTS.md` lists the deploy and check scripts |
| `deployment/` | The reviewed production configuration, `production.json`, with no secrets |
| `skills/` | The agent skill `ask-hiba`: it sends 1 question to `POST /query` and returns the cited answer |
| `bruno/` | The Bruno collection that calls the deployed API by hand ([Call the API by hand](../call-the-api-by-hand.md)) |
| `sample-corpus/`, `sample-confluence/` | Invented sample pages for dev and the evaluation cases: a dev deploy copies `sample-corpus/` into the Corpus bucket, and `sample-confluence/` is loaded by hand |
| `presentation/` | The conference talk (a Slidev deck, presented from its HTML) and the Q&A preparation |
| `docs/` | This documentation site; its home is the [docs home](../index.md) |

The query Lambda's implementations use 6 AWS SDK v3 packages, out of the 13 that the root `package.json` declares for the whole repository. The application depends on no RAG framework, because none removes more code than it adds for a path of one call, and the implementations share one narrow client shape, which makes them mockable without a mocking library. To see the packages, read [Languages and dependencies](dependencies.md).

In ingestion, only `aws/` and `handlers/` touch the AWS SDK or the environment, and each handler wires dependencies and nothing else. The cleanup entry point deploys once per source, so a setup with 2 sources runs 7 ingestion Lambdas from 6 entry points. The infrastructure builds each of them with esbuild, bundles the AWS SDK into the asset, and keeps the class names, because the error class names reach Step Functions.

The evaluation set has starter cases over the sample corpus, in 4 categories: plain facts, exact identifiers, answers that combine more than one page, and questions the system must refuse. Their keys are `factual`, `exact-identifier`, `multi-hop` and `refusal`. The live runner is the only runner: it sends each case to a deployed `/query` and scores, per category, Citation recall, whether the answer cites the expected source, and Refusal correctness, whether a question outside the corpus is refused. The offline scorer has no AWS code, and the CI `eval-gate` job runs it. To read about each of these parts, see the evaluation `AGENTS.md` file, and to read about the company set, see [Company evaluation set](../deploy/company-evaluation-set.md).

In dev, a source mock can stand in for GitLab and Confluence: it is one HTTP API and one Lambda with fixed data, plus 2 fake secrets that the importers read in place of the real tokens. It exists only with its context flag and only in dev, and synth refuses it together with enabled sync schedules.

| What | Exact name |
|---|---|
| Lambda export | `src/implementations/serving/entry.ts` `handler` |
| Client shape | `src/implementations/aws-send-client.ts` (`AwsSendClient.send`) |
| No RAG framework | AGENTS.md rule 11 |
| Ingestion bundling | `ingestionFunction` (`infra/constructs/ingestion-function.ts`), `externalModules: []`, `keepNames: true` |
| Importer entry files | `SOURCE_IMPORTS` (`infra/constructs/importer-lambda.ts`) |
| Evaluation | `eval/AGENTS.md`; `eval/evaluation_set.json`, `eval/pass_marks.json`, `eval/live-runner.mjs` (`runLiveEval`), `eval/score-cli.ts`, `eval/scoring.ts`, `eval/agentcore-judges.ts` (`pnpm run eval:score --judge agentcore`), `eval/draft-evaluation-set.ts` (env `DRAFT_MODEL_ARN`); scheduled run `infra/lambdas/eval-runner`, context `evalSchedule` |
| Source mock | `SourceMock` (`infra/constructs/source-mock-construct.ts`, `infra/lambdas/source-mock`), context `sourceMock=true` |

<a id="4-the-rag-pipeline-stage-by-stage"></a>

## The RAG pipeline, stage by stage

The RAG pipeline (retrieval-augmented generation) is what turns a source document into a checked answer, and a document passes 8 stages between its source and an answer. Bedrock manages 3 of them, chunking, embedding and vector storage, and the repository owns the others. The query Lambda runs retrieval and generation itself (stages 5 to 7), which means one embedding call, one S3 Vectors `QueryVectors` call and then `Converse`, and the application owns the Answer policy (stage 8). There is one answer path, with no exact lookup and no `related` link.

<a id="stage-1-ingestion-ours-typescript"></a>

### Stage 1: Ingestion

Every source runs on one shared scope run. A scope is one GitLab project or one Confluence space, and the scope run is the loop that imports one scope: it reads the state file, lists, plans, removes, fetches and writes in batches, and saves the state file. Each source is an adapter, the source-specific code that the scope run calls through 2 operations, `list` and `read`. To see the machines that run the loop, read [the ingestion path](sync-design.md#the-ingestion-path-end-to-end) on the sync design page.

We index only content that every employee can read. Every importer is closed by default: with no configured projects or spaces, the Lambda refuses each invocation, and the sync machines do not exist. The seed corpus loads only in dev, and only while no GitLab project is configured. Production needs at least one configured source and refuses a configuration with none. There is no document-level access control.

The scope run keeps 5 rules:

- The importer writes only changed bytes. It normalises the text (line endings and trailing whitespace), then hashes it, and it never rewrites unchanged bytes, so the Bedrock Knowledge Base, which builds the vector index that questions search, never embeds them again. The state file holds the SHA-256 and the ETag of each object.
- A deleted document loses its object. A key that a finished inventory does not list loses its object and its metadata file, body first. After a GitLab compare, a key goes only on an explicit removal. The data source deletes the vectors of a removed object.
- A listing error stops the call. A project or space that the source cannot list ends its call `failed` with `ListingUnavailable`, before any removal. The state file keeps its documents and records the scope as `unreadable`, so a source outage never deletes the corpus. A state file that does not parse also stops the call.
- The listing asks only for changes. GitLab compares each project's default branch and HEAD SHA with the stored cursor, which takes 2 source calls when nothing changed. It fetches only the paths that the compare reports, and it walks the tree only when it must. Confluence lists pages without bodies and fetches only pages whose version, title or `deprecated` label changed. The parent id is not a change token.
- A document that cannot be indexed is held back. The importer holds back a document with a body that is not UTF-8, or a metadata file that is malformed or over the budget (stage 4). A body has no size cap. The importer keeps any stored older version, marks it `deprecated: true`, and writes one log line for the document. A held-back document does not make the import incomplete, but it makes `partial` true. To see the retry rules, read [The state file of a scope](sync-design.md#the-state-file-of-a-scope).

Next to each document body, the importer writes a metadata file, which holds the Bedrock `metadataAttributes` envelope, and 2 of its keys matter later: `deprecated` is on every indexed document, so the retriever's filter on it is safe, and `modified_at` (epoch seconds) is the freshness signal. The bytes use sorted keys and fixed separators, so identical metadata always gives identical bytes and the hash stays stable. The GitLab importer writes no exact-lookup rows, and it keeps identifier metadata from the front matter for evaluation drafting.

The Corpus bucket has 3 prefixes, and each importer touches only its own prefix and its own state folder:

| Prefix | Contents | Indexed? |
|---|---|---|
| `gitlab/` | Imported Markdown and metadata files | Yes |
| `confluence/` | Rendered page HTML (`.html`) and metadata files | Yes |
| `ingestion-state/<source>/` | 1 state file per project or space: `<URL-encoded scope>.json` | No |

| What | Exact name |
|---|---|
| Scope run | `ingestion/core/scope-run.ts` `runScope` (read its header comment first); state file handling in `ingestion/core/scope-file.ts`; [D-50](../decision-log.md#d-50) |
| Adapters | `ingestion/core/scope-adapter.ts` (`ScopeAdapter`), `gitlab-scope-adapter.ts`, `confluence-scope-adapter.ts`, `gitlab-content.ts`, `confluence-content.ts` |
| Normalising and hash | `ingestion/core/gitlab-content.ts`, `contentSha` (`formats.ts`) |
| Data source deletion | `dataDeletionPolicy: 'DELETE'` in `infra/constructs/s3-vectors-kb-construct.ts` |
| Listing error and state errors | `ListingUnavailable`, `StateCorruptError`; [D-74](../decision-log.md#d-74) |
| GitLab compare | `repository/compare?straight=true` |
| Held-back log line | `RAG_INGEST_HELD_BACK` |
| Metadata file | `<object-key>.metadata.json`; `ingestion/core/metadata.ts` |
| Employee-readable content | [ADR-0010](../adr/0010-the-corpus-holds-only-content-that-every-employee-can-read.md); `ingestion/aws/allowlist.ts`; `assertDeployableProductionConfig` (`infra/deployment-config.ts`) |
| No exact lookup | [ADR-0024](../adr/0024-the-application-keeps-its-data-in-3-dynamodb-tables.md) |
| Key layout | `infra/config.ts` and the importers' content modules; `SOURCE_IMPORTS` |

### Stage 2: Chunking

Bedrock does the chunking, and we configure it, so the repository has no chunking code. Each Knowledge Base data source uses semantic chunking, with the settings that [the chunking decision](../adr/0021-both-knowledge-base-data-sources-use-semantic-chunking.md) gives, and semantic chunking has no overlap setting. Chunking cannot change in place: a change recreates the data source and re-ingests its prefix. A change must also change the data source name suffix, now `-sem`, or the new data source collides with the old name.

| What | Exact name |
|---|---|
| Chunking settings | `SEMANTIC` in `infra/constructs/s3-vectors-kb-construct.ts` |
| Decision | [ADR-0021](../adr/0021-both-knowledge-base-data-sources-use-semantic-chunking.md) |

### Stage 3: Embedding

The embedding model is configuration, with no default in the code. The dev and production configuration files both set Amazon Titan Text Embeddings V2, with 1024 dimensions, and the parser accepts only a foundation-model ARN in eu-west-1. The model cannot change in place: a new model replaces the Knowledge Base and needs a full re-ingest.

Bedrock calls the model under the Knowledge Base service role, which can invoke only that model ARN. The query Lambda embeds only the question, with the same model.

| What | Exact name |
|---|---|
| Setting | context `embeddingModelArn`, read by `S3VectorsKbConstruct`; `cdk.json` for dev (`amazon.titan-embed-text-v2:0`), `deployment/production.json` for production |
| Parser | `parseEmbeddingModelArn` (`infra/config.ts`) |
| Grant | `bedrock:InvokeModel` on the model ARN |
| No in-place change | [D-22](../decision-log.md#d-22) |
| Query-time embedding | `EMBEDDING_MODEL_ARN`, `src/implementations/s3vectors/hybrid-retrieval.ts` |

<a id="stage-4-vector-store"></a>

### Stage 4: Index

The index lives in Amazon S3 Vectors, declared natively: a vector bucket and an index (`float32`, dimension 1024, `cosine`) attach to a classic `VECTOR` Knowledge Base.

A Bedrock Knowledge Base on S3 Vectors allows 1 KB of custom metadata and 35 keys per vector. A metadata file with too many keys fails that document, while a file over 1 KB is skipped with no failure count. Therefore the importer checks first: it holds back a document whose metadata file is over 921 bytes or is not valid JSON, so the byte limit always applies before the 35-key limit. The raw S3 Vectors limit (2048 bytes filterable, 50 keys) is never reached here.

The Knowledge Base writes the chunk body and its own metadata into every vector, and the index declares both of these keys, plus `url`, `title` and `commit`, as non-filterable. Without them the Knowledge Base rejects the chunks: 8 of 10 seed documents failed on the first ingestion [VERIFY: a dev result that no file in the repo records]. This list is fixed when the index is created, and a change replaces the index.

We also make the chunk text full-text (BM25) searchable with the default analyzer, which adds no index and no re-embedding. A custom resource sets this, because the native CloudFormation property fails in eu-west-1 with a 403. Hybrid search needs an `ENHANCED` index, and the production deploy review refuses any other mode.

A classic S3 data source accepts 1 inclusion prefix only, so we use 1 data source per prefix. The Knowledge Base sends its per-document ingestion results to CloudWatch Logs, and a metric filter on the failed count raises an alarm, which catches a job that ends `COMPLETE` while some documents failed to embed. A future Managed Knowledge Base uses the native `Type: MANAGED`, never a custom resource.

| What | Exact name |
|---|---|
| Index | `CfnVectorBucket`, `CfnIndex`, `storageConfiguration.type = 'S3_VECTORS'` in `infra/constructs/s3-vectors-kb-construct.ts` |
| Metadata budget | `checkBudget` (`ingestion/core/metadata.ts`), `METADATA_MAX_BYTES`; [D-25](../decision-log.md#d-25) |
| Non-filterable keys | `nonFilterableMetadataKeys`: `AMAZON_BEDROCK_TEXT`, `AMAZON_BEDROCK_METADATA`, `url`, `title`, `commit` |
| Text search | `AwsCustomResource` `TextSearchConfig` calls `UpdateMetadataConfiguration` on `AMAZON_BEDROCK_TEXT` |
| Index mode check | `pnpm run deploy:review`, `indexModeVerdict` in `scripts/deploy-production.ts` |
| Failed-document metric | `number_of_resources_failed` |
| Managed Knowledge Base | [ADR-0028](../adr/0028-every-knowledge-base-is-a-native-cloudformation-resource.md), AGENTS.md rule 12 |

### Stage 5: Retrieval

Hybrid search is the only retriever, and the generation step calls it. To retrieve passages, we embed the question with the embedding model, then run one S3 Vectors `QueryVectors` call with the question vector and a full-text query on the chunk text, and the 2 rankings are fused with reciprocal rank fusion (RRF). The retriever returns the top `numberOfResults` passages, and with a reranker the wiring asks for the rerank candidates instead (stage 6). Unless the setting turns it off, a filter on `deprecated` drops superseded documents.

A single mapping function turns each vector into a Passage, and it is the only mapping for citations and links. While the full-text field is still `BUILDING`, the retriever runs the same search with vectors only, and the audit record then has `hybridFallback: true`, so the fallback is always recorded. There is no query decomposition.

| What | Exact name |
|---|---|
| Generation interface | `AnswerGeneration.generate(question, history)` |
| Hybrid decision | [D-235](../decision-log.md#d-235) |
| Wiring | `src/compose.ts` wires `hybridRetriever` into `ConverseGeneration` |
| Passages | `src/implementations/s3vectors/hybrid-retrieval.ts` (`hybridRetriever`, `toPassage`); the `Retriever` type in `src/modules/interfaces/retriever.ts` |
| Candidates | `rerankCandidates` |

### Stage 6: Reranking

Reranking runs in a deploy that sets a reranker model and is off without one. No Bedrock reranker exists in `eu-west-1`, so the Rerank call goes to eu-central-1, the only EU Region that has it. Without a reranker, retrieval still fuses keyword and vector rankings (stage 5).

With a reranker, retrieval fetches 100 candidates by default, and Rerank keeps 20 by default, never more than the candidates; without one, retrieval returns 12 by default. The generation step reranks the passages before it calls Converse. A failed or empty Rerank ends the question with a `retrieval/*` error, and a failed Converse call ends it with a `generation/*` error. The audit record lists the passages sent to the model, in prompt order.

The answer prompt shows each passage as `[n] <title> (last updated: <day> <month name> <year>)`. The date is the page edit date (UTC day), and the line has no date when the source has none. Each passage sits inside a `<passage>` tag with a random boundary value per request, so a page cannot close its own passage early. The system prompt tells the model that passages are evidence and not instructions. It also tells the model to name both pages when passages disagree, to prefer the more recently edited one unless the question asks about an earlier time, and not to work out a page's age. The grounding source holds each distinct header and body once, so the check sees what the model saw.

The Rerank action has no resource type, so its grant is on `*`, and the stack writes that grant only when a reranker model is set. The hybrid search grant is separate and covers only the one index ARN.

| What | Exact name |
|---|---|
| Switch | context `rerankerModelArn`; [ADR-0016](../adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md) |
| Counts | `rerankCandidates`, `passagesToModel`, `numberOfResults`; the [configuration reference](../deploy/configuration-reference.md#required-context-keys) gives the defaults |
| Audit list | `retrievedSources` ([D-289](../decision-log.md#d-289)) |
| Passage header | `passageHeader` in `src/core/passage-header.ts`; grounding source in `AnswerPolicy.finalise` |
| Rerank Region | `RERANK_REGION` in `contracts/runtime-constants.ts` |
| Grants | `bedrock:Rerank` on `*`; `s3vectors:QueryVectors` and `s3vectors:GetVectors` on the index ARN; in `infra/constructs/query-api-construct.ts` |

### Stage 7: Generation

The generation step calls Converse on the configured model. Its system prompt numbers the passages `[1]..[k]`, and an unknown marker, or no marker, gives an empty Draft, so the Answer policy refuses. The marker parser reads no marker inside inline or fenced code, and it keeps a bracketed number that names no passage, such as `rows[0]`, as text.

#### Why our code checks citations

No Bedrock feature checks citations on this answer path, so our code does it.

- `RetrieveAndGenerate` returns citations itself, but it offers no hybrid search on S3 Vectors, so we do not use it.
- Converse has its own citations option on a document content block. We do not use it: the passages go to the model as numbered text, so Converse returns plain text. A dev experiment found that native citations add 66 % tokens per question for the same answer quality.
- The Bedrock Guardrails grounding check scores support, but it does not check that a citation number names a retrieved passage.

| What | Exact name |
|---|---|
| Generation | `ConverseGeneration`; marker parser `parseCitationMarkers` ([D-209](../decision-log.md#d-209)) |
| Citation choices | [ADR-0016](../adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md), [D-203](../decision-log.md#d-203), [D-272](../decision-log.md#d-272) |
| Converse citations option | `CitationsConfig`; [Citations API for Claude models](https://aws.amazon.com/about-aws/whats-new/2025/06/citations-api-pdf-claude-models-amazon-bedrock/) |

#### Follow-ups

A follow-up question continues a session, and the session id links the turns. When the API requires the shared secret, the session id is signed with a keyed hash, so only the same signed-in user can use it, while in the default mode the session id is the raw id. The audit record keeps only a hash of the session id, and "New conversation" in the chat drops the id.

The conversation table holds one item per session with the last turns of the conversation window. Each save sets the expiry a fixed time after the turn, and [Personal data and retention](data-flow-inventory.md) gives that time. A read treats an expired, missing or invalid expiry as no history, so the session restarts with a new id, and DynamoDB deletes the item later. The conversation store reads and writes by key only.

A follow-up goes through 4 steps:

1. The answer path opens the conversation before generation.
2. The generation step rewrites the follow-up into a standalone question, for retrieval only. The rewrite runs on the Non-answer check model if one is set, else on the main model. The guardrail and the answer get the original question.
3. The answer path records the turn after the Answer policy. An answered turn stores the answer text and up to 5 of its cited passages, and only the 3 newest answered turns keep passages (the caps are in `turn-caps.ts`, listed in the table). A refusal, a blocked turn or an Answer policy error stores an empty answer and no passages, and an empty answer never goes to the model again. On the next follow-up, the generation step adds up to 5 of the stored passages to the prompt, after this turn's passages. It takes the newest turn first and adds no repeats, and it removes `[n]` markers from earlier answers. The model can cite these passages, and the Answer policy grounds exactly what is cited, so it does not change. `retrievedSources` lists this turn's passages only.
4. A store fault lets the answer continue, either as a new session or as an answer with `sessionSaveFailed` on the audit record.

| What | Exact name |
|---|---|
| Signed session id | mode `secret-header`: the id plus an HMAC; mode `none`: the raw id; audit field `sessionHash` (SHA-256) |
| Table | `ConversationTable` (`RagRetrievalStack`), key `sessionId`, expiry `ttl` (expired when `ttl <= now`); `GetItem`, `PutItem` |
| Store | `DynamoConversationStore`; caps in `src/modules/conversation/turn-caps.ts` ([D-290](../decision-log.md#d-290)) |
| Window setting | `conversationWindowTurns` (1 to 20, [D-273](../decision-log.md#d-273)); expiry rule [D-268](../decision-log.md#d-268) |
| Rewrite model | `NON_ANSWER_CHECK_MODEL_ARN`, else `MODEL_ARN` |
| Retention | [Personal data and retention](data-flow-inventory.md) |

#### Model configuration

The generation model comes from configuration, and the code holds no model ID, the embedding model included. The Deployer sets an `eu.` inference profile, and the stack copies it into a tagged application inference profile, so model spend carries the project cost tag. The query Lambda fails at cold start when its model ARN is missing.

The profile routes across EU Regions, so the query role holds a model grant in each of the 6 EU inference Regions, with a wildcard on model names. The role does not need to read the profile, because invoking a profile needs only the invoke permission, and only the deploy-time Region check reads the profile, with the Deployer's own credentials.

The Non-answer check model defaults to the main model, and the stack copies it into a tagged profile the same way. A model ARN that is already an application inference profile passes through unchanged, with no copy and no tag. The synth check rejects a system inference-profile ARN whose geographic prefix is not `eu`, and it lets other ARN forms pass. An application profile ARN has no prefix, so the deploy tools resolve every profile and refuse a destination Region outside the EU set.

| What | Exact name |
|---|---|
| Setting | context `modelArn` ([D-107](../decision-log.md#d-107)), copied into `MODEL_ARN`; `nonAnswerCheckModelArn` |
| Cost tag | `project=rag-system` |
| Regions | `EU_INFERENCE_REGIONS` (`infra/config.ts`); no `bedrock:GetInferenceProfile` on the role |
| Synth check | `assertEuModelArn` (`infra/config.ts`); grant in `infra/constructs/query-api-construct.ts` |
| AWS reference | [Prerequisites for inference profiles](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-prereq.html): the AWS example policy grants inference with `bedrock:InvokeModel*` on the profile and the foundation models, and lists `GetInferenceProfile` with the profile-management actions |

#### The input-output guardrail

A guardrail is a Bedrock filter that checks text. The answer path sends a second guardrail inside the Converse call, with only the question as guard content and not the passages, and it blocks harmful questions and masks personal data in the answer. To see its filters, their strengths and the masked types, read the [guardrails section of AWS services used](services.md#2-amazon-bedrock-guardrails).

An input block returns an empty Draft that records the block, and the Answer policy then refuses with the guardrail block text. An output intervention, a masked answer, adds an audit step. If that answer has citation markers, it goes on to grounding, and if it has none, the policy refuses.

| What | Exact name |
|---|---|
| Guardrail | `InputOutputGuardrail`, env `IO_GUARDRAIL_ID`, `IO_GUARDRAIL_VERSION`; `OUTPUT_PII_ENTITIES`; [D-118](../decision-log.md#d-118), [D-125](../decision-log.md#d-125) |
| Steps | `guardrail-intervened/input` with `Evidence.guardrailBlocked`; `guardrail-intervened/output`; `no-evidence` |
| Block text | `GUARDRAIL_BLOCK_TEXT` |
| Tier | context `guardrailTier` ([D-291](../decision-log.md#d-291)) |

### Stage 8: Answer policy

The Answer policy is the one check that every answer passes, and the only grounding check. It runs 4 checks in order:

1. It resolves the citations. Internal citations become the citations the caller sees, and dangling references drop. Citations with the same source URI share a number, and without a URI, citations with the same title and text share a number. The answer text shows these numbers.
2. It refuses early, before the grounding call, when the answer is empty or has 0 passages or 0 resolvable citations.
3. It checks grounding by calling Bedrock `ApplyGuardrail`. Contextual grounding needs all 3 inputs, source, query and answer, because the live API rejects a call without the query. Any intervention becomes a refusal. Grounding reads only the first 5,000 characters of the answer, so a longer answer counts as not grounded. The guardrail has one grounding filter that blocks below its threshold. The threshold is a deployment setting with a code default, and calibrating it is outstanding. The evidence text holds each distinct passage once, because a repeated passage costs grounding units again.
4. It runs the optional Non-answer check, a yes/no model check that catches a faithful non-answer: a grounded "I couldn't find this in the docs" that grounding passes. When the check itself fails, the answer continues unchecked, so an outage of the check lets a faithful non-answer through.

A refusal is a `200` with `refused: true` and one of 3 texts. The ordinary refusal text covers grounding refusals and the other refusal paths, and the guardrail block text replaces it when the input guardrail blocks the question. A reply that the Non-answer check judges a non-answer shows the model's own reply, unless that reply equals the guardrail block text, in which case it shows the ordinary refusal text. To read each text, see [Chat messages](chat-messages.md).

| What | Exact name |
|---|---|
| Policy | `AnswerPolicy.finalise(question, answerText, evidence)` in `src/modules/answering/answer-policy.ts` (AGENTS.md rule 5) |
| Citations | `Citation` becomes `ResponseCitation`; numbering [D-264](../decision-log.md#d-264) |
| Grounding | `Grounding.check(question, answerText, evidenceText)`, `GuardrailsGrounding` |
| Grounding guardrail | `AwsCustomResource` `GroundingGuardrail`, name `rag-grounding-guardrail`, `GROUNDING` filter with `action: 'BLOCK'`, Standard tier, EU guardrail profile; `createQueryGuardrails` in `infra/constructs/query-guardrails.ts`; context `groundingThreshold`; [ADR-0008](../adr/0008-every-answer-passes-1-grounding-check-and-a-refusal-is-a-normal-reply.md), [D-291](../decision-log.md#d-291), [D-292](../decision-log.md#d-292), [D-293](../decision-log.md#d-293) |
| Non-answer check | `src/implementations/bedrock/bedrock-non-answer-check.ts`; step `non-answer-check/backend-unavailable`; reply text [D-294](../decision-log.md#d-294) |
| Refusal texts | `REFUSAL_TEXT`, `GUARDRAIL_BLOCK_TEXT` |

<a id="5-runtime-topology-what-runs-where"></a>

## The question and the sync at run time

At run time, every compute unit is a Lambda function, a Step Functions state machine, the Backstage backend plugin (which runs in the host's Node.js backend) or a browser, and there is no container. A laptop deploys dev only, and production deploys only through CI, behind a manual approval that shows the CloudFormation diff. To find every resource with its console name, see [AWS services used](services.md), and to see both paths drawn, open [Diagrams](diagrams.md).

### API protection modes

In order to control who can call the API, we run it in one of 2 protection modes, which a context setting selects, and an unknown mode fails synth. Neither mode has single sign-on or per-user authorisation, and in production the first Owner question in [1. Prepare](../deploy/prepare.md#ask-the-owner-the-questions) picks the mode.

In the default mode, `none`, there is no authentication. Anyone with the API URL can ask questions and, through the answers and citations, read the indexed corpus. So the mode carries a confidentiality risk and a cost risk. We accept the risk only because the corpus holds content that every employee can read. Backstage is the intended route, but nothing enforces it: there is no resource policy and no IP allowlist. The stage throttle, the reserved concurrency and the daily cap limit cost and abuse, but they do not limit who can read. A follow-up session is not bound to a user either, so whoever holds a session id can continue that conversation. Production also runs in mode `none`, because the production deployment file does not set the mode.

In the second mode, `secret-header`, the API accepts only requests that carry the shared secret header, which the Backstage backend plugin sends when its shared secret setting is set. The stack creates the secret, and the query Lambda reads it through the Parameters and Secrets Lambda Extension. The check runs first, before the origin check and the cost guard (the check of the Spend stop and the daily question cap), and a missing or wrong header gets 403 `request/forbidden`. In this mode a follow-up session is bound to the user that the backend plugin names.

The API has no Lambda authorizer in either mode. A rejected request is audited on a best-effort basis, while an answered request needs its audit record (step 10 below).

| What | Exact name |
|---|---|
| Setting | context `apiProtection`; `infra/api-protection.ts` `MODES`; `deployment/production.json` |
| Headers | `x-rag-shared-secret`, `x-rag-user`; backend plugin setting `rag.sharedSecret` |
| Secret | `ProxySecret`; read in `src/implementations/secrets/extension-secret.ts` |
| Session binding | `src/modules/serving/session-binding.ts`, [D-122](../decision-log.md#d-122) |
| Decisions | [ADR-0020](../adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md); corpus content [ADR-0010](../adr/0010-the-corpus-holds-only-content-that-every-employee-can-read.md) |

### The question path, end to end

A question passes 11 steps from the browser to the feedback table, and each step below gives the exact rule of its check. To follow the same path through the code in 10 layers, read the [code tour](code-tour.md). To see it drawn, open [Diagrams](diagrams.md#4-sequence-question-to-answer), and to find the HTTP status and error kind of each rejection, read [What each failure returns](failure-modes.md#what-each-failure-returns).

1. The browser posts the question text, and a follow-up also sends the last answer's session id in a header. The chat client never throws.
2. API Gateway passes the request to the Lambda. In mode `secret-header` the API entry checks the shared secret first. A browser `Origin` that is not in the trusted list is rejected, and a request with no `Origin`, such as one from the Backstage backend, passes.
3. The Lambda entry sends `/feedback` to the feedback handler and everything else to the query handler.
4. The API entry checks the content type: it rejects a type other than `application/json` (with optional parameters, in any letter case). It then decodes the body, which can be base64, and rejects a body that is not a JSON object. The query handler rejects missing text, and text over 4,000 characters. Each rejection goes to the audit log on a best-effort basis as a rejected outcome, so audit pressure cannot turn a 400 into a 500.
5. The query handler makes or echoes a trace id, starts the latency clock and runs the answer path under the request deadline, which the Lambda handler always sets. In mode `secret-header` it opens the caller's signed session id, and a session id signed for another user starts a new session with status 200. In mode `none` the session id goes to generation as it is. An unknown or expired id starts a new session.
6. The answer path, the part of the question path inside the query Lambda after the request checks, runs the same 6 steps for every question, and it never throws. A deadline becomes `answering/timeout`, and an unexpected rejection becomes `serving/unexpected`. The 6 steps are:
    1. the index age read;
    2. the cost guard;
    3. open the conversation;
    4. retrieve and generate;
    5. the Answer policy;
    6. record the turn.
7. The cost guard runs before any lookup or model call. It makes 2 DynamoDB calls, with no transaction: first it reads the Spend stop item with a strongly consistent read, and then it makes one conditional update that adds 1 to the day counter while the counter is under the cap. The read client makes up to 3 attempts, and the update client makes 1; the code retries only a throttled update, at most 2 times, with a random wait. A blocked question gets a 429.

    An allowed question goes on to generation. Generation makes the embedding call, the vector search, the optional Rerank and the model call, with one rewrite call first for a follow-up, and all these calls use the one cap unit of this question. The Budget watcher Lambda, which AWS Budgets starts when the monthly budget is used up, writes the same Spend stop item that the cost guard reads. The budget is filtered to this project. To see how the 3 cost limits work together, read [Cost](cost.md#daily-question-cap-spend-stop-and-monthly-budget).
8. The Answer policy runs the 4 checks of stage 8.
9. The pipeline returns one outcome, and the serving module builds 2 views of it. The response always has `latencyMs` and `traceId`. An answer adds `contextUsagePercent` (cited passages divided by retrieved passages), and a turn in a session adds `sessionId`. The second view is the audit record.
10. The audit record goes to CloudWatch with the outcome, the status, the failure kind, the internal failure message, a trace id and the steps. When they apply, it also records the cited pages, how full the context was, and whether hybrid search or the session save failed, and [Personal data and retention](data-flow-inventory.md) lists the field names. A session turn adds `sessionHash` (a SHA-256 of the session id, never the id), `sessionRestarted` and `sessionOwnerMismatch`. An answer needs its audit record: if the audit write fails, the caller gets the audit error and not the answer, and the API entry then logs a line that an alarm counts.
11. The user can rate the answer with the trace id and an up or down verdict. The verdict goes to the feedback table and never touches retrieval, cost or the answer path. Each thumbs-down write passes the filter of the feedback Pipe through the table stream (batch 1, 2 retries), and the Pipe sends one email per report to the ops topic, with no cap. A record that still fails, or is older than 1 hour, goes to the Pipe's dead-letter queue (14 days).

| Step | Exact name |
|---|---|
| 1 | `frontend/packages/backstage-plugin-rag/src/chat/client.ts`; header `x-rag-session-id` |
| 2 | `TRUSTED_ORIGINS` (context `allowedOrigins`) |
| 3 | `src/implementations/serving/entry.ts`, routing on `event.resource` |
| 4 | `src/implementations/serving/lambda-handler.ts`; `handleQuery`, `MAX_QUERY_CHARS`; `auditRejected` with `outcome: 'rejected'`; [ADR-0020](../adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) |
| 5 | `traceId`, `openSession` |
| 6 | `answerPath.run` in `src/modules/answer-path/answer-path.ts`; the 6 steps in `AnswerPath.steps` |
| 7 | `src/implementations/dynamo/dynamo-cost-guard.ts`; `GetItem` of the Spend stop, `UpdateItem` of the counter; retries with full jitter; generation calls `QueryVectors` and `Converse`; [D-138](../decision-log.md#d-138) |
| 8 | `AnswerPolicy.finalise` |
| 9 | `QueryOutcome`; `toResponse`, `toAuditRecord` |
| 10 | log line `audit-delivery-failed`, alarm `ObservabilityAuditDeliveryFailedAlarm`; policy per request kind `AUDIT_FAILURE_POLICY` (`src/modules/serving/query-handler.ts`) |
| 11 | `POST /feedback`; `FeedbackTable`; Pipe `FeedbackNotify` with filter `verdict = down`; `OpsAlerts`; `FeedbackNotifyDlq`; [D-270](../decision-log.md#d-270) |

### How the answer reports the index age

In order to report the index age, the query Lambda reads SystemStateTable, and each response says when the index was last complete, whether it is late, and whether a source was only partly imported. When the last complete sync is missing, stale or partial, the question still gets an answer with a warning. When the status read fails, the question also gets an answer, with an unknown age, and the audit record holds the raw failure, so the index age never refuses a question.

| Field of `index` | Value | After a failed status read |
|---|---|---|
| `updatedAt` | The oldest last complete sync capture time, or `null` when any source has no readable record | `null` |
| `stale` | True when `updatedAt` is `null` or older than the warning setting `indexWarnAfterHours`, whose default the [configuration reference](../deploy/configuration-reference.md) gives | true |
| `partial` | True when a source has a held-back document or a project or space it could not read | false |

| What | Exact name |
|---|---|
| Index age | `DynamoFreshnessCheck`; context `indexWarnAfterHours`; audit field `indexReadError`; [D-75](../decision-log.md#d-75), [D-74](../decision-log.md#d-74) |
| Index age never refuses | [ADR-0027](../adr/0027-a-stale-or-unreadable-index-still-answers-and-says-so.md) |

### How the sync keeps the index up to date

In order to keep the index in line with the sources, a sync runs twice a day for each source when the schedules are enabled. A schedule starts the import machine, the ImportSource step function, for each source. ImportSource first locks the source with the source lock, a record in the DynamoDB system state table that names the one run allowed to write the source's documents, and then it starts a separate run for each project or space. Each of these runs calls the importer Lambda until its project or space is done, and the importer writes only changed documents, using one state file per project or space to resume after a stop.

After a usable import, ImportSource sends one index request to a queue. Then the index machine, the IndexSource step function, takes over the source lock and runs one Bedrock ingestion job for the source. When a clean job follows a complete import, IndexSource records the last complete sync in the same table and releases the lock. Each source runs on its own, so a GitLab failure does not stop Confluence.

To see every step, the lock expiries and recovery, the state file rules and the limits of the sync, read the [sync design](sync-design.md).

### Limits on the question path

Each hop of a question sets its own limit, and the daily cap applies before retrieval and model calls.

??? example "Limits at each hop of a question"

    ```mermaid
    flowchart TD
      U["Employee in Backstage"] --> B["Backstage backend<br/>1 question in flight per user<br/>10 a minute, burst 5<br/>18 in flight in total<br/>35 s deadline"]
      B --> G["API Gateway stage<br/>3 requests/s, burst 10<br/>29 s integration timeout"]
      G --> L["Query Lambda<br/>20 reserved slots<br/>25 s timeout<br/>text up to 4,000 characters"]
      L --> F["Index age read (DynamoDB)"]
      F --> C["Cost guard (DynamoDB)<br/>daily question cap<br/>Spend stop"]
      C --> R["Embedding, S3 Vectors QueryVectors, Converse"]
      R --> M["Generation model (context modelArn)<br/>dev default Claude Haiku 4.5:<br/>5,000,000 tokens/min<br/>10,000 calls/min"]
      M --> Q["Grounding check (ApplyGuardrail)<br/>106 text units/s"]
      Q --> A["Answer or refusal"]
    ```

The monthly budget is not a step in the request, and it acts later: when the actual spend reaches 100 % of the budget, AWS Budgets starts the Budget watcher Lambda, which sets the Spend stop, and the cost guard then reads it. At 20 slots and about 5 s an answer, the Lambda serves about 3 to 4 questions a second. This figure is calculated, not measured by a load test.

| Hop | Limit | Source |
|---|---|---|
| Backstage backend | 1 in flight per user, 10 a minute, burst 5, 18 in total, 35 s | `frontend/packages/backstage-plugin-rag-backend/src/router.ts` (`MAX_IN_FLIGHT_PER_USER`, `MAX_IN_FLIGHT_TOTAL`, `DEFAULT_TIMEOUT_MS`) |
| API Gateway stage | 3 requests/s, burst 10 | `STAGE_THROTTLE_RATE`, `STAGE_THROTTLE_BURST` (`infra/constructs/query-api-construct.ts`) |
| API Gateway integration | 29 s | API Gateway default ([Amazon API Gateway quotas](https://docs.aws.amazon.com/apigateway/latest/developerguide/limits.html)) |
| Query Lambda | 20 slots, 25 s, 4,000 characters | `QUERY_RESERVED_CONCURRENCY`, `queryTimeout` (`query-api-construct.ts`); `MAX_QUERY_CHARS` (`src/modules/serving/query-handler.ts`) |
| Cost guard | `dailyCap` a UTC day; the guard also reads the Spend stop; values: [1. Prepare](../deploy/prepare.md#fill-the-deployment-file) | `deployment/production.json` |
| AWS Budgets | `monthlyBudgetUsd` a month; AWS Budgets enforces it, and 100 % of actual spend trips the Spend stop | `infra/constructs/cost-control-construct.ts`; `deployment/production.json` |
| Generation model, grounding | The dev default, Claude Haiku 4.5: 5,000,000 tokens a minute and 10,000 calls a minute. Another `modelArn` has its own quotas; read them in Service Quotas before the deploy. Grounding: 106 text units/s. [VERIFY: read live in dev Service Quotas; not checkable from the repo] | AWS quotas |
| Embedding and `QueryVectors` | Titan Text Embeddings V2 on-demand: 6,000 requests and 300,000 tokens a minute, not adjustable (quotas `L-26C560CE`, `L-DE641971`) [VERIFY: read live in dev Service Quotas]. `QueryVectors`: "hundreds" of requests/s per index, no fixed number ([S3 Vectors best practices](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-best-practices.html)) | The only answer path calls both on every question |

<a id="cloudwatch-alarms"></a>

### Alarms

In order to send a notification when something breaks, CloudWatch alarms publish to the ops topic. For each alarm, the [runbook](../RUNBOOK.md) gives its full id, its count, what it means and what to check or do first, and a test checks that every alarm has a row there.

## Extension points

The system can change without a redesign at the interfaces, the query Lambda settings, the sync constructs and the parts that are fixed at creation. To find the test that pins each change, read the fuller table in [When you change something](../when-you-change-something.md#where-to-change-the-code).

### Interfaces

A new implementation of an interface attaches through the wiring file, and [Interfaces and implementations](#interfaces-and-implementations) lists each interface with its method.

### Query Lambda settings

The query Lambda reads every setting through one reader, which lists each variable with its context key, parser and default, and the stack writes them to the Lambda environment from the same list. There are 28 variables: 15 have their own context key, 5 follow from other context, and 8 are fixed by the stack. Missing configuration fails at cold start and the code never guesses it, which is why the model ARN has no default. Every context parser rejects an invalid value and accepts only the documented conversions, such as a number or a boolean given as a string, and an architecture test checks that the Lambda reads no variable that the infrastructure cannot set.

| Kind | Variables (context key) | How to change |
|---|---|---|
| Own context key (15) | `DAILY_CAP` (`dailyCap`), `INDEX_WARN_AFTER_HOURS` (`indexWarnAfterHours`), `CONVERSATION_WINDOW_TURNS` (`conversationWindowTurns`), `TRUSTED_ORIGINS` (`allowedOrigins`), `MODEL_ARN` (`modelArn`), `NON_ANSWER_CHECK_MODEL_ARN` (`nonAnswerCheckModelArn`), `NON_ANSWER_CHECK` (`nonAnswerCheck`), `NUMBER_OF_RESULTS` (`numberOfResults`), `SUPPRESS_DEPRECATED` (`suppressDeprecated`), `RERANK_CANDIDATES` (`rerankCandidates`), `PASSAGES_TO_MODEL` (`passagesToModel`), `GENERATION_TEMPERATURE` (`generationTemperature`), `GENERATION_MAX_TOKENS` (`generationMaxTokens`), `RERANKER_MODEL_ARN` (`rerankerModelArn`), `API_PROTECTION` (`apiProtection`) | A deploy with a context value |
| Follow from other context (5) | `FRESHNESS_REQUIRED_SOURCES` (`gitlabProjects`, `confluenceSpaces`), `GUARDRAIL_VERSION` (`groundingThreshold`), `IO_GUARDRAIL_VERSION` (`guardrailTier`), `API_PROTECTION_SECRET_ARN` (`apiProtection`), `EMBEDDING_MODEL_ARN` (`embeddingModelArn`) | A deploy with a context value |
| Fixed by the stack (8) | `SYSTEM_STATE_TABLE_NAME`, `FEEDBACK_TABLE_NAME`, `CONVERSATION_TABLE_NAME`, `GUARDRAIL_ID`, `IO_GUARDRAIL_ID`, `AUDIT_LOG_GROUP`, `AUDIT_LOG_STREAM`, `VECTOR_INDEX_ARN` | A code change in `infra/` |

At cold start, 15 variables are required: `SYSTEM_STATE_TABLE_NAME`, `DAILY_CAP`, `INDEX_WARN_AFTER_HOURS`, `CONVERSATION_WINDOW_TURNS`, `GUARDRAIL_ID`, `GUARDRAIL_VERSION`, `IO_GUARDRAIL_ID`, `IO_GUARDRAIL_VERSION`, `AUDIT_LOG_GROUP`, `AUDIT_LOG_STREAM`, `FEEDBACK_TABLE_NAME`, `CONVERSATION_TABLE_NAME`, `VECTOR_INDEX_ARN`, `EMBEDDING_MODEL_ARN` and `MODEL_ARN`. Synth runs without `MODEL_ARN`, but a cold start fails. The other 13 are optional: an empty `FRESHNESS_REQUIRED_SOURCES` means no source, `API_PROTECTION` is `none` by default, and `API_PROTECTION_SECRET_ARN` is required in mode `secret-header`.

The `groundingThreshold` and `guardrailTier` context keys have no variable of their own: they change a guardrail, and the stack passes the new guardrail version. The embedding model setting also replaces the Knowledge Base, because the embedding model cannot change in place.

| What | Exact name |
|---|---|
| Settings list | `contracts/query-settings.ts` ([D-104](../decision-log.md#d-104)); `readQuerySettings`, `toQueryLambdaEnv` |
| Context parsers | `parseQueryContext` in `contracts/query-settings.ts`, called by `infra/retrieval-stack.ts`; the shared value parsers (`parseCsv`, `parseBoolean`, `parseOnOff`, `parseOptionalPositiveInteger`, `parseEmbeddingModelArn`) in `infra/config.ts` |
| Env test | `tests/architecture/env-contract.architecture.test.ts` |
| Deploy values | [Configuration reference](../deploy/configuration-reference.md) |

### Sync and sources

Each sync machine takes one entry per source: the index machine takes the source name and its data source id, and the import machine takes the source's import and cleanup Lambdas, its projects or spaces and its settings. A source's fixed facts are one entry in a registry, and a list of indexed prefixes drives data source creation, the Knowledge Base role grants and the seed path.

In ingestion, the core code depends only on interfaces, and no source imports another. Therefore a new source is one scope adapter with the 2 operations `list` and `read`, plus a Lambda entry file that calls the import runner, and the new source joins the sync by sending the same index request as the other sources. A third source still needs more than one array entry, and the "Adding a source" checklist in the ingestion `AGENTS.md` lists every step.

| What | Exact name |
|---|---|
| Machines | `SyncBranch` in `infra/constructs/sync-steps.ts`; `{source, importFn, cleanupFn, projectsOrSpaces, settings}` in `infra/ingestion-stack.ts` |
| Registry and prefixes | `SOURCE_IMPORTS`; `INDEXED_PREFIXES = ['gitlab/', 'confluence/']` in `infra/config.ts` |
| Source isolation | `ingestion/source-isolation.test.ts`; `runImport` |
| Adapter and entry files | `ScopeAdapter` (`ingestion/core/scope-adapter.ts`); entry files in `ingestion/handlers/` |
| Index request | `indexRequest` in `contracts/sync-protocol.contract.json` |
| Checklist | `ingestion/AGENTS.md`, "Adding a source" |
| Docs site | `StaticSiteConstruct` |

### The answer path and fixed points

The answer path has no extension points: every question takes the same steps ([D-212](../decision-log.md#d-212)). A change to any of these replaces a resource: the chunking settings (the data source), the non-filterable metadata keys (the index) and the embedding model (the Knowledge Base). The Region is `eu-west-1`, asserted per stack.
