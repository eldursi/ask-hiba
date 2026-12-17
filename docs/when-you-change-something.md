# When you change something

This page says where each kind of change goes in the code and which test pins it, so a developer can find the right file before changing anything.

## Where to change the code

This section names the 3 places built for extension and then lists, for each common change, the file to edit and the test that pins it.

### AnswerGeneration: how an answer is generated

The interface has 1 method. It takes the question and the history, and it returns a Draft with the text, the Evidence and the retrieved sources. It has 1 production implementation and 1 fake for tests.

The production implementation retrieves the passages, runs an optional Rerank in eu-central-1, and then calls `Converse`. It turns the `[n]` markers outside code into citations, and an unknown marker gives an empty Draft, so the answer policy refuses. The retrieval step is a function, and the hybrid retriever is the only one. The fake serves as the test double, and the implementation and the fake pass 1 shared test.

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

Every setting of the query Lambda has 1 row in 1 file. A row holds the environment variable, the CDK context key that sets it, whether it is required or optional, the parser with its range, the default and who reads it.

The infrastructure parses the context once and writes the variables, and the Lambda reads them at cold start. As a result, a bad value fails synth and cold start with the same message, and a missing required variable fails the cold start. A test checks both sides.

| What | Where it lives |
|---|---|
| The settings file | `contracts/query-settings.ts` ([D-104](decision-log.md#d-104)) |
| The context parser | `parseQueryContext` in `contracts/query-settings.ts`; `infra/retrieval-stack.ts` calls it |
| The environment writer | `toQueryLambdaEnv` in `contracts/query-settings.ts`; `infra/constructs/query-api-construct.ts` calls it |
| The settings reader | `readQuerySettings` in `contracts/query-settings.ts`; `src/compose.ts` calls it |
| The test of both sides | `tests/architecture/env-contract.architecture.test.ts` |

### The input-output guardrail: a second filter inside the call

A guardrail is a Bedrock filter that checks text. The system has 2 guardrails: the grounding guardrail, which the answer policy calls after generation, and the input-output guardrail, which is sent inside the `Converse` call with only the question as guard content. [AWS services used](system/services.md#2-amazon-bedrock-guardrails) lists the filters and the masked types.

On an input block, generation returns an empty Draft that carries a block flag. The answer policy then refuses with a fixed text, "I can't help with this request.", in place of the usual refusal text. An input block records the step `guardrail-intervened/input`, and an output intervention records `guardrail-intervened/output`.

A cited, masked answer goes on to the grounding check, and the answer policy keeps that step in the audit record, whether it answers or refuses. An output intervention that blocks the answer carries no citation marker, so the answer policy refuses it before grounding.

| What | Where it lives |
|---|---|
| The guardrail declaration | `InputOutputGuardrail` in `infra/constructs/query-guardrails.ts`; its id is passed as `IO_GUARDRAIL_ID` |
| The masked types | `OUTPUT_PII_ENTITIES` |
| The reasons for the masking | [D-118](decision-log.md#d-118) and [D-125](decision-log.md#d-125) |
| The block flag | `guardrailBlocked`, set in `toDraft` in `src/implementations/bedrock/converse-generation.ts` |
| The refusal texts | `GUARDRAIL_BLOCK_TEXT` and `REFUSAL_TEXT`, used in `src/modules/answering/answer-policy.ts` |
| The audit step values | `guardrail-intervened/input` and `guardrail-intervened/output` |

### Where each change goes

The table lists the common changes. Each per-area `AGENTS.md` file holds the rules for its folder, and the [architecture reference](system/architecture.md) explains the code behind each row.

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
| Change a sync timeout, retrier, ownership expiry or the schedule | `SYNC_TIMING` and its neighbours in `infra/constructs/sync-timing.ts`; the per-source rate and concurrency settings in `sourceImportSettings` (context `sourceImport.<source>`). Inside the Lambdas: `TIME_MARGIN_MS` (120 s) and `BATCH_SIZE` (25) in `contracts/runtime-constants.ts`, used by `ingestion/core/scope-worker.ts` and `ingestion/core/scope-run.ts`; `CLEANUP_TIME_MARGIN_MS` (60 s) in `ingestion/handlers/cleanup-removed-content.ts` and `CLEANUP_BATCH` (1,000) in `ingestion/core/cleanup-by-prefix.ts` | `infra/constructs/sync-timing.test.ts`, `tests/architecture/sync-cadence.architecture.test.ts`, `infra/constructs/import-batch-steps.test.ts`, `ingestion/core/scope-worker.test.ts`, `ingestion/handlers/cleanup-removed-content.test.ts` |
| Change which personal data the answer masks | `OUTPUT_PII_ENTITIES` in `infra/constructs/query-guardrails.ts`; `ioGuardrailVersionDescription` changes the version description so CloudFormation publishes a new guardrail version | `tests/architecture/guardrail-version.architecture.test.ts` (block "output PII list and its version fingerprint (D-118)") |
| Change how follow-up questions keep their session | `src/modules/serving/session-binding.ts`; `SESSION_HEADER` and `USER_HEADER` in `contracts/http-headers.ts`, read in `src/implementations/serving/lambda-handler.ts`; `src/modules/conversation/conversation.ts` (the window and what is stored), the rewrite in `src/implementations/bedrock/converse-generation.ts` and `TTL_SECONDS` in `src/implementations/dynamo/dynamo-conversation-store.ts`; the client in `frontend/packages/backstage-plugin-rag/src/chat/conversation.ts` | `src/modules/answer-path/answer-path.test.ts`, `src/modules/serving/query-handler.test.ts`, `src/implementations/serving/lambda-handler.test.ts`, `src/modules/conversation/conversation.test.ts`, `src/implementations/bedrock/converse-generation.test.ts`, `src/implementations/dynamo/dynamo-conversation-store.test.ts` |
| Change the configured projects or spaces | `gitlabProjects` and `confluenceSpaces` in `deployment/production.json`, then a redeploy; CDK writes them into the importer package (`allowlistJson`, `bundledFiles` in `infra/constructs/ingestion-function.ts`) | `infra/constructs/importer-lambda.test.ts`, `ingestion/aws/allowlist.test.ts` |
| Add or rename an alarm | 1 of the 9 alarm files in `infra/constructs/` (`infra/AGENTS.md`, "Alarms"), plus a row in `docs/RUNBOOK.md` | `tests/architecture/alarm-names.architecture.test.ts` |

## Keep the docs in step with the change

This section is for a person or an agent who has just changed something: it says which pages to update, which check catches a page you forgot, and how to finish the change. The docs are written by hand, and only a few tests compare them with the code. Therefore most wrong facts in the docs come from a change that updated the code and 1 page, while another page kept the old value.

### What to update for each kind of change

The table lists each kind of change, the pages it touches and the check that fails when you forget one. Where no check exists, you must remember the page yourself.

| The change | Pages to update | The check that fails if you forget |
|---|---|---|
| Add a source file | An entry in `scripts/repo-explorer/map.json`, then rebuild the explorer. The `AGENTS.md` of its folder when the file is a new kind of thing there. | `tests/repo-explorer.test.ts` ("maps every tracked file") |
| Rename or move a source file | Its entry in `scripts/repo-explorer/map.json` and every citation of it in `scripts/repo-explorer/code-path-map.json`, then rebuild. Every page that cites the old path. | `tests/repo-explorer.test.ts`; `tests/doc-cited-paths.test.ts` for the 5 pages it reads (below). Other pages: no check, so search the repo for the old path. |
| Delete a source file | As for a rename, and remove the sentences that describe it. | As for a rename |
| Add a folder | A folder entry in `scripts/repo-explorer/map.json`; the folder list in the [architecture reference](system/architecture.md#what-each-folder-owns); `README.md`, "Repository layout", for a top-level folder; root `AGENTS.md`, "Where to look", for a new area with its own `AGENTS.md`. | No check: you must remember. |
| Rename a folder | As for adding a folder, and every page that cites a path under it. | `tests/repo-explorer.test.ts` ("maps no file or folder that is gone") |
| Add, rename or remove an alarm | Its row and its section in the [alarms page](RUNBOOK.md). The alarm count on the alarms page, the [owner checklist](owner-checklist.md), the [release checks](release-checks.md) and [AWS services used](system/services.md). | `tests/architecture/alarm-names.architecture.test.ts` (each alarm id has a row on the alarms page). The count: no check. |
| Add or change a setting | Its row in the [configuration reference](deploy/configuration-reference.md). A query Lambda setting also needs its row in `contracts/query-settings.ts`. A production setting the Owner chooses also needs [1. Prepare](deploy/prepare.md). | `tests/architecture/env-contract.architecture.test.ts` and `contracts/query-settings.test.ts` for the code. The pages: no check. |
| Change a message a user sees | [Chat messages and when they show](system/chat-messages.md), the only page that quotes the wording, and its screenshot in `docs/assets/chat-messages/` when the change is visible. The [glossary](glossary.md) when the message is a defined term, such as the refusal text. | The frontend tests pin the text in the code. The page: no check. |
| Change a limit or a default | The home page of that fact in the list below. Then search the repo for the old value and update or remove each copy. | Only the sync hours and the CI jobs are checked (`tests/doc-drift.test.ts`). Other values: no check. |
| Add a docs page | A menu entry in `mkdocs.yml`, a row in the [docs home](index.md) table of its section, at least 1 link from another page, a "Related pages" list at its end, and a `scripts/repo-explorer/map.json` entry. | `tests/docs-site-links.test.ts` (menu, docs home and inbound link) and `tests/repo-explorer.test.ts` |
| Move or rename a docs page | Its menu entry, its docs home row, every link to it, its `map.json` entry, and the `AGENTS.md` lines that name it. | `zensical build --strict` (links and anchors in the site), `tests/docs-site-links.test.ts`, `tests/repo-explorer.test.ts`. Links from files outside `docs/`: no check. |
| Rename a heading | Every link to its anchor. | `zensical build --strict` for links inside the site. Links from outside the site: no check. |
| Add or change an ADR | The ADR file from the [template](adr/template.md) and the rules in the [writing style](writing-style.md); its row in the [ADR index](adr/index.md); its menu entry; the "Current decisions" table of the [decision log](decision-log.md) when the rule changes. | `zensical build --strict` and `tests/docs-site-links.test.ts` |
| Make a decision | A dated entry in the [decision log](decision-log.md) and, when it changes a current choice, its row in "Current decisions". An open question that the decision closes leaves the [owner checklist](owner-checklist.md). | No check: you must remember. |
| Prove something live, or close a risk | [Status and risks](system/status-and-risks.md), the only page that holds status, and a decision log entry with the evidence. | No check: you must remember. |

### 1 home for each fact

Each fact has 1 home page, and other pages link to that page instead of repeating the fact. In order to change a fact, we change its home page and then search for copies.

The facts below are still written on more than 1 page. The list gives the home page, which holds the full statement, and the code that defines the value. When you change one of these values, update the home page first, then search the repo for the old value and fix each copy, or replace the copy with a link.

| Fact | Home page | Code home | Also stated on |
|---|---|---|---|
| The 32 alarms and their ids | [Alarms](RUNBOOK.md) | the alarm constructs in `infra/constructs/` | owner checklist, release checks, AWS services used |
| The sync schedule, 03:00 and 12:00 UTC | [Architecture](system/architecture.md#the-ingestion-path-end-to-end) | `SYNC_SCHEDULE_HOURS_UTC` in `infra/constructs/sync-timing.ts` | 10 other pages; `tests/doc-drift.test.ts` checks every copy |
| Sync timing: the freshness alarm after about 22 hours, the 12-hour and 24-hour timeouts, the lock expiries, the 960 s drain, the importer timeout and its alarm, the batch of 25 | [Architecture](system/architecture.md#the-ingestion-path-end-to-end) | `infra/constructs/sync-timing.ts`, `contracts/runtime-constants.ts` | alarms, operations, failure modes, diagrams, configuration reference, requirements evidence, chat messages, publish a page |
| Import rates and concurrency (200 and 300 calls a minute, default 1, cap 40) | [Configuration reference](deploy/configuration-reference.md#import-rate-and-concurrency) | `SOURCE_IMPORT_DEFAULTS` and `MAX_IMPORT_CONCURRENCY` in `infra/constructs/sync-timing.ts` | architecture, prepare, failure modes |
| Query settings and their defaults: daily cap 40, grounding threshold 0.7, top-k, rerank 100 and 20, conversation window of 6 turns | [Configuration reference](deploy/configuration-reference.md) | `contracts/query-settings.ts` | architecture, code tour, cost, requirements, requirements evidence, ADR-0007, ADR-0008, the dev pages |
| Production values: daily cap 125, grounding threshold 0.6, the budgets | [1. Prepare](deploy/prepare.md#fill-the-deployment-file) | `deployment/production.json`, `infra/config.ts` | cost, operations, configuration reference, requirements evidence, ADR-0007 |
| Cost limits: the monthly budget, the anomaly alert of 10 USD | [Cost](system/cost.md#the-3-cost-limits) | `infra/constructs/cost-control-construct.ts`, `infra/config.ts` | requirements, requirements evidence, diagrams, AWS services used, ADR-0007 |
| Question path limits: stage throttle 3 a second with burst 10, 20 reserved slots, 25 s, 4,000 characters, the Backstage limits and its 35 s deadline | [Architecture](system/architecture.md#limits-on-the-question-path) | `infra/constructs/query-api-construct.ts`, `src/modules/serving/query-handler.ts`, `frontend/packages/backstage-plugin-rag-backend/src/router.ts` | chat widget, chat messages, failure modes, diagrams, AWS services used, code tour, requirements |
| Retention: audit and logs 1 month, feedback 30 days, conversation 24 hours, dead-letter queues 14 days | [Personal data and retention](system/data-flow-inventory.md) | the stacks and `src/implementations/dynamo/` | architecture, diagrams, failure modes, AWS services used, requirements, cost, alarms |
| The metadata budget: 1 KB, 35 keys, held back at 921 bytes | [Architecture](system/architecture.md) | `ingestion/core/metadata.ts` | root `AGENTS.md`, alarms, failure modes, diagrams, requirements, ADR-0016 |
| Semantic chunking: 512 tokens, buffer 1, breakpoint 95 | [ADR-0021](adr/0021-semantic-chunking-on-both-kb-data-sources.md) | `infra/constructs/s3-vectors-kb-construct.ts` | root `AGENTS.md`, code tour, cost, diagrams, requirements |
| The wording of every chat message | [Chat messages](system/chat-messages.md) | `frontend/packages/backstage-plugin-rag/src/chat/`, `src/modules/answering/answer-policy.ts` | glossary (the refusal text), call the API by hand, ADR-0008, `skills/ask-hiba/SKILL.md` |
| The Evaluation set of 28 starter cases | [Requirements](system/requirements.md) | `eval/evaluation_set.json` | architecture, ideas for answer quality, status and risks |
| What is proven live and what is not | [Status and risks](system/status-and-risks.md) | none | none: other pages link to it |

### Finish a change

These steps end every change, in this order.

1. Update the pages that the table above names for your change, and the home page of each fact you changed.
2. Rebuild the repo explorer with `node scripts/repo-explorer/build.mjs` after you added, moved or deleted a file, or when a line that `scripts/repo-explorer/code-path-map.json` cites moved.
3. Run `pnpm run check` and read the test count.
4. Run `zensical build --strict`. `pnpm run check` does not run it, because the CI job that runs `pnpm run check` uses a Node image with no Python. The CI job `documentation` runs it on its own, as the [CI pipeline](ci-pipeline.md) describes.
5. Add a decision log entry when the change makes or changes a decision.

### Where a new page goes

A new page goes in the menu section whose readers ask its question. Then it needs a menu entry in `mkdocs.yml`, a row in the table of that section on the [docs home](index.md), at least 1 link from another page, and a "Related pages" list at its end. `tests/docs-site-links.test.ts` fails when the menu entry, the docs home link or the inbound link is missing.

| Section | The page answers a question of |
|---|---|
| Start here | every new reader; this section holds 4 pages, and a new page goes here only when it replaces 1 of them |
| Use HIBA | an employee, a content owner or a person who calls the API |
| How it works | a developer who wants to know how a part is built |
| Deploy | the Deployer, who configures and deploys the company account |
| Develop | a developer who changes the code or the dev account |
| Operate | the Owner when an alarm fires or a procedure is needed |
| Decide | the Owner, who decides scope, cost and risk |

## Related pages

- [Rules for developers and agents](agent-rules.md)
- [Writing style](writing-style.md)
- [Architecture reference](system/architecture.md)
- [Docs home](index.md)
