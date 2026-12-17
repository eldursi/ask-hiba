# Architecture reference

This page is for developers who change the code. It explains how the system is built and why: the shape of the code, the RAG pipeline stage by stage, the question and the sync at run time, and the points where the system can be extended. Read the [code tour](code-tour.md) first, because it follows 1 question through the code; this page then gives the whole design.

This page is the only description of 2 topics: the [sync design](#the-ingestion-path-end-to-end) and the [API protection modes](#api-protection-modes). It describes the repository, not an AWS account. Each section explains the design in plain words and ends with a table of the exact names. We cite each file by its path and a symbol (a function, class or constant name), not a line number, because a symbol stays correct after a refactor and grep finds it. Where the prose docs and the code disagree, this page reports the code.

Pictures of the system are on [Diagrams](diagrams.md), and the [repo explorer](repo-explorer.html) explains every file.

The page has 4 parts:

1. [The shape of the code](#the-shape-of-the-code): the rules of structure and what each folder owns.
2. [The RAG pipeline, stage by stage](#the-rag-pipeline-stage-by-stage): from the imported page to the checked answer.
3. [The question and the sync at run time](#the-question-and-the-sync-at-run-time): the [question path](#the-question-path-end-to-end), the [sync](#the-ingestion-path-end-to-end), the limits and the alarms.
4. [Extension points](#extension-points): where a new part plugs in.

## The shape of the code

The code follows 4 rules of structure, and the tests or the lint check each one. This section explains them and then names what each top-level folder owns.

### Interfaces and implementations

The application code that holds the rules knows nothing about AWS. It calls AWS through interfaces: TypeScript types that name an operation and hide which service does it. The code has 9 interface files, and every one of them uses only the domain types and the `Result` type. All AWS SDK use stays in the implementations, the code behind each interface. 2 checks enforce the rule: a lint rule and an architecture test.

An interface to an outside service has 1 production implementation and 1 fake for the tests. We call an interface swappable only when it has 2 production implementations, because a fake does not prove that a second service fits. No interface meets that rule today. `AnswerGeneration`, for example, has `ConverseGeneration` and a fake.

A second generation path is 1 new class and a switch in the wiring file, and `modules/` and `core/` do not change. A replacement of any other interface is 1 new file plus 1 line in the wiring file. Operations that can refuse the request return `Result`. The index age read returns its status and an optional read failure instead. The retriever inside `AnswerGeneration` is a function, not an interface.

| Interface | Method | Production implementation |
|---|---|---|
| `AnswerGeneration` | `generate(question, history)` → `Draft` (text, Evidence, retrieved sources) | `ConverseGeneration` |
| `CostGuard` | `authorizeAnswer()` → `Result<void, CostGuardError>`: checks the Spend stop and counts 1 question against the daily cap; every fresh attempt uses 1 allowance | `DynamoCostGuard` |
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
| Swappable rule | [ADR-0012](../adr/0012-split-adapter-rule-boundary-vs-real-seam.md), [D-203](../decision-log.md#d-203) |

### 1 wiring file

Only 1 file names the concrete implementations. It wires the query Lambda and returns the answer path, the audit log and the feedback object, plus the trusted browser origins and, in mode `secret-header`, the shared secret. The same file declares the shape of that object, and it reads the environment through 1 settings reader, so a missing required variable fails at cold start and names the variable. The tests build their own answer path on fakes, without the Non-answer check, so the main query path runs with no AWS.

The feedback email has no code in `src/`. An EventBridge Pipe reads the feedback table's stream and sends it.

| What | Exact name |
|---|---|
| Wiring file | `src/compose.ts`: `createProductionApp(env)` returns `{ answerPath, auditLog, feedback, trustedOrigins }`, plus `sharedSecret` in mode `secret-header`, and declares `ProductionApp` |
| Settings reader | `readQuerySettings` (`contracts/query-settings.ts`) |
| Fake wiring for tests | `createFakeAnswerPath` in `tests/support/fake-answer-path.ts` |
| Feedback Pipe | `FeedbackNotify`, [D-270](../decision-log.md#d-270) |

### Errors are values

Every interface returns a `Promise` of a `Result`, and the errors are discriminated unions, so nothing throws across a module boundary. The serving layer maps the whole union to HTTP status codes and ends with a default arm that the compiler checks. As a result, a new error kind is a compile error and not a silent 500.

| What | Exact name |
|---|---|
| Error unions | `src/core/errors/errors.ts` (AGENTS.md rule 4) |
| HTTP mapping | `ERROR_PRESENTATION` in `src/modules/serving/query-handler.ts` |
| Default arm | `assertNever` (`src/core/assert.ts`) |

### 2 application stacks with a one-way dependency

The system deploys as 2 application stacks. The ingestion stack owns the corpus, and the retrieval stack owns the answers. The retrieval stack imports 5 values from the ingestion stack and nothing else:

1. SystemStateTable, which holds the source records, the source locks, the Spend stop and the counters;
2. the configured-source list;
3. the shared ops topic;
4. the vector index ARN, for hybrid search;
5. the embedding model ARN, for hybrid search.

The retrieval stack never reads the Corpus bucket or the importer internals, and ingestion never depends on retrieval. The query Lambda reads SystemStateTable to report the index age. Each response says when the index was last complete, whether it is late, and whether a source was only partly imported. A missing, stale or partial last complete sync still answers and warns. A failed status read also answers, with an unknown age, and records the raw failure in the audit record, so the index age never refuses a question.

| Field of `index` | Value | After a failed status read |
|---|---|---|
| `updatedAt` | The oldest last complete sync capture time, or `null` when any source has no readable record | `null` |
| `stale` | True when `updatedAt` is `null` or older than the warning setting (default 48 hours) | true |
| `partial` | True when a source has a held-back document or a project or space it could not read | false |

A third stack serves this docs site. It exists only when the docs stack context flag is set, and it needs the built `site/` folder. There is no chat UI stack. Every stack deploys to `eu-west-1` and asserts it at synth time.

| What | Exact name |
|---|---|
| The 2 stacks | `infra/ingestion-stack.ts` (`RagIngestionStack`), `infra/retrieval-stack.ts` (`RagRetrievalStack`); the 5 values: `RetrievalStackProps` |
| Docs stack | `infra/docs-stack.ts` (`RagDocsStack`), `--context docsStack=true` |
| Index age | `DynamoFreshnessCheck`; context `indexWarnAfterHours`; audit field `indexReadError`; [D-75](../decision-log.md#d-75), [D-74](../decision-log.md#d-74) |
| Index age never refuses | [ADR-0027](../adr/0027-a-stale-or-unreadable-index-still-answers-and-says-so.md) |
| Region assertion | `infra/app.ts`, `infra/region.ts` `assertEuWest1`, `infra/config.ts` |

### What each folder owns

Each top-level folder owns 1 part of the system, and `src/`, `ingestion/`, `infra/`, `frontend/`, `eval/` and `tests/` each have their own `AGENTS.md`. The [repo explorer](repo-explorer.html) is the file-by-file inventory, so this table names only the folders.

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

The query Lambda's implementations use 6 AWS SDK v3 packages, out of the 13 that the root `package.json` declares for the whole repository. The application depends on no RAG framework, because none removes more code than it adds for a path of 1 call. The implementations share 1 narrow client shape, which makes them mockable without a mocking library. [Languages and dependencies](dependencies.md) lists the packages.

In ingestion, only `aws/` and `handlers/` touch the AWS SDK or the environment, and each handler wires dependencies and nothing else. The cleanup entry point deploys once per source, so a setup with 2 sources runs 7 ingestion Lambdas from 6 entry points. The infrastructure builds each of them with esbuild, bundles the AWS SDK into the asset, and keeps the class names, because the error class names reach Step Functions.

The evaluation set has starter cases over the sample corpus, in 4 categories: plain facts, exact identifiers, answers that combine more than 1 page, and questions the system must refuse. Their keys are `factual`, `exact-identifier`, `multi-hop` and `refusal`. The live runner is the only runner: it sends each case to a deployed `/query` and scores Citation recall and Refusal correctness per category. The offline scorer has no AWS code, and the CI `eval-gate` job runs it. `eval/AGENTS.md` describes each of these parts, and [Company evaluation set](../deploy/company-evaluation-set.md) describes the company set.

In dev, a source mock can stand in for GitLab and Confluence. It is 1 HTTP API and 1 Lambda with fixed data, plus 2 fake secrets that the importers read in place of the real tokens. It exists only with its context flag, only in dev, and synth refuses it together with enabled sync schedules.

| What | Exact name |
|---|---|
| Lambda export | `src/implementations/serving/entry.ts` `handler` |
| Client shape | `src/implementations/aws-send-client.ts` (`AwsSendClient.send`) |
| No RAG framework | AGENTS.md rule 11 |
| Ingestion bundling | `ingestionFunction` (`infra/constructs/ingestion-function.ts`), `externalModules: []`, `keepNames: true` |
| Importer entry files | `SOURCE_IMPORTS` (`infra/constructs/importer-lambda.ts`) |
| Evaluation | `eval/evaluation_set.json`, `eval/pass_marks.json`, `eval/live-runner.mjs` (`runLiveEval`), `eval/score-cli.ts`, `eval/scoring.ts`, `eval/agentcore-judges.ts` (`pnpm run eval:score --judge agentcore`), `eval/draft-evaluation-set.ts` (env `DRAFT_MODEL_ARN`); scheduled run `infra/lambdas/eval-runner`, context `evalSchedule` |
| Source mock | `SourceMock` (`infra/constructs/source-mock-construct.ts`, `infra/lambdas/source-mock`), context `sourceMock=true` |

<a id="4-the-rag-pipeline-stage-by-stage"></a>

## The RAG pipeline, stage by stage

This section follows 1 document from its source to an answer. Bedrock manages 3 stages: chunking, embedding and vector storage. The repository owns the others. The query Lambda runs retrieval and generation itself (stages 5 to 7), which means 1 embedding call, 1 S3 Vectors `QueryVectors` call and then `Converse`, and the application owns the Answer policy (stage 8). There is 1 answer path, no exact lookup and no `related` link.

<a id="stage-1-ingestion-ours-typescript"></a>

### Stage 1: Ingestion

Every source runs on 1 shared scope run. A scope is 1 GitLab project or 1 Confluence space, and the scope run is the loop that imports 1 scope: it reads the state file, lists, plans, removes, fetches and writes in batches, and saves the state file. Each source is an adapter with 2 operations, `list` and `read`. The machines that run the loop are in [the ingestion path](#the-ingestion-path-end-to-end).

We index only content that every employee can read. Every importer is closed by default: with no configured projects or spaces, the Lambda refuses each invocation, and the sync machines do not exist. The seed corpus loads only in dev, and only while no GitLab project is configured. Production needs at least 1 configured source and refuses a config with none. There is no document-level access control.

The scope run keeps 5 rules:

- The importer writes only changed bytes. It normalizes the text (line endings and trailing whitespace), then hashes it, and it never rewrites unchanged bytes, so the Knowledge Base never embeds them again. The state file holds the SHA-256 and the ETag of each object.
- A deleted document loses its object. A key that a finished inventory does not list loses its object and its metadata file, body first. After a GitLab compare, a key goes only on an explicit removal. The data source deletes the vectors of a removed object.
- A listing error stops the call. A project or space that the source cannot list ends its call `failed` with `ListingUnavailable`, before any removal. The state file keeps its documents and records the scope as `unreadable`, so a source outage never deletes the corpus. A state file that does not parse also stops the call.
- The listing asks only for changes. GitLab compares each project's default branch and HEAD SHA with the stored cursor, which takes 2 source calls when nothing changed. It fetches only the paths that the compare reports, and it walks the tree only when it must. Confluence lists pages without bodies and fetches only pages whose version, title or `deprecated` label changed. The parent id is not a change token.
- A document that cannot be indexed is held back. The importer holds back a document with a body that is not UTF-8, or a metadata file that is malformed or over the budget (stage 4). A body has no size cap. The importer keeps any stored older version, marks it `deprecated: true`, and writes 1 log line for the document. A held-back document does not make the import incomplete, but it makes `partial` true. [The state file of a scope](#the-state-file-of-a-scope) gives the retry rules.

Next to each document body, the importer writes a metadata file, which holds the Bedrock `metadataAttributes` envelope. 2 of its keys matter later. `deprecated` is on every indexed document, so the retriever's filter on it is safe, and `modified_at` (epoch seconds) is the freshness signal. The bytes use sorted keys and fixed separators, so identical metadata always gives identical bytes and the hash stays stable. The GitLab importer writes no exact-lookup rows, and it keeps identifier metadata from the front matter for evaluation drafting.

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
| Normalizing and hash | `ingestion/core/gitlab-content.ts`, `contentSha` (`formats.ts`) |
| Data source deletion | `dataDeletionPolicy: 'DELETE'` in `infra/constructs/s3-vectors-kb-construct.ts` |
| Listing error and state errors | `ListingUnavailable`, `StateCorruptError`; [D-74](../decision-log.md#d-74) |
| GitLab compare | `repository/compare?straight=true` |
| Held-back log line | `RAG_INGEST_HELD_BACK` |
| Metadata file | `<object-key>.metadata.json`; `ingestion/core/metadata.ts` |
| Employee-readable content | [ADR-0010](../adr/0010-index-only-employee-readable-corpus.md); `ingestion/aws/allowlist.ts`; `assertDeployableProductionConfig` (`infra/deployment-config.ts`) |
| No exact lookup | [ADR-0024](../adr/0024-three-dynamodb-tables.md) |
| Key layout | `infra/config.ts` and the importers' content modules; `SOURCE_IMPORTS` |

### Stage 2: Chunking

Bedrock does the chunking, and we configure it, so the repository has no chunking code. Each Knowledge Base data source uses semantic chunking with 512 max tokens, buffer size 1 and breakpoint percentile 95. Semantic chunking has no overlap setting. Chunking cannot change in place: a change recreates the data source and re-ingests its prefix. A change must also change the data source name suffix, now `-sem`, or the new data source collides with the old name.

| What | Exact name |
|---|---|
| Chunking settings | `SEMANTIC` in `infra/constructs/s3-vectors-kb-construct.ts` |
| Decision | [ADR-0021](../adr/0021-semantic-chunking-on-both-kb-data-sources.md) |

### Stage 3: Embedding

The embedding model is configuration, with no default in the code. The dev and production configuration files both set Amazon Titan Text Embeddings V2, with 1024 dimensions, and the parser accepts only a foundation-model ARN in eu-west-1. The model cannot change in place: a new model replaces the Knowledge Base and needs a full re-ingest.

Bedrock calls the model under the Knowledge Base service role, which may invoke that model ARN only. The query Lambda embeds only the question, with the same model.

| What | Exact name |
|---|---|
| Setting | context `embeddingModelArn`, read by `S3VectorsKbConstruct`; `cdk.json` for dev (`amazon.titan-embed-text-v2:0`), `deployment/production.json` for production |
| Parser | `parseEmbeddingModelArn` (`infra/config.ts`) |
| Grant | `bedrock:InvokeModel` on the model ARN |
| No in-place change | [D-22](../decision-log.md#d-22) |
| Query-time embedding | `EMBEDDING_MODEL_ARN`, `src/implementations/s3vectors/hybrid-retrieval.ts` |

<a id="stage-4-vector-store"></a>

### Stage 4: Index

The index lives in Amazon S3 Vectors, declared natively. A vector bucket and an index (`float32`, dimension 1024, `cosine`) attach to a classic `VECTOR` Knowledge Base.

A Bedrock Knowledge Base on S3 Vectors allows 1 KB of custom metadata and 35 keys per vector. A metadata file with too many keys fails that document, while a file over 1 KB is skipped with no failure count. Therefore the importer checks first: it holds back a document whose metadata file is over 921 bytes or is not valid JSON, so the byte limit always binds before the 35-key limit. The raw S3 Vectors limit (2048 bytes filterable, 50 keys) does not bind here.

The Knowledge Base writes the chunk body and its own metadata into every vector. The index declares both of these keys, plus `url`, `title` and `commit`, as non-filterable. Without them the Knowledge Base rejects the chunks: 8 of 10 seed documents failed on the first ingestion [VERIFY: a dev result that no file in the repo records]. This list is fixed when the index is created, and a change replaces the index.

The index makes the chunk text full-text (BM25) searchable with the default analyzer. This adds no index and no re-embedding. 1 custom resource sets it, because the native CloudFormation property fails in eu-west-1 with a 403. Hybrid search needs an `ENHANCED` index, and the production deploy review refuses any other mode.

A classic S3 data source accepts 1 inclusion prefix only, so we use 1 data source per prefix. The Knowledge Base sends its per-document ingestion results to CloudWatch Logs, and a metric filter on the failed count raises an alarm. It catches a job that ends `COMPLETE` while some documents failed to embed. A future Managed Knowledge Base uses the native `Type: MANAGED`, never a custom resource.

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

Hybrid search is the only retriever, and the generation step calls it. To retrieve passages, we embed the question with the embedding model, then run 1 S3 Vectors `QueryVectors` call with the question vector and a full-text query on the chunk text. The 2 rankings fuse with reciprocal rank fusion (RRF). The retriever returns the top `numberOfResults` passages, and with a reranker the wiring asks for the rerank candidates instead (stage 6). Unless the setting turns it off, a filter on `deprecated` drops superseded documents.

1 mapping function turns each vector into a Passage, and it is the only mapping for citations and links. While the full-text field is still `BUILDING`, the retriever runs the same search with vectors only, and the audit record then has `hybridFallback: true`, so the fallback is always recorded. There is no query decomposition.

The answer path, the part of the question path inside the query Lambda after the request checks, runs the same 6 stages for every question:

1. the index age read;
2. the cost guard;
3. open the conversation;
4. retrieve and generate;
5. the Answer policy;
6. record the turn.

| What | Exact name |
|---|---|
| Generation interface | `AnswerGeneration.generate(question, history)` |
| Hybrid decision | [D-235](../decision-log.md#d-235) |
| Wiring | `src/compose.ts` wires `hybridRetriever` into `ConverseGeneration` |
| Passages | `src/implementations/s3vectors/hybrid-retrieval.ts` (`hybridRetriever`, `toPassage`); the `Retriever` type in `src/modules/interfaces/retriever.ts` |
| Candidates | `rerankCandidates` |
| Answer path | `src/modules/answer-path/answer-path.ts` `AnswerPath.run` |

### Stage 6: Reranking

Reranking runs in a deploy that sets a reranker model and is off without one. No Bedrock reranker exists in `eu-west-1`, so the Rerank call goes to eu-central-1, the only EU Region that has it. Without a reranker, retrieval still fuses keyword and vector rankings (stage 5).

With a reranker, retrieval fetches 100 candidates by default, and Rerank keeps 20 by default, never more than the candidates. Without one, retrieval returns 12 by default. The generation step reranks the passages before it calls Converse. A failed or empty Rerank ends the question with a `retrieval/*` error, and a failed Converse call ends it with a `generation/*` error. The audit record lists the passages sent to the model, in prompt order.

The answer prompt shows each passage as `[n] <title> (last updated: <day> <month name> <year>)`. The date is the page edit date (UTC day), and the line has no date when the source has none. Each passage sits inside a `<passage>` tag with a random boundary value per request, so a page cannot close its own passage early. The system prompt tells the model that passages are evidence and not instructions. It also tells the model to name both pages when passages disagree, to prefer the more recently edited one unless the question asks about an earlier time, and not to work out a page's age. The grounding source holds each distinct header and body once, so the check sees what the model saw.

The Rerank action has no resource type, so its grant is on `*`, and the stack writes that grant only when a reranker model is set. The hybrid search grant is separate and covers only the 1 index ARN.

| What | Exact name |
|---|---|
| Switch | context `rerankerModelArn`; [ADR-0016](../adr/0016-two-stacks-on-s3-vectors.md) |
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
- Converse has its own citations option on a document content block. We do not use it: the passages go to the model as numbered text, so Converse returns plain text. A dev spike found that native citations add 66 % tokens per question for the same answer quality.
- The Bedrock Guardrails grounding check scores support. It does not check that a citation number names a retrieved passage.

| What | Exact name |
|---|---|
| Generation | `ConverseGeneration`; marker parser `parseCitationMarkers` ([D-209](../decision-log.md#d-209)) |
| Citation choices | [ADR-0016](../adr/0016-two-stacks-on-s3-vectors.md), [D-203](../decision-log.md#d-203), [D-272](../decision-log.md#d-272) |
| Converse citations option | `CitationsConfig`; [Citations API for Claude models](https://aws.amazon.com/about-aws/whats-new/2025/06/citations-api-pdf-claude-models-amazon-bedrock/) |

#### Follow-ups

A follow-up question continues a session. In mode `secret-header` the session id is signed (the id plus an HMAC), so only the same signed-in user can use it; in mode `none` it is the raw id. The audit record keeps only its SHA-256, and "New conversation" in the chat drops it. The conversation table holds 1 item per session with the last turns of the conversation window. Each save sets the expiry a fixed time after the turn, which [Personal data and retention](data-flow-inventory.md) gives. A read treats an expired, missing or invalid expiry as no history, so the session restarts with a new id, and DynamoDB deletes the item later. The conversation store reads and writes by key only. A follow-up goes through 4 steps:

1. The answer path opens the conversation before generation.
2. The generation step rewrites the follow-up into a standalone question, for retrieval only. The rewrite runs on the Non-answer check model if one is set, else on the main model. The guardrail and the answer get the original question.
3. The answer path records the turn after the Answer policy. An answered turn stores the answer text and its cited passages, capped. A refusal, a blocked turn or an Answer policy error stores an empty answer and no passages, and an empty answer never goes to the model again. On the next follow-up, the generation step adds up to 5 of the stored passages to the prompt after this turn's passages (newest turn first, no repeats) and removes `[n]` markers from earlier answers. The model can cite them, and the Answer policy grounds exactly what is cited, so it does not change. `retrievedSources` lists this turn's passages only.
4. A store fault lets the answer continue, either as a new session or as an answer with `sessionSaveFailed` on the audit record.

| What | Exact name |
|---|---|
| Table | `ConversationTable` (`RagRetrievalStack`), key `sessionId`, expiry `ttl` (expired when `ttl <= now`); `GetItem`, `PutItem` |
| Store | `DynamoConversationStore`; caps in `src/modules/conversation/turn-caps.ts` ([D-290](../decision-log.md#d-290)) |
| Window setting | `conversationWindowTurns` (1 to 20, [D-273](../decision-log.md#d-273)); expiry rule [D-268](../decision-log.md#d-268) |
| Rewrite model | `NON_ANSWER_CHECK_MODEL_ARN`, else `MODEL_ARN` |
| Retention | [Personal data and retention](data-flow-inventory.md) |

#### The model is configuration

The generation model comes from configuration, and the code holds no model ID, the embedding model included. The deployer sets an `eu.` inference profile, and the stack copies it into a tagged application inference profile, so model spend carries the project cost tag. The query Lambda fails at cold start when its model ARN is missing. The profile routes across EU Regions, so the query role holds a model grant in each of the 6 EU inference Regions, with a wildcard on model names. The role does not need to read the profile, because invoking a profile needs only the invoke permission. Only the deploy-time Region check reads the profile, with the deployer's own credentials.

The Non-answer check model defaults to the main model, and the stack copies it into a tagged profile the same way. A model ARN that is already an application inference profile passes through unchanged, with no copy and no tag. The synth check rejects a system inference-profile ARN whose geographic prefix is not `eu`, and it lets other ARN forms pass; an application profile ARN has no prefix, so the deploy tools resolve every profile and refuse a destination Region outside the EU set.

| What | Exact name |
|---|---|
| Setting | context `modelArn` ([D-107](../decision-log.md#d-107)), copied into `MODEL_ARN`; `nonAnswerCheckModelArn` |
| Cost tag | `project=rag-system` |
| Regions | `EU_INFERENCE_REGIONS` (`infra/config.ts`); no `bedrock:GetInferenceProfile` on the role |
| Synth check | `assertEuModelArn` (`infra/config.ts`); grant in `infra/constructs/query-api-construct.ts` |
| AWS reference | [Prerequisites for inference profiles](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-prereq.html): the AWS example policy grants inference with `bedrock:InvokeModel*` on the profile and the foundation models, and lists `GetInferenceProfile` with the profile-management actions |

#### The input-output guardrail

A guardrail is a Bedrock filter that checks text. The answer path sends a second guardrail inside the Converse call, with only the question as guard content and not the passages. It blocks harmful questions and masks personal data in the answer. [AWS services used](services.md#2-amazon-bedrock-guardrails) lists its filters, their strengths and the masked types.

An input block returns an empty Draft that records the block, and the Answer policy then refuses with the guardrail block text. An output intervention, a masked answer, adds an audit step. With citation markers, the answer goes on to grounding; with none, the policy refuses.

| What | Exact name |
|---|---|
| Guardrail | `InputOutputGuardrail`, env `IO_GUARDRAIL_ID`, `IO_GUARDRAIL_VERSION`; `OUTPUT_PII_ENTITIES`; [D-118](../decision-log.md#d-118), [D-125](../decision-log.md#d-125) |
| Steps | `guardrail-intervened/input` with `Evidence.guardrailBlocked`; `guardrail-intervened/output`; `no-evidence` |
| Block text | `GUARDRAIL_BLOCK_TEXT` |
| Tier | context `guardrailTier` ([D-291](../decision-log.md#d-291)) |

### Stage 8: Answer policy

The Answer policy is the 1 check that every answer passes, and the only grounding check. It runs 4 checks in order:

1. Citation resolution. Internal citations become the citations the caller sees, and dangling references drop. Citations with the same source URI share a number, and without a URI, citations with the same title and text share a number. The answer text shows these numbers.
2. Early refusal. An empty answer, 0 passages or 0 resolvable citations refuse before the grounding call.
3. Grounding. The check calls Bedrock `ApplyGuardrail`. Contextual grounding needs all 3 inputs, source, query and answer, because the live API rejects a call without the query. Any intervention becomes a refusal. Grounding reads only the first 5,000 characters of the answer, so a longer answer counts as not grounded. The guardrail has 1 grounding filter that blocks below its threshold. The threshold is a deployment setting with a code default, and it is provisional and not calibrated. The evidence text holds each distinct passage once, because a repeated passage costs grounding units again.
4. Non-answer check. This optional yes/no model check catches a faithful non-answer: a grounded "I couldn't find this in the docs" that grounding passes. When the check itself fails, the answer continues unchecked, so an outage of the check lets a faithful non-answer through.

A refusal is a `200` with `refused: true` and 1 of 3 texts. The ordinary refusal text covers grounding refusals and the other refusal paths. The guardrail block text replaces it when the input guardrail blocks the question. A reply that the Non-answer check judges a non-answer shows the model's own reply, unless that reply equals the guardrail block text, in which case it shows the ordinary refusal text. [Chat messages](chat-messages.md) quotes each text.

| What | Exact name |
|---|---|
| Policy | `AnswerPolicy.finalise(question, answerText, evidence)` in `src/modules/answering/answer-policy.ts` (AGENTS.md rule 5) |
| Citations | `Citation` becomes `ResponseCitation`; numbering [D-264](../decision-log.md#d-264) |
| Grounding | `Grounding.check(question, answerText, evidenceText)`, `GuardrailsGrounding` |
| Grounding guardrail | `AwsCustomResource` `GroundingGuardrail`, name `rag-grounding-guardrail`, `GROUNDING` filter with `action: 'BLOCK'`, Standard tier, EU guardrail profile; `createQueryGuardrails` in `infra/constructs/query-guardrails.ts`; context `groundingThreshold`; [ADR-0008](../adr/0008-grounding-check-and-refusal.md), [D-291](../decision-log.md#d-291), [D-292](../decision-log.md#d-292), [D-293](../decision-log.md#d-293) |
| Non-answer check | `src/implementations/bedrock/bedrock-non-answer-check.ts`; step `non-answer-check/backend-unavailable`; reply text [D-294](../decision-log.md#d-294) |
| Refusal texts | `REFUSAL_TEXT`, `GUARDRAIL_BLOCK_TEXT` |

<a id="5-runtime-topology-what-runs-where"></a>

## The question and the sync at run time

This section tells the 2 stories end to end: 1 question, and 1 sync. Every compute unit is a Lambda function, a Step Functions state machine, the Backstage backend plugin (which runs in the host's Node.js backend) or a browser, and there is no container. A laptop deploys dev only, and production deploys only through CI, behind a manual approval that shows the CloudFormation diff. [AWS services used](services.md) lists every resource with its console name, and [Diagrams](diagrams.md) draws both paths.

### API protection modes

This subsection is the only description of who can call the API. A context setting selects 1 of 2 modes, and an unknown mode fails synth. Neither mode has SSO or per-user authorization. In production, the first Owner question in [1. Prepare](../deploy/prepare.md#ask-the-owner-the-questions) picks the mode.

Mode `none` is the default and an owner-accepted risk. Production also runs in mode `none`, because the production deployment file does not set the mode. In this mode:

- Anyone with the API URL can ask questions, and through the answers and citations that person can read the indexed corpus. This is a confidentiality risk and a cost risk.
- Backstage is the intended route, but nothing enforces it. There is no resource policy and no IP allowlist.
- The stage throttle, the reserved concurrency and the daily cap limit cost and abuse. They do not limit who can read.
- A follow-up session is not bound to a user, so whoever holds a session id can continue that conversation.
- The risk is acceptable only because the corpus holds employee-readable content.

Mode `secret-header` accepts only requests that carry the shared secret header. The Backstage backend plugin sends it when its shared secret setting is set. The stack creates the secret, and the query Lambda reads it through the Parameters and Secrets Lambda Extension. The check runs first, before the origin check and the cost guard, and a missing or wrong header gets 403 `request/forbidden`. In this mode a follow-up session is bound to the user that the backend plugin names.

The API has no Lambda authorizer in either mode. A rejected request is audited on a best-effort basis, while an answered request needs its audit record (step 10 below).

| What | Exact name |
|---|---|
| Setting | context `apiProtection`; `infra/api-protection.ts` `MODES`; `deployment/production.json` |
| Headers | `x-rag-shared-secret`, `x-rag-user`; backend plugin setting `rag.sharedSecret` |
| Secret | `ProxySecret`; read in `src/implementations/secrets/extension-secret.ts` |
| Session binding | `src/modules/serving/session-binding.ts`, [D-122](../decision-log.md#d-122) |
| Decisions | [ADR-0020](../adr/0020-api-protection-none-or-secret-header.md); corpus content [ADR-0010](../adr/0010-index-only-employee-readable-corpus.md) |

### The question path, end to end

This list gives the path in 11 steps, from the browser to the feedback table, with the exact rule of each check. The [code tour](code-tour.md) walks the same path in 10 layers through the code, [Diagrams](diagrams.md#4-sequence-question-to-answer) draws it, and [What each failure returns](failure-modes.md#what-each-failure-returns) gives the HTTP status and error kind of each rejection.

1. The browser posts the question text. A follow-up also sends the last answer's session id in a header. The chat client never throws.
2. API Gateway passes the request to the Lambda. In mode `secret-header` the API entry checks the shared secret first. A browser `Origin` that is not in the trusted list is rejected, and a request with no `Origin`, such as one from the Backstage backend, passes.
3. The Lambda entry sends `/feedback` to the feedback handler and everything else to the query handler.
4. The API entry checks the content type: it rejects a type other than `application/json` (with optional parameters, in any letter case). It then decodes the body, which can be base64, and rejects a body that is not a JSON object. The query handler rejects missing text, and text over 4000 characters. Each rejection goes to the audit log on a best-effort basis as a rejected outcome, so audit pressure cannot turn a 400 into a 500.
5. The query handler makes or echoes a trace id, starts the latency clock and runs the answer path under the request deadline, which the Lambda handler always sets. In mode `secret-header` it opens the caller's signed session id, and a session id signed for another user starts a new session with status 200. In mode `none` the session id goes to generation as it is. An unknown or expired id starts a new session.
6. The answer path runs the 6 steps of stage 5, and it never throws. A deadline becomes `answering/timeout`, and an unexpected rejection becomes `serving/unexpected`.
7. The cost guard runs before any lookup or model call. It makes 2 DynamoDB calls, with no transaction: a strongly consistent read of the Spend stop item through the read client (3 SDK attempts), then 1 conditional update that adds 1 to the day counter while it is under the cap, through a 1-attempt client. The code retries only a throttled update, with full jitter and at most 2 retries. A blocked question gets `429`. An allowed question goes on to generation: the embedding, `QueryVectors`, the optional Rerank, then `Converse`, with 1 rewrite call first for a follow-up. All these calls use the 1 cap unit of this question. The Budget watcher writes the same Spend stop item, so the budget is filtered to this project ([Cost](cost.md#the-3-cost-limits)).
8. The Answer policy runs the 4 checks of stage 8.
9. The pipeline returns 1 outcome, and the serving module builds 2 views of it. The response (version 2) always has `latencyMs` and `traceId`. An answer adds `contextUsagePercent` (cited passages divided by retrieved passages), and a turn in a session adds `sessionId`. The second view is the audit record.
10. The audit record goes to CloudWatch with the outcome, the status, the failure kind, the internal failure message, a trace id and the steps. When they apply, it also records the cited pages, how full the context was, and whether hybrid search or the session save failed. The [personal data page](data-flow-inventory.md) lists the field names. A session turn adds `sessionHash` (a SHA-256 of the session id, never the id), `sessionRestarted` and `sessionOwnerMismatch`. An answer needs its audit record: if the audit write fails, the caller gets the audit error and not the answer. The API entry then logs a line that an alarm counts.
11. The user can rate the answer with the trace id and an up or down verdict. The verdict goes to the feedback table and never touches retrieval, cost or the answer path. Each thumbs-down write passes the filter of the feedback Pipe through the table stream (batch 1, 2 retries), and the Pipe sends 1 email per report to the ops topic, with no cap. A record that still fails, or is older than 1 hour, goes to the Pipe's dead-letter queue (14 days).

| Step | Exact name |
|---|---|
| 1 | `frontend/packages/backstage-plugin-rag/src/chat/client.ts`; header `x-rag-session-id` |
| 2 | `TRUSTED_ORIGINS` (context `allowedOrigins`) |
| 3 | `src/implementations/serving/entry.ts`, routing on `event.resource` |
| 4 | `src/implementations/serving/lambda-handler.ts`; `handleQuery`, `MAX_QUERY_CHARS`; `auditRejected` with `outcome: 'rejected'`; [ADR-0020](../adr/0020-api-protection-none-or-secret-header.md) |
| 5 | `traceId`, `openSession` |
| 6 | `answerPath.run` in `src/modules/answer-path/answer-path.ts` |
| 7 | `src/implementations/dynamo/dynamo-cost-guard.ts`; `GetItem` of the Spend stop, `UpdateItem` of the counter; [D-138](../decision-log.md#d-138) |
| 8 | `AnswerPolicy.finalise` |
| 9 | `QueryOutcome`; `toResponse`, `toAuditRecord` |
| 10 | log line `audit-delivery-failed`, alarm `ObservabilityAuditDeliveryFailedAlarm`; policy per request kind `AUDIT_FAILURE_POLICY` (`src/modules/serving/query-handler.ts`) |
| 11 | `POST /feedback`; `FeedbackTable`; Pipe `FeedbackNotify` with filter `verdict = down`; `OpsAlerts`; `FeedbackNotifyDlq`; [D-270](../decision-log.md#d-270) |

### The ingestion path, end to end

This subsection is the only full description of the sync design. It tells what happens from the schedule to the last complete sync, then how the state file keeps 1 scope safe, then the limits. [Diagrams](diagrams.md#6-sync-machines-state-by-state) draws every state, and [failure modes](failure-modes.md) holds the failure cases and the next-import times.

4 terms carry the story:

- ImportSource is the Step Functions machine that copies 1 source's changed documents into S3. It has 15 states, and the child it starts for each project or space has 5.
- IndexSource is the machine that indexes 1 source in the Knowledge Base and records its last complete sync. It has 10 states.
- The source lock is 1 DynamoDB item per source in SystemStateTable. It names its owner, an import run or an index run, and only the owner writes the source's documents or indexes them.
- An index request is the SQS message that ImportSource sends after a usable import. It has 5 keys.

The console names of the 2 machines contain the construct ids plus generated parts, so we search the console for `ImportSource` and `IndexSource`. The sync parts exist only when at least 1 GitLab project or Confluence space is configured.

| What | Exact name |
|---|---|
| Machines | construct ids `ImportSource` and `IndexSource`, each with a child state machine `Machine` ([D-266](../decision-log.md#d-266)); `infra/constructs/import-machine.ts`, `import-batch-steps.ts`, `index-machine.ts` |
| Source lock | `lock#<source>`; owner `import#<execution name>` or `index#<run name>`; shape in `contracts/source-record.contract.json` |
| Index request keys | `source`, `importId`, `snapshotCapturedAt`, `importComplete`, `partial` (`indexRequest` in `contracts/sync-protocol.contract.json`) |
| Configured sources | context `gitlabProjects`, `confluenceSpaces` (`infra/ingestion-stack.ts`) |
| Design | [ADR-0022](../adr/0022-queue-driven-ingestion-after-each-source-import.md), [D-265](../decision-log.md#d-265) |

#### Step 1: the schedule starts 1 import per source

Each source has its own EventBridge Scheduler schedule, which starts 1 ImportSource execution at 03:00 and 12:00 UTC with the source name as input. The schedules stay disabled until their context setting is `true`. A schedule that cannot start the machine retries 2 times within 1 hour, then puts the event on a dead-letter queue. Each source runs in its own execution, with no step that waits for the other source, so a GitLab failure does not stop Confluence.

| What | Exact name |
|---|---|
| Input | `{"source":"<name>"}` |
| Hours | `SYNC_SCHEDULE_HOURS_UTC` (`infra/constructs/sync-timing.ts`), [D-137](../decision-log.md#d-137) |
| Switch | context `syncSchedulesEnabled` |
| Dead-letter queue | `ScheduleDlq` |

#### Step 2: ImportSource takes the source lock and imports each project or space

1. `SelectSource` picks the source's configuration, which is fixed at synth time. An unknown source fails here.
2. `AcquireImport` calls the acceptance Lambda. It takes the source lock for this execution, with an expiry 45,000 s after the execution start. When another run holds the lock, the execution ends at `Skipped`, with no email. A previous execution that is still running also causes a skip. Recovery of a lock whose holder ended is in step 6.
3. `ImportProjectsOrSpaces` is a Distributed Map, a Step Functions state that runs 1 child execution per item. It starts 1 Standard child execution per project or space. A per-source concurrency setting caps how many children run at once.
4. Each child calls the importer Lambda until it gets a final result. The importer returns 1 of 4 results:
   - `more`: the call stopped at its time margin, so the child calls again;
   - `retry` with a wait in seconds: the source asked for a pause, so the child waits, then calls again;
   - `complete` with `partial`: the project or space is done, and `partial` is true when a document is held back;
   - `failed` with `ListingUnavailable` (the listing failed) or `DocumentReadFailed` (a listed document was unread).

   Any other result, or an importer error, ends the child as `unsafe`, because the call can still be writing. A child never fails. Only a Lambda throttle is retried (6 times, 30 s doubling, at most 300 s), because a refused call never ran.
5. `ImportSafe?` checks the results first. Any child that returned `unsafe` sends the run to the failure path, and cleanup does not run. [Failure modes](failure-modes.md#how-1-source-run-ends) says how each run ends.
6. `CleanupRemovedContent` calls the source's cleanup Lambda. It lists the source's state folder, finds the scopes that left the allowlist, and deletes each scope's documents by prefix and then its state file, under an owner mark. It returns `done` or `more`, plus the number of removed scopes that it deferred because another call holds a live owner mark on them. The machine calls it again while it returns `more`. A `done` with a deferred scope takes the failure path with the error `CleanupDeferred`: removed content can still be in the corpus, so no index request goes out, and the next scheduled import cleans the scope.
7. `ImportResult?` routes on the results. A usable import goes to `SendIndexRequest`, which puts 1 index request on the queue, and `RequestSent` ends the execution. The source lock stays held for IndexSource.

The index request sets 2 flags. `importComplete` is true when every child returned `complete` or `ListingUnavailable`, and 1 `DocumentReadFailed` child makes it false. `partial` is true when any child was `complete` with `partial: true`, or any child was `ListingUnavailable`. The request goes out even when nothing changed, so the next run repairs a failed indexing job. The importers never start a job: IndexSource does.

An import is unsafe in 4 cases: a child answered `unsafe`, cleanup ended with deferred scopes, a Map Run failed, or cleanup returned an error. An unsafe import marks the lock as draining, waits 960 s (the drain), releases the lock, sends 1 email and ends in `ImportFailed`. Any other failure releases at once. If the draining mark itself fails, the execution does not drain or release: it sends an email and keeps the lock until the expiry plus the drain.

| What | Exact name |
|---|---|
| Acceptance Lambda | action `acquireImport`; `acquireImport` in `ingestion/aws/source-lock.ts`; skipped states `RUNNING`, `PENDING_REDRIVE` |
| Concurrency | `sourceImport.<source>.concurrency` |
| Child states | `ImportBatch`, `ImportComplete?`, `WaitForRetryAfter` (`retryAfterSeconds`), `ReturnImportResult`, `ReturnUnsafeWrites` |
| Throttle retry | `Lambda.TooManyRequestsException` |
| Cleanup | `ingestion/core/cleanup-by-prefix.ts`; result field `deferred` |
| Failure states | `MarkDraining`, `DrainBeforeRelease`, `Release`, `NotifyFailure`, `ImportFailed` |

#### Step 3: how a project or space resumes after a stop

1 importer call has 900 s, and a large project or space needs many calls. The rules below let each call continue where the last one stopped. [The state file of a scope](#the-state-file-of-a-scope) gives the full rules of the state file.

1. Each project or space has 1 state file in S3, and every write to it is conditional on the ETag of the previous write.
2. The call first checks the event and the source lock: the owner, the expiry and the draining flag. It checks the lock again before every batch, and a call that lost the lock writes nothing more.
3. The call reads the state file. If nothing is left to do (for GitLab, the head equals the stored cursor), it returns `complete` with 0 writes. A live owner mark of another call refuses the new call, and the child ends `unsafe`.
4. A call with in-flight keys, or with documents to fetch or remove, takes the owner mark in the state file before it writes them. A call that only saves a listing or moves the cursor writes the state file once, with no owner mark, on the same ETag condition. The owner mark write also moves the keys that an earlier dead call left in flight into a refetch list, and logs a recovery event. It deletes nothing.
5. The call lists the changes, or resumes the listing that a paused call saved in the state file. It plans with pure rules, removes the gone documents, then fetches and writes the rest in batches of 25 documents. Before each batch the state file names the batch's keys as in flight, and after the batch it records the new versions, SHA-256 values and ETags. As a result, a stop loses at most 25 documents of work.
6. It stops between documents when less than 120 s of the call is left, saves the listing, clears the owner mark and returns `more`.
7. The cursor moves only when no document of the scope is unread or pending. At the end of every normal call the owner mark is cleared.

A call that times out or crashes does not resume inside the same run. The child ends `unsafe`, so the whole source run fails. The next run's call finds the expired owner mark, treats the in-flight keys as keys to refetch, and continues from the last saved state.

| What | Exact name |
|---|---|
| Worker | `ingestion/core/scope-worker.ts`; `scope-run.ts` `runScope`; planner `ingestion/core/plan.ts` |
| Lost lock, owned scope | `LockLost`, `ScopeOwned` |
| Batch and margin | `BATCH_SIZE` (25), `TIME_MARGIN_MS` (120 s), both in `contracts/runtime-constants.ts` |
| Recovery | `inFlight`, `refetch`, `RAG_INGEST_RECOVERED` |

#### Step 4: the queue hands the request to IndexSource

The index request goes to 1 shared SQS Standard queue (visibility 180 s). A consumer Lambda reads it with batch 1 and starts 1 IndexSource run named after the source and the import id, or a hash when the name is over 80 characters. A duplicate message with the same input starts nothing new, while the same name with another input fails the message. After 5 failed receives the message goes to the queue's dead-letter queue. SQS delivery within 30 minutes is not guaranteed, so a late request can fail, and then the next schedule imports again.

| What | Exact name |
|---|---|
| Consumer | `ingestion/handlers/index-consumer.ts`; run name `<source>-<importId>` |
| Dead-letter queue | `IndexSourceDlq` |

#### Step 5: IndexSource indexes the source and commits the last complete sync

1. `AcceptIndexRequest` (the acceptance Lambda) is the only trust boundary of the index run, and it checks the request. It moves the source lock from the import owner to this run, with an expiry 86,400 s after the run start. An expired import lock that nobody reclaimed can still hand over. The move fails when another owner holds the lock, or when no lock exists, and a rejected request never takes a free or expired lock from another owner.
2. `StartIngestionJob` starts 1 Knowledge Base ingestion job for the source's data source. Its client token is the SHA-256 of the run name, so a retry cannot start a second paid job while the first runs. The same token did start a new job after the first one completed, so the token is not a way to find an earlier job. A refusal that proves no job started (a conflict, a quota refusal or a throttle) is retried 3 times, 300 s apart. A busy Knowledge Base refuses a second job with a conflict (HTTP 409). Any other error goes to `FinaliseResult`, and an uncertain start is not repeated: the next schedule inspects Bedrock.
3. `RecordIndexJob` writes the job id to the source lock, only while this run owns it. Any error except a throttle on that write sends an email and keeps the lock.
4. `WaitJob` and `GetJob` poll the job every 60 s. A transient read error (a timeout, a server error or a throttle) waits for the next poll. There is no poll limit; the 24-hour timeout is the bound.
5. `FinaliseResult` decides the result when the job ends:
   - A clean job after a complete import commits. 1 DynamoDB transaction writes the source item (the last complete sync, with the `partial` flag) and deletes the lock. Then it publishes the freshness metric, on a best-effort basis. A failed publish logs a line, returns success with the metric marked unpublished, and changes nothing else: it cannot start a job, reverse the commit or restore the lock.
   - When a newer import is already recorded, the run releases the lock (`superseded`).
   - A clean job after an incomplete import releases the lock (`importIncomplete`), and the last complete sync does not move.
   - Other outcomes release or keep the lock and send an email ([failure modes](failure-modes.md#how-1-source-run-ends)). A rejected request never releases another owner's lock.
6. `Done` ends a successful run: `indexed`, `superseded` or `importIncomplete`. Every other ending sends 1 email, "RAG sync: index failed", and ends in the Fail state with the error `IndexFailed`.

| What | Exact name |
|---|---|
| Lock move | `takeOver` in `ingestion/aws/source-lock.ts`; `LockLost` |
| Start retries | `ConflictException`, `ServiceQuotaExceededException`, `ThrottlingException`; `INDEX_CAPACITY_RETRY` (`infra/constructs/sync-timing.ts`); `ClientToken` |
| Job id | `indexJobId` |
| Finaliser | `ingestion/handlers/finalise-index.ts`; Lambda id `FinaliseFn` |
| Metric | `LastCompleteSyncUpdated`; on failure `RAG_SYNC_METRIC_FAILED` and `metricPublished: false` |

#### Step 6: the source lock and recovery

Without a lock, 2 runs could both import before either started an ingestion job, and they would race on S3 and the state files. Because the importer writes a document and then its metadata file, no job may read a source while it imports. Therefore each source has 1 source lock, and the system has no global lock; Bedrock enforces its own limit of 1 job. `AcquireImport` takes the lock before the first write, and IndexSource takes it over and deletes it at the end, so 1 hold lasts from the start of the import to the index commit or release. The lock code writes the source item and the lock, and so do 3 native states: `MarkDraining`, `Release` and `RecordIndexJob`.

The lock has a fixed expiry that nothing renews. There is no job search, deadline, round cap or busy answer.

- An import lock expires 45,000 s after the execution start: the 12-hour timeout plus 30 minutes for the queue hand-off.
- An index lock expires 86,400 s after the IndexSource start: the 24-hour timeout.

An expired lock does not prove that a Bedrock job stopped, so `AcquireImport` recovers a lock only when its holder execution ended and recovery is safe:

- An index holder. The acceptance Lambda reads its recorded job once. If no job is recorded, or the read answers that the job does not exist, it lists the active jobs of that source's data source once, completely. A running job, or another failed read, skips the run. Otherwise the new run takes the lock at once, and the 24-hour expiry is not needed.
- An import holder. The new run takes the lock only after the expiry plus the 960 s drain, or after the end of its draining.
- The read of an execution's status is eventually consistent. So an execution that does not exist counts as an ended holder only after the lock's expiry.

Recovery is 1 conditional write that names the exact lock it inspected, so a concurrent recovery or hand-off wins the race. No step stops a job or an execution. The owner accepts 1 risk here: after a takeover, Bedrock can show an earlier job, and that job can overlap later import writes. Workers check the owner, the expiry and the draining flag before each write. A lock read cannot fence a later S3 write, so these checks do not depend on Bedrock visibility.

The acceptance Lambda gets 1 extra IAM policy, which allows it to read the status of the 2 machines' executions and nothing more. It is a separate policy, because a statement in the Lambda's default policy would create a CloudFormation dependency cycle.

| What | Exact name |
|---|---|
| Lock code | `ingestion/aws/source-lock.ts` (`acquireImport`, `takeOver`, `commit`, `release`, `safeToRecover`) |
| Expiries | `IMPORT_LOCK`, `INDEX_LOCK` in `infra/constructs/sync-timing.ts` |
| Bedrock reads | `GetIngestionJob`, `ResourceNotFoundException`, `ListIngestionJobs` (`ingestion/aws/inspection.ts`) |
| Execution status | `DescribeExecution`, `ExecutionDoesNotExist` |
| Draining field | `drainUntil` |
| IAM policy | `IndexSourceOwnershipInspection` (`states:DescribeExecution`) |

### The state file of a scope

This subsection holds the rules of the state file, which lets the importer write only changed content, delete removed documents, survive a crash, and keep 2 calls from writing the same scope. The Lambdas run in parallel and can stop at any point, so a call can die between writing the body of a document and writing its metadata file. The design keeps 1 object per scope, fenced by 1 chain of ETags (the identifier S3 gives each stored version of an object), and lets indexing continue after a crash.

#### Why a half-written pair is safe to index

The write order relies on how the Knowledge Base treats a body and a metadata file that do not match. A check on the dev Knowledge Base ran 7 cases with 1 ingestion job each, and all 5 premises held:

| Premise | Result |
|---|---|
| A metadata-only change applies `deprecated=true` without re-embedding, and the `$ne: true` filter then hides the vector | Holds |
| A body without a metadata file, a body with a stale metadata file and an orphan metadata file never fail a job | Holds: every job was `COMPLETE` with 0 failed documents |
| The Knowledge Base never serves content that its own metadata file marks deprecated | Holds: a new body with an old `deprecated: true` file is indexed and hidden, and a body with no file is indexed as live |
| `$ne: true` returns a vector that has no `deprecated` key | Yes: its attributes hold no title or URL, so the passage code uses the S3 location |
| Identical bytes rewritten cost a re-embedding | No: the Knowledge Base skips unchanged content, with 0 re-embeddings in 2 runs, so the adopt rule below is a saving and not a requirement. The test used a 98-byte body |

#### What the file holds

1 state file per scope sits in the corpus bucket, under a key outside every indexed prefix. The importer writes it as stable JSON, so its bytes change only when its content changes. It has no format version number: a strict parser rejects any other shape. It holds paths, ids and hashes, never document text.

The file holds the change cursor (for GitLab the default branch and HEAD SHA, for Confluence the space id) and the owner mark, which names the call that may write the scope. For each document it holds the version identity, plus the SHA-256 and ETag of the body and of the metadata file. It also holds the held-back records, the failure counts, the unreadable record, the saved listing of a paused call, the in-flight keys of the current batch and the keys to refetch. Keys in the file are relative to the scope prefix, so a state file can never name a key outside its scope. The importer logs the size of the file on every call, and no size limit applies until we measure the size.

#### Writes

1. Every state write is conditional on the ETag of the previous write, and the first write is conditional on the object not existing. A refused write ends the call.
2. Every corpus write is conditional. A known stored ETag is the condition for a replacement, and a new object is conditional on not existing. For an in-flight or refetch key, the importer first reads the object's headers and then writes conditionally.
3. After a refusal (HTTP 412), the importer reads the object's ETag. If it equals the MD5 of the bytes the importer meant to write, the importer adopts the object and writes nothing; otherwise the write fails. The bucket uses SSE-S3 and single-part writes, so the ETag is the MD5 of the bytes, and tests pin both facts.
4. A call takes the owner mark only when it has in-flight keys or documents to fetch or remove, so an unchanged scope costs 1 state read and 0 writes. Every normal exit clears the owner mark in its last state write. The owner mark expires at the call start plus the remaining Lambda time plus 60 seconds.
5. The write order inside 1 document makes a half-written pair safe to index. A new version that is deprecated writes its metadata file first, then the body. A removal deletes the body first, then the metadata file. Anything else writes the body first, then the metadata file.
6. A batch has up to 25 documents. The state file lists the batch's keys as in flight before the first corpus write of those keys, so a state file exists before any corpus object of its scope.
7. After a crash, the next call moves the in-flight keys to the refetch list, empties the in-flight list and logs a recovery event. It deletes nothing and does not block indexing. The next read of a refetch key skips the SHA check: the importer reads the headers of each object and adopts it when the ETag equals the MD5 of the new bytes, and otherwise writes it conditionally. Recovery is by refetch from the source, and no bytes are staged outside the corpus.
8. During the removals of a call, the state keeps the stored entries of the keys that are not yet removed and saves no fetching stage. A call that stops there lists again and removes the rest.
9. A refetch key whose new read is held back, with nothing stored, has its leftover objects deleted (a header read of each object, body first) and leaves the refetch list. A withdrawn refetch key stays in the refetch list until its next write.

#### Version identity and listings

Every record of a document, a held-back document or a failure has a real version identity, which names 1 real version of 1 document; it is never empty or unknown. GitLab uses the blob id. Confluence joins 3 parts with colons: the version, 0 or 1 for the deprecated label, and the first 8 hex characters of the SHA-256 of the title; the parent id is not part of it. A GitLab path that a compare names has no blob id before its read, and if that read fails, the record gets the head commit with a `commit:` prefix, which never equals a listed blob id. A path that a compare names is always read.

A listing is either a complete inventory (a tree walk or a full Confluence listing) or a delta (a GitLab compare). Only an inventory drops a record because nobody listed the key. After a delta, a record goes only on an explicit removal or a successful read.

#### Failures and held-back documents

A document that fails to read in 3 import runs in a row is held back. The count rises once per document per import run, a success resets it, and a failed listing neither counts nor resets. The import still counts as complete, the scope is marked partial, and the held-back alarm and email stay. The importer retries every document held back for repeated read failures once on every scheduled import: a success releases it, and a failure keeps it held back with no new alarm. A document held back because it is not UTF-8, or because its metadata is malformed or over budget, is not read again while the listed version identity equals the record's. A possible half-written pair does not block indexing.

The importer sets no size cap on a document body. Bedrock has a per-file quota, "Ingestion job file size with text content", set at 50 and not adjustable. The API gives no unit, and the unit is `[VERIFY]`.

#### Removal of a scope

1. A removed project or space is deleted by S3 prefix: list, then delete in batches of 1,000 keys. The state file is deleted last, conditional on its ETag.
2. Cleanup takes the owner mark of a removed scope with a conditional state write before it deletes anything. The owner mark names the cleanup after the import owner, so a later cleanup call of the same import recognises it and resumes.
3. A scope whose state file holds a live owner mark of anyone else is deferred, not cleaned. A late importer call for a scope under the cleanup's owner mark fails.
4. ImportSource runs cleanup only after a clean Map, which means that no child answered that its scope is unsafe. It loops while cleanup answers that more work remains.
5. When cleanup ends done with a deferred scope, the run takes the failure path. It sends no index request, and the next scheduled import tries again.
6. The allowlist parser rejects a path that is a `/`-prefix of another path, and cleanup refuses a removed scope that overlaps a configured one.

To reset 1 scope by hand, the owner follows [Reset 1 scope](../operations.md#reset-1-scope), a procedure with no script.

| What | Exact name |
|---|---|
| State file key | `ingestion-state/<source>/<URL-encoded scope>.json`; `stateKey`, strict parser and `serializeState` in `ingestion/core/state.ts`; `stableJson` in `formats.ts`; `StateCorruptError` |
| State store | `ingestion/aws/state-store.ts` |
| Size log field | `stateBytes` |
| Conditional state write | `If-Match` on the previous ETag; `If-None-Match: *` for the first write |
| Conditional corpus write | `If-Match` for a known stored ETag; `If-None-Match: *` for a new object; `HEAD` first for an in-flight or refetch key (`ingestion/aws/corpus-store.ts`) |
| Refused writes | `ScopeOwned` (state write, or a late call under a cleanup owner mark); `CorpusWriteRefused` (ETag differs from the MD5) |
| Owner mark | `ownerMark` with `invocation` and `expiresAt`; cleanup owner mark `cleanup:<import owner>` |
| Batch and recovery | `inFlight`, `refetch`, `RAG_INGEST_RECOVERED` |
| Record lists | `docs`, `heldBack`, `failures`, `unreadable` |
| Confluence identity | `<version>:<0 or 1>:<first 8 hex of SHA-256 of the title>` |
| GitLab identity after a failed read | `commit:<head sha>` |
| Held-back reasons | `unread-3-runs`, `not-utf8`, `metadata-malformed`, `metadata-over-budget` |
| Cleanup | `ingestion/core/cleanup-by-prefix.ts`; answers `more` and `done`; errors `CleanupDeferred`, `CleanupUnsafe` |
| Code terms | `import` reads a source, `index` starts the Bedrock job, `excluded` is a document held back, `unreadable` is a document or scope that cannot be read, `projectOrSpace` is a scope |
| Bedrock quota | "Ingestion job file size with text content", quota code `L-3EF72321` |
| Decision | [ADR-0026](../adr/0026-ingestion-state-one-file-per-scope.md) |

### Limits and trade-offs

The limits below shape the sync design.

- The concurrent imports of a source share its rate limit. Each importer call paces at the source's calls a minute divided by the concurrency. More concurrency does not raise the total rate; it only overlaps the wait for each source response. Each source call makes up to 4 attempts (1 attempt and up to 3 retries). The run's shared retry policy holds a 180 s budget for backoff waits. A wait that the source asks for does not count against it: the call sleeps it when it fits the Lambda's remaining sleep budget, and otherwise hands the wait to Step Functions.
- Concurrency is a cost cap. The importer's reserved concurrency equals the source's concurrency setting, which has a default and an application cap. At the default rates, synth refuses a higher concurrency per source, as the [configuration reference](../deploy/configuration-reference.md#import-rate-and-concurrency) shows.
- The allowlist size is limited. The project list and the child results share the 256 KiB Step Functions state data quota, and synth refuses an allowlist whose estimate is over 200,000 bytes. Lambda environment variables hold 4 KB in total, while 960 GitLab project paths are about 47 KB. Therefore the stack writes the allowlist into the importer's package as a JSON file, and the importer reads it on each invocation; a missing, empty or malformed file raises. The file is part of the asset hash, so a changed list redeploys the function.
- 2 sources share 1 Knowledge Base, and only 1 ingestion job runs per Knowledge Base, because the Service Quotas default for concurrent ingestion jobs per Knowledge Base is 1 and not adjustable (eu-west-1). So the later IndexSource run gets a conflict, waits 3 times 300 s, and then ends as `startRejected` or `activeJob`.
- The cleanup Lambda has no alarm and no reserved concurrency. Its failures show only in the "import failed" email.
- Redrive is denied for both machines and the Map children by a managed policy, and the Distributed Map role also cannot redrive. A redrive would reset the machine timeout.

AWS limits a Standard execution history to 25,000 events, and we keep no application counter for it. The 12-hour timeout normally ends a run first. A very large cleanup workload can still reach the limit: the parent then fails with no email, sends no index request and does not release the lock. Saved progress survives, and the next schedule resumes it after the lock expiry. The table gives the estimates. We checked the event counts per state on real dev execution histories: a Task state adds 5 events for 1 attempt and 3 more per retried attempt, Pass, Wait, Choice and Succeed add 2 each, a Distributed Map adds 6 and Fail adds 1.

| Machine | Events | When the limit is reached |
|---|---|---|
| IndexSource | at most 13,038, which is 52 % of the quota; 12,960 of it are 1,440 polls of 9 events each (9 events per poll proven on dev) | never: the 86,400 s timeout ends it first |
| ImportSource | 77 fixed, plus cleanup rounds with no proven bound | after about 996 to 3,560 cleanup rounds |
| ImportSource child | 4 fixed, plus calls with no proven bound | after about 925 to 3,570 rounds; the 12-hour parent timeout normally ends it first |

The owner accepts that in 2 rare cases a failed sync sends no email: the failure notification fails after its retries, or a very large cleanup reaches the 25,000-event limit. The source freshness alarm still fires after about 22 hours. No alarm watches for a failed execution, and the SNS and SQS steps set no timeout of their own.

| What | Exact name |
|---|---|
| Rate pacing | worker retry policy in `ingestion/handlers/run-import.ts` (`requestsPerMinute / concurrency`); `SOURCE_IMPORT_DEFAULTS`; retries in `ingestion/core/retry.ts` |
| Concurrency cap | `MAX_IMPORT_CONCURRENCY` |
| Allowlist estimate | `checkImportPayload` |
| Allowlist files | `allowed-projects.json`, `allowed-spaces.json`; written by `importerFunction` (`bundledFiles`, `allowlistJson`); read by `runImport` through `loadAllowlist` (`ingestion/aws/allowlist.ts`); [D-121](../decision-log.md#d-121) |
| Concurrent jobs quota | `(Knowledge Bases) Concurrent ingestion jobs per knowledge base` |
| Redrive denial | managed policy `SyncNoRedrive` (`infra/ingestion-stack.ts`); no `states:RedriveExecution` on the Map role ([D-287](../decision-log.md#d-287)) |
| Event counts | read with `GetExecutionHistory`; quota page: [Step Functions service quotas](https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html) |
| Failed notification | `NotifyFailure`; no `TimeoutSeconds` on the SNS and SQS steps |

### Limits on the question path

This section lists the limit that each hop of 1 question sets. Each hop sets its own limit, and the daily cap applies before retrieval and model calls.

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

The monthly budget is not a step in the request. It acts later: at 100 % it sets the Spend stop, which the cost guard then reads. At 20 slots and about 5 s an answer, the Lambda serves about 3 to 4 questions a second. This is inferred, and no load test exists.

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

### Limits on the sync path at company size

This section shows how the sync settings meet a company-sized corpus. The company lists about 960 GitLab projects and 127 Confluence spaces. The rates are settings, because the owner has no corpus numbers. Each source runs in its own ImportSource execution, so the sources run at the same time.

```mermaid
flowchart TD
  SG["GitLab schedule<br/>twice a day"] --> EG["ImportSource execution, gitlab<br/>12 h timeout<br/>1 Standard child per project"]
  SC["Confluence schedule<br/>twice a day"] --> EC["ImportSource execution, confluence<br/>12 h timeout<br/>1 Standard child per space"]
  EG --> GB["First import: 960 projects<br/>the source's import rate<br/>and concurrency<br/>state file per project"]
  EC --> CB["First import: 127 spaces<br/>the source's import rate<br/>and concurrency<br/>state file per space"]
  GB --> RG["Index request<br/>SQS, consumer Lambda"]
  CB --> RC["Index request<br/>SQS, consumer Lambda"]
  RG --> IG["IndexSource run, 1 per request<br/>poll every 60 s"]
  RC --> IC["IndexSource run, 1 per request<br/>poll every 60 s"]
  IG --> W["Last complete sync written<br/>source lock deleted"]
  IC --> W
```

These are settings, not measured times. At steady state, a project or space with no change needs 1 importer call.

| Number | How it is built | Source |
|---|---|---|
| Import rate | Defaults of `requestsPerMinute` for GitLab and Confluence; context `sourceImport.<source>` overrides them. This is the rate of the whole source: each worker gets `requestsPerMinute / concurrency`, so a higher `concurrency` does not raise the source rate | `infra/constructs/sync-timing.ts` (`SOURCE_IMPORT_DEFAULTS`), `ingestion/handlers/run-import.ts` |
| No round cap, no deadline | The context `sourceImport.<source>` holds only `requestsPerMinute` and `concurrency`. The 12 h ImportSource timeout ends a long import (D-265) | Same file |
| `concurrency` | Child executions that run at the same time per source. Synth refuses a value above the application cap, and a value whose step of 25 documents takes over 60 s. A higher `concurrency` needs a higher `requestsPerMinute` | `sourceImportSettings` in `infra/constructs/sync-timing.ts` |
| 60 s poll; 12 h and 24 h timeouts | `pollInterval`, `importTimeout`, `indexTimeout` | `infra/constructs/sync-timing.ts` |
| 1 ingestion job at a time | Bedrock runs 1 ingestion job at a time for each Knowledge Base. IndexSource retries a capacity refusal 3 times, 300 s apart | `INDEX_CAPACITY_RETRY` in `sync-timing.ts` |
| 300,000 tokens/min | Titan V2 quota `L-DE641971`, not adjustable [VERIFY: read live in dev] | AWS quota |

The [configuration reference](../deploy/configuration-reference.md#import-rate-and-concurrency) gives the default rates, the default concurrency and its cap.

<a id="cloudwatch-alarms"></a>

### Alarms

Every alarm publishes to the ops topic. The [alarms page](../RUNBOOK.md) is the home of the alarms: it lists each one by its full id, with its count, what it means and the first action, and a test checks that every alarm has a row there.

## Extension points

This section lists where the system can change without a redesign: the interfaces, the query Lambda settings, the sync constructs and the parts that are fixed at creation. [When you change something](../when-you-change-something.md#where-to-change-the-code) has the fuller table with the test that pins each change.

### Interfaces

A new implementation of an interface plugs in through the wiring file, as [Interfaces and implementations](#interfaces-and-implementations) describes with each interface and its method.

### Query Lambda settings

The query Lambda reads every setting through 1 reader, which lists each variable with its context key, parser and default. The stack writes them to the Lambda environment from the same list. There are 28 variables: 15 have their own context key, 5 follow from other context, and 8 are fixed by the stack. Missing configuration fails at cold start, and the code never guesses it; this is why the model ARN has no default. Every context parser rejects an invalid value and accepts only the documented conversions, such as a number or a boolean given as a string. An architecture test checks that the Lambda reads no variable that the infrastructure cannot set.

| Kind | Variables (context key) | How to change |
|---|---|---|
| Own context key (15) | `DAILY_CAP` (`dailyCap`), `INDEX_WARN_AFTER_HOURS` (`indexWarnAfterHours`), `CONVERSATION_WINDOW_TURNS` (`conversationWindowTurns`), `TRUSTED_ORIGINS` (`allowedOrigins`), `MODEL_ARN` (`modelArn`), `NON_ANSWER_CHECK_MODEL_ARN` (`nonAnswerCheckModelArn`), `NON_ANSWER_CHECK` (`nonAnswerCheck`), `NUMBER_OF_RESULTS` (`numberOfResults`), `SUPPRESS_DEPRECATED` (`suppressDeprecated`), `RERANK_CANDIDATES` (`rerankCandidates`), `PASSAGES_TO_MODEL` (`passagesToModel`), `GENERATION_TEMPERATURE` (`generationTemperature`), `GENERATION_MAX_TOKENS` (`generationMaxTokens`), `RERANKER_MODEL_ARN` (`rerankerModelArn`), `API_PROTECTION` (`apiProtection`) | A deploy with a context value |
| Follow from other context (5) | `FRESHNESS_REQUIRED_SOURCES` (`gitlabProjects`, `confluenceSpaces`), `GUARDRAIL_VERSION` (`groundingThreshold`), `IO_GUARDRAIL_VERSION` (`guardrailTier`), `API_PROTECTION_SECRET_ARN` (`apiProtection`), `EMBEDDING_MODEL_ARN` (`embeddingModelArn`) | A deploy with a context value |
| Fixed by the stack (8) | `SYSTEM_STATE_TABLE_NAME`, `FEEDBACK_TABLE_NAME`, `CONVERSATION_TABLE_NAME`, `GUARDRAIL_ID`, `IO_GUARDRAIL_ID`, `AUDIT_LOG_GROUP`, `AUDIT_LOG_STREAM`, `VECTOR_INDEX_ARN` | A code change in `infra/` |

15 variables are required at cold start: `SYSTEM_STATE_TABLE_NAME`, `DAILY_CAP`, `INDEX_WARN_AFTER_HOURS`, `CONVERSATION_WINDOW_TURNS`, `GUARDRAIL_ID`, `GUARDRAIL_VERSION`, `IO_GUARDRAIL_ID`, `IO_GUARDRAIL_VERSION`, `AUDIT_LOG_GROUP`, `AUDIT_LOG_STREAM`, `FEEDBACK_TABLE_NAME`, `CONVERSATION_TABLE_NAME`, `VECTOR_INDEX_ARN`, `EMBEDDING_MODEL_ARN` and `MODEL_ARN`. Synth runs without `MODEL_ARN`, but a cold start fails. The other 13 are optional. An empty `FRESHNESS_REQUIRED_SOURCES` means no source, `API_PROTECTION` is `none` by default, and `API_PROTECTION_SECRET_ARN` is required in mode `secret-header`.

The `groundingThreshold` and `guardrailTier` context keys have no variable of their own: they change a guardrail, and the stack passes the new guardrail version. The embedding model setting also replaces the Knowledge Base, because the embedding model cannot change in place.

| What | Exact name |
|---|---|
| Settings list | `contracts/query-settings.ts` ([D-104](../decision-log.md#d-104)); `readQuerySettings`, `toQueryLambdaEnv` |
| Context parsers | `infra/config.ts` |
| Env test | `tests/architecture/env-contract.architecture.test.ts` |
| Deploy values | [Configuration reference](../deploy/configuration-reference.md) |

### Sync and sources

IndexSource takes 1 branch per source, with its name and data source id, and ImportSource takes 1 entry per source. A source's fixed facts are 1 entry in a registry, and a list of indexed prefixes drives data source creation, the Knowledge Base role grants and the seed path. In ingestion, `core/` depends only on interfaces, and no source imports another. A new source is therefore 1 scope adapter (`list`, `read`) plus a wiring file in `handlers/` that calls the import runner, and it joins the sync by sending the same versioned index request. A third source still needs more than 1 array entry, and the checklist is in `ingestion/AGENTS.md`, "Adding a source". A static-site construct serves the docs site.

| What | Exact name |
|---|---|
| Machines | `SyncBranch` in `infra/constructs/sync-steps.ts`; `{source, importFn, cleanupFn, projectsOrSpaces, settings}` in `infra/ingestion-stack.ts` |
| Registry and prefixes | `SOURCE_IMPORTS`; `INDEXED_PREFIXES = ['gitlab/', 'confluence/']` in `infra/config.ts` |
| Source isolation | `ingestion/source-isolation.test.ts`; `runImport` |
| Docs site | `StaticSiteConstruct` |

### The answer path and fixed points

The answer path has no extension points: every question takes the same steps ([D-212](../decision-log.md#d-212)). A change to any of these replaces a resource: the chunking settings (the data source), the non-filterable metadata keys (the index) and the embedding model (the Knowledge Base). The Region is `eu-west-1`, asserted per stack.

## Related pages

- [Diagrams](diagrams.md): the system drawn from the code.
- [Code tour](code-tour.md): 1 question followed through the code.
- [When you change something](../when-you-change-something.md): the entry page of Develop.

All pages: [docs home](../index.md).
