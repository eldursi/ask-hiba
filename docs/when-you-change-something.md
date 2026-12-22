# When you change something

Before changing code or docs, look up where each kind of change goes and which pages and checks must stay in step with it.

## Where to change the code

In order to let you extend the code without editing its core, the code has 3 places built for extension: the answer generation, the query Lambda settings and the input-output guardrail.

### How an answer is generated

`AnswerGeneration` takes the question and conversation history and returns a `Draft` for `AnswerPolicy.finalise` ([Code](system/code.md#interfaces-and-implementations)). `ConverseGeneration` runs hybrid retrieval (`hybridRetriever`), optional Rerank in eu-central-1, `Converse` with the input-output guardrail, and citation marker parsing; `FakeAnswerGeneration` serves tests under the same contract test.

| What | Where it lives |
|---|---|
| The method | `AnswerGeneration.generate(question, history)` |
| The production implementation | `ConverseGeneration` in `src/implementations/bedrock/converse-generation.ts` |
| The citation parser | `parseCitationMarkers` in the same file |
| The retriever | `hybridRetriever` in `src/implementations/s3vectors/hybrid-retrieval.ts`; it maps results with `toPassage` in the same file |
| The retrieval function type | `Retriever` in `src/modules/interfaces/retriever.ts` |
| The earlier questions and answers of a conversation | `ConversationTable`, behind `ConversationStore` |
| The test double | `FakeAnswerGeneration` in `src/implementations/fake/fake-answer-generation.ts` |
| The wiring | `src/compose.ts` |
| The implementation's test | `src/implementations/bedrock/answer-generation-fake-contract.test.ts` |

### Query Lambda settings

Every query Lambda setting has one row in `contracts/query-settings.ts` (environment variable, CDK context key, required/optional, parser, default and consumer), so CDK synth and Lambda cold start enforce the same validation ([Query Lambda settings](system/code.md#query-lambda-settings)).

| What | Where it lives |
|---|---|
| The settings file | `contracts/query-settings.ts` |
| The context parser | `parseQueryContext` in `contracts/query-settings.ts`; `infra/retrieval-stack.ts` calls it |
| The environment writer | `toQueryLambdaEnv` in `contracts/query-settings.ts`; `infra/constructs/query-api-construct.ts` calls it |
| The settings reader | `readQuerySettings` in `contracts/query-settings.ts`; `src/compose.ts` calls it |
| The test of both sides | `tests/architecture/env-contract.architecture.test.ts` |

### The input-output guardrail

The input-output guardrail runs inside `Converse` (filters and masked PII types are listed in [AWS resources](system/aws-resources.md#2-amazon-bedrock-guardrails)). An input block returns an empty Draft with `guardrailBlocked` (`guardrail-intervened/input`), so the Answer policy returns `"I can't help with this request."`. A masked cited answer records `guardrail-intervened/output` and continues to the Grounding check.

| What | Where it lives |
|---|---|
| The guardrail declaration | `InputOutputGuardrail` in `infra/constructs/query-guardrails.ts`; its id is passed as `IO_GUARDRAIL_ID` |
| The masked types | `OUTPUT_PII_ENTITIES` |
| The block flag | `guardrailBlocked`, set in `toDraft` in `src/implementations/bedrock/converse-generation.ts` |
| The refusal texts | `GUARDRAIL_BLOCK_TEXT` and `REFUSAL_TEXT`, used in `src/modules/answering/answer-policy.ts` |
| The audit step values | `guardrail-intervened/input` and `guardrail-intervened/output` |

### The file and test for each common change

Each per-area `AGENTS.md` file holds the rules for its folder. To understand the code behind each row, read the [Code page](system/code.md).

| I want to… | File | Test that checks it |
|---|---|---|
| Change the model, the temperature or the answer length | The procedure [Change the chat model](deploy/change-a-running-system.md#change-the-chat-model) for a model change in production. CDK context `modelArn`, `generationTemperature`, `generationMaxTokens`; parsers and defaults in `contracts/query-settings.ts` (rows `generationTemperature`, default 0.2, and `generationMaxTokens`, default 800). The tagged model profile copy is declared in `infra/retrieval-stack.ts` (`taggedProfile`). | `tests/model-config.test.ts`, `infra/model-region-check.test.ts`, `tests/silent-limits.test.ts` |
| Change retrieval settings (top-k, the deprecated filter) | `contracts/query-settings.ts` (`QUERY_SETTINGS.numberOfResults`); `src/implementations/s3vectors/hybrid-retrieval.ts` (`hybridRetriever`) | `src/implementations/s3vectors/hybrid-retrieval.test.ts` |
| Add a generation path | A new class that implements `AnswerGeneration`, wired in `src/compose.ts` | `src/implementations/bedrock/answer-generation-fake-contract.test.ts`, `tests/architecture/interface-fake-coverage.architecture.test.ts` |
| Change refusal or grounding rules | `src/modules/answering/answer-policy.ts` (`AnswerPolicy.finalise`) | `src/modules/answering/answer-policy.test.ts`, `tests/architecture/guardrail-version.architecture.test.ts` |
| Add an error or change a status code | `src/core/errors/errors.ts`, then `ERROR_PRESENTATION` in `src/modules/serving/query-handler.ts` | `src/modules/serving/query-handler.test.ts`, `tests/architecture/query-response-contract.architecture.test.ts` |
| Add a response or audit field | `QueryOutcome` in `src/modules/answer-path/answer-path.ts`, then `toResponse` or `toAuditRecord` in `query-handler.ts` | `src/modules/answer-path/answer-path.test.ts`, `src/modules/serving/query-handler.test.ts` |
| Change what an answer shows | `frontend/packages/backstage-plugin-rag/src/chat/answer-view-model.ts` (the chat widget renders it) | `frontend/packages/backstage-plugin-rag/test/chat/answer-view-model.test.ts` |
| Add an AWS resource | `infra/constructs/` | A new or extended test in `tests/architecture/` (rule 9 of the [rules for developers and agents](agent-rules.md): an architecture test changes only with an ADR, unless the edit changes only imports or comments) |
| Add a document source | One adapter in `ingestion/core/<source>-scope-adapter.ts` (`list`, `read`), its content module, client and handler; follow `ingestion/README.md`, "Adding a source". | `ingestion/source-isolation.test.ts`, `tests/architecture/sync-alarms.architecture.test.ts`, `tests/architecture/sync-cadence.architecture.test.ts`, `tests/architecture/sync-machines.architecture.test.ts`, `tests/ingestion-engine-synth.test.ts` |
| Add an API protection mode | `infra/api-protection.ts` (`MODES`), the API entry check in `src/implementations/serving/lambda-handler.ts` (`hasSharedSecret`), the plugin side in `frontend/packages/backstage-plugin-rag-backend/src/router.ts` (`createRouter`). A new mode needs an ADR. | `infra/api-protection.test.ts`, `tests/architecture/query-api.architecture.test.ts` |
| Add a query Lambda setting | One row in `contracts/query-settings.ts` (parsed by `parseQueryContext`, written by `toQueryLambdaEnv`, read by `readQuerySettings`) and a valid and a bad sample in `contracts/query-settings.test.ts`. A setting that the Owner sets in production also needs a row in `CONTEXT_KEYS` in `infra/deployment-config.ts`, and a row in the [configuration reference](deploy/configuration-reference.md) (description and defaults tables). The counts of variables in [Code](system/code.md#query-lambda-settings) change with the row. See `infra/AGENTS.md`, "New query Lambda setting". | `tests/architecture/env-contract.architecture.test.ts` |
| Change a sync timeout, the number of retries, how long a source stays locked, or the schedule | `SYNC_TIMING` and its neighbours in `infra/constructs/sync-timing.ts`; the per-source rate and concurrency settings in `sourceImportSettings` (context `sourceImport.<source>`). Inside the Lambdas: `TIME_MARGIN_MS` (120 s) and `BATCH_SIZE` (25) in `contracts/runtime-constants.ts`, used by `ingestion/core/scope-worker.ts` and `ingestion/core/scope-run.ts`; `CLEANUP_TIME_MARGIN_MS` (60 s) in `ingestion/handlers/cleanup-removed-content.ts` and `CLEANUP_BATCH` (1,000) in `ingestion/core/cleanup-by-prefix.ts` | `infra/constructs/sync-timing.test.ts`, `tests/architecture/sync-cadence.architecture.test.ts`, `infra/constructs/import-batch-steps.test.ts`, `ingestion/core/scope-worker.test.ts`, `ingestion/handlers/cleanup-removed-content.test.ts` |
| Change which personal data the answer masks, or a blocked message of the input-output guardrail | `OUTPUT_PII_ENTITIES` in `infra/constructs/query-guardrails.ts`; `ioGuardrailVersionDescription` changes the version description so CloudFormation publishes a new guardrail version | `tests/architecture/guardrail-version.architecture.test.ts` (block "output PII list and its version fingerprint (D-118)") |
| Change how follow-up questions keep their conversation | `src/modules/serving/session-binding.ts`; `SESSION_HEADER` and `USER_HEADER` in `contracts/http-headers.ts`, read in `src/implementations/serving/lambda-handler.ts`; `src/modules/conversation/conversation.ts` (the window and what is stored), the rewrite in `src/implementations/bedrock/converse-generation.ts` and `TTL_SECONDS` in `src/implementations/dynamo/dynamo-conversation-store.ts`; the client in `frontend/packages/backstage-plugin-rag/src/chat/conversation.ts` | `src/modules/answer-path/answer-path.test.ts`, `src/modules/serving/query-handler.test.ts`, `src/implementations/serving/lambda-handler.test.ts`, `src/modules/conversation/conversation.test.ts`, `src/implementations/bedrock/converse-generation.test.ts`, `src/implementations/dynamo/dynamo-conversation-store.test.ts` |
| Change the configured projects or spaces | `gitlabProjects` and `confluenceSpaces` in `deployment/production.json`, then a redeploy; CDK writes them into the importer package (`allowlistJson`, `bundledFiles` in `infra/constructs/ingestion-function.ts`) | `infra/constructs/importer-lambda.test.ts`, `ingestion/aws/allowlist.test.ts` |
| Add or rename an alarm | One of the 9 alarm files in `infra/constructs/` (`infra/AGENTS.md`, "Gotchas"), plus a row in `docs/RUNBOOK.md` | `tests/architecture/alarm-names.architecture.test.ts` |

## Docs to update with a change

In order to keep the docs in line with the code, update the pages named below for the kind of change you made. We write the docs by hand, and only a few tests compare them with the code, so most wrong facts in the docs come from a change that updated the code and one page while another page kept the old value.

### Pages to update for each kind of change

Where a test checks the update, it fails when you forget a page. Where no test exists, you must remember the page yourself.

| The change | Pages to update | The check that fails if you forget |
|---|---|---|
| Add a source file | The `AGENTS.md` of its folder when the file is a new kind of thing there; add an entry in `scripts/repo-explorer/map.json`; the pre-commit hook rebuilds the repo explorer. | `tests/repo-explorer-drift.test.ts` and the pre-commit hook fail on a tracked file with no entry. |
| Rename or move a source file | Every citation of it in `scripts/repo-explorer/code-path-map.json` (then rebuild) and every page that cites the old path. | `tests/repo-explorer.test.ts` (code path citations and `docs/javascripts/players.js`); `tests/doc-cited-paths.test.ts` checks all live docs, READMEs and `AGENTS.md` files. |
| Delete a source file | As for a rename, and remove the sentences that describe it. | As for a rename |
| Add a folder | The folder list in the [Code page](system/code.md#what-each-folder-owns) for a top-level folder; root `AGENTS.md`, "Where to look", for a new area with its own `AGENTS.md`. | No check: you must remember. |
| Rename a folder | As for adding a folder, and every page that cites a path under it. | `tests/doc-cited-paths.test.ts` and `tests/repo-explorer.test.ts` |
| Change a step, message, status or alarm on the question, sync or alarm path | The matching steps in the step-by-step view for a question, a sync or an alarm in `docs/javascripts/players.js`. | No check: you must remember. |
| Add, rename or remove an alarm | Its row and its section in the [alarms page](RUNBOOK.md). | `tests/architecture/alarm-names.architecture.test.ts` (each alarm id has a row on the alarms page). |
| Add or change a setting | Its row in the [configuration reference](deploy/configuration-reference.md). A query Lambda setting also needs its row in `contracts/query-settings.ts`. A production setting the Owner chooses also needs [1. Prepare](deploy/prepare.md). | `tests/architecture/env-contract.architecture.test.ts` and `contracts/query-settings.test.ts` for the code; `tests/doc-drift.test.ts` checks `configuration-reference.md` keys and query defaults. |
| Change a message a user sees | [Chat messages and when they show](system/chat-messages.md), the page that lists the wording, and its screenshot in `docs/assets/chat-messages/` when the change is visible. The [glossary](glossary.md) when the message is a defined term, such as the refusal text. | The frontend tests check the text in the code. No test checks the page. |
| Change a limit or a default | The page that owns that fact, and each page that the table [Where each fact is written](#where-each-fact-is-written) names for it. Then search the repo for the old value in case a copy was added. | Sync hours, CI jobs, and `configuration-reference.md` keys and query defaults are checked (`tests/doc-drift.test.ts`). Other values: no check. |
| Add a docs page | A menu entry in `mkdocs.yml`, a link in its section on the [docs home](index.md), and at least one link from another page. | `tests/docs-site-links.test.ts` (menu, docs home and inbound link) |
| Move or rename a docs page | Its menu entry, its docs home link, every link to it, and the `AGENTS.md` lines that name it. | `zensical build --strict` (`pnpm run docs:check`), `tests/docs-site-links.test.ts` (relative links and anchors from non-`docs/` Markdown). |
| Rename a heading | Update every link to its anchor (or keep a compatibility `<a id="..."></a>` anchor if external pages link it). | `zensical build --strict` for links inside the site, and `tests/docs-site-links.test.ts` for relative Markdown links from outside `docs/`. |
| Add or change an ADR | The ADR file from the [template](adr/template.md) and the rules in the [writing style](writing-style.md); its row in the [ADR index](adr/index.md); its menu entry; its row on the [Current decisions](current-decisions.md) page when the rule changes. | `zensical build --strict` and `tests/docs-site-links.test.ts` |
| Make a decision | The commit message, which says what we decided and why; an ADR when the decision is hard to reverse; and, when it changes a current choice, its row on the [Current decisions](current-decisions.md) page. An open question that the decision closes leaves the [owner actions](system/status-and-risks.md#owner-decisions-and-actions). | No check: you must remember. |
| Confirm a behaviour in a live account, or close a risk | [Status and risks](system/status-and-risks.md), the page that lists status, with the evidence. | No check: you must remember. |

### Where each fact is written

Each fact has one home page, and other pages link to that page instead of repeating the fact. Wrong facts come from copies: when a value is written on several pages, a change updates some of them and misses the rest. Other pages therefore describe a limit in plain words, such as "the daily cap", and link to the home page. Do not write on any page that it is the only description of a fact.

The table below gives the home page of each fact that has a number. When you change one of these values in the code, update its home page.

| Fact | Home page | Code home |
|---|---|---|
| The alarms, their ids and their count | [Alarms](RUNBOOK.md) | the alarm constructs in `infra/constructs/` |
| The sync schedule hours | [Importing and indexing page](system/importing-and-indexing.md#how-a-sync-starts) | `SYNC_SCHEDULE_HOURS_UTC` in `infra/constructs/sync-timing.ts` |
| Sync timing: the timeouts, how long a source stays locked, the drain (the wait for importer calls that can still be writing, after the lock is marked as draining), how many documents a batch holds, and when the importer stops and saves its checkpoint | [Sync reference](system/sync-reference.md) | `infra/constructs/sync-timing.ts`, `contracts/runtime-constants.ts` |
| The freshness alarm window of about 22 hours | [Alarms](RUNBOOK.md#a-source-has-no-recent-complete-sync) | `FRESHNESS_ALARM_WINDOW_HOURS` in `infra/constructs/sync-timing.ts`, derived from `SYNC_SCHEDULE_HOURS_UTC` and `HEALTHY_RUN_HOURS` |
| Import rates, the default concurrency and its cap | [Configuration reference](deploy/configuration-reference.md#import-rate-and-concurrency) | `SOURCE_IMPORT_DEFAULTS`, `MAX_IMPORT_CONCURRENCY` in `infra/constructs/sync-timing.ts` |
| Code defaults of the query settings, the budgets and the alarm settings | [Configuration reference](deploy/configuration-reference.md) | `contracts/query-settings.ts`, `infra/config.ts` |
| Production values: the daily cap, the grounding threshold, the budgets | [1. Prepare](deploy/prepare.md#fill-the-deployment-file) | `deployment/production.json` |
| The Cost Anomaly alert amount | [Cost](system/cost.md#daily-question-cap-spend-stop-and-monthly-budget) | `infra/constructs/cost-control-construct.ts` |
| Question path limits: stage throttle, reserved slots, Lambda timeout, question length, the Backstage limits and deadline | [Question path reference](system/question-path-reference.md#limits-on-the-question-path) | `infra/constructs/query-api-construct.ts`, `src/modules/serving/query-handler.ts`, `frontend/packages/backstage-plugin-rag-backend/src/router.ts` |
| Retention of logs, feedback, conversations, queues and old S3 versions | [Personal data and retention](system/data-flow-inventory.md) | the stacks and `src/implementations/dynamo/` |
| The metadata budget | [Sync reference](system/sync-reference.md#stage-4-index) | `ingestion/core/metadata.ts` |
| The embedding dimensions | [Sync reference](system/sync-reference.md#stage-3-embedding) | `EMBEDDING_DIMENSIONS` in `contracts/runtime-constants.ts` |
| Semantic chunking settings | [ADR-0021](adr/0021-both-knowledge-base-data-sources-use-semantic-chunking.md) | `infra/constructs/s3-vectors-kb-construct.ts` |
| The company corpus size | [Sync reference](system/sync-reference.md#limits-on-the-sync-path-at-company-size) | none |
| The starter Evaluation set size | [Requirements](system/requirements.md) | `eval/evaluation_set.json` |
| The wording of every chat message | [Chat messages](system/chat-messages.md) | `frontend/packages/backstage-plugin-rag/src/chat/`, `src/modules/answering/answer-policy.ts` |
| What works in a live account and what is outstanding | [Status and risks](system/status-and-risks.md) | none |
| Cost control failures and their gaps | [Cost](system/cost.md#what-the-limits-do-not-cover) | `infra/constructs/cost-control-construct.ts` |
| The probe commands and their R ids | [Probe recipes](probe-recipes.md) | none |

The facts in the table below are written on more than one page on purpose: a procedure step needs the value, a quoted message or script output contains it, a calculation uses it, or an operations page tells the Owner how long to wait. When you change one of these values, update the home page and every page in the last column.

| Fact | Also stated on, and why |
|---|---|
| The sync schedule hours | [System map](system/system-map.md), [Publish a page](system/journey-content-owner.md) (the wait for an answer), [Operations](operations.md) and [Failure modes: document path](system/failure-modes-document-path.md) (when the sync resumes), [Importing and indexing](system/importing-and-indexing.md#how-the-sync-keeps-the-index-up-to-date) (the schedule labels). `tests/doc-drift.test.ts` fails on a wrong hour in any page. |
| Sync timing | [Alarms](RUNBOOK.md) (what each alarm means and when the lock frees), [Operations](operations.md) and [Failure modes: document path](system/failure-modes-document-path.md) (how long a source stays locked), [Code tour](system/code-tour.md) (the 960 s drain wait on a worker failure), [Sync reference](system/sync-reference.md#sync-machines-state-by-state) (the state and resource labels). The [configuration reference](deploy/configuration-reference.md#import-rate-and-concurrency) uses the batch size and the 60 s headroom in its concurrency rule. |
| The stale age (`indexWarnAfterHours`) | 2 headings in [Failure modes: document path](system/failure-modes-document-path.md), whose anchors other pages link; [ADR-0027](adr/0027-a-stale-or-unreadable-index-still-answers-and-says-so.md) (historical decision). |
| Import rates and the highest concurrency | [1. Prepare](deploy/prepare.md) (what the defaults mean when the Owner gives numbers); [Failure modes: document path](system/failure-modes-document-path.md) (the rule per source). |
| Daily cap code default 40 | [Update the dev account](deploy-dev-from-a-laptop.md) (the quick check output) and `scripts/quick-check.mjs`, which prints it. |
| Grounding threshold 0.6 | [Update the dev account](deploy-dev-from-a-laptop.md) and [Set up a new dev account](new-dev-account.md) (the `--context` flag); [ADR-0008](adr/0008-every-answer-passes-1-grounding-check-and-a-refusal-is-a-normal-reply.md) (the reason for the value). |
| Production cap 125 and budget 263 USD; conversation window 6; 12 passages; temperature 0.2 and 800 output tokens; 512 tokens per chunk; 4,000 characters; 25 s | [Cost](system/cost.md) (the inputs of the cost calculation). |
| Budget defaults 84 and 20 USD; conversation window 6 | [1. Prepare](deploy/prepare.md) (when to keep the default, and the follow-up cost rule). |
| The budget rules: monthly (`dailyCap` × 30 × 0.07 USD, keep 84 if ≤ 84) and daily (`dailyCap` × 0.07 USD, keep 20 if ≤ 20) (home: [Cost](system/cost.md#daily-question-cap-spend-stop-and-monthly-budget)) | [1. Prepare](deploy/prepare.md) (the Owner computes production budgets); [ADR-0007](adr/0007-3-independent-layers-control-the-cost-of-the-whole-project.md) (the reason for the rule). |
| Rerank sizes 100 and 20 | [ADR-0016](adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md) (the decision names them). |
| 12 results | [Ideas for answer quality](quality-roadmap.md) (the starting point of a proposal). |
| Question length 4,000 characters and the 35 s deadline | [Chat messages](system/chat-messages.md) and [Failure modes: question path](system/failure-modes-question-path.md) (the message text quotes them); `skills/ask-hiba/SKILL.md` (the limit the agent must respect); [Requirements](system/requirements.md) and `eval/README.md` (how many cases fit one scheduled run). |
| The Backstage limits (burst 5, refill 10 a minute, 18 in flight) and the API deadline (home: [Question path reference](system/question-path-reference.md#limits-on-the-question-path)) | [Chat messages](system/chat-messages.md) (when each message shows), [Failure modes](system/failure-modes.md) ("What each failure returns"), [Question path reference](system/question-path-reference.md#request-checks) (the request-check sequence). |
| Conversation expiry 24 hours and window 6 | `skills/ask-hiba/SKILL.md` (when the agent can reuse a session id). |
| Retention: feedback 30 days, dead-letter queues 14 days, audit log 1 month | [Alarms](RUNBOOK.md) (how far back to look), [Owner actions](system/status-and-risks.md#the-review-of-the-non-answer-check) (the deadline of the Non-answer check review). |
| Refusals alarm defaults, 3 in 15 minutes | [Alarms](RUNBOOK.md) (the alarm definition). |
| The metadata budget and the chunking settings | Root `AGENTS.md` (what cannot change in place); [Failure modes: document path](system/failure-modes-document-path.md) (a probe command). |
| Embedding dimensions 1024 | [Configuration reference](deploy/configuration-reference.md), [1. Prepare](deploy/prepare.md) (the model the Owner must choose), and [AWS resources](system/aws-resources.md) (`VectorIndex` dimension spec). |
| The company corpus size | [Requirements](system/requirements.md) (the stated corpus size); the [configuration reference](deploy/configuration-reference.md) (list size examples). |
| The wording of chat messages | [Glossary](glossary.md) (the refusal text), [Query the API directly](call-the-api-by-hand.md), [ADR-0008](adr/0008-every-answer-passes-1-grounding-check-and-a-refusal-is-a-normal-reply.md), `skills/ask-hiba/SKILL.md`. |

### Update the repo explorer and walkthrough players

In order to keep the offline [Repo explorer](system/repo-explorer.html) and the interactive walkthroughs in line with the codebase, edit the source file for the part you want to change and verify it with the explorer test.

The pre-commit hook (`scripts/git-hooks/pre-commit`, installed by `pnpm install`) rebuilds `docs/system/repo-explorer.html` and stages it. It blocks the commit when a tracked file has no entry in `map.json`, when an entry names a path that git does not track, or when a symbol that the [Code tour](system/code-tour.md) cites no longer exists in its file. You write the missing entry or fix the tour, and commit again.

| What you want to change | File to edit | Rebuild needed |
|---|---|---|
| Files tab entries and descriptions | `scripts/repo-explorer/map.json` | Yes |
| Code path map nodes, edges or single-line code anchors | `scripts/repo-explorer/code-path-map.json` | Yes |
| Explorer tabs, layout or overview links | `scripts/repo-explorer/template.html` | Yes |
| Interactive walkthrough scenarios and steps (`question`, `sync`, `ops`) | `docs/javascripts/players.js` | No |
| Walkthrough player styling and colour tokens | `docs/stylesheets/players.css` | No |

1. Edit the source file from the table above. In `scripts/repo-explorer/code-path-map.json`, each citation `anchor` must match exactly 1 line in its target file. To embed a player slice from `docs/javascripts/players.js` on a docs page, add a `div` with `class="hiba-player"`, `data-player` set to `question`, `sync` or `ops`, and an optional comma-separated `data-steps` list (for example `data-steps="lock,child"`).
2. If you edited `map.json`, `code-path-map.json` or `template.html`, format JSON and rebuild `docs/system/repo-explorer.html`:

   ```bash
   pnpm run format
   node scripts/repo-explorer/build.mjs
   ```

   The command prints `wrote .../docs/system/repo-explorer.html`.
3. Verify the citations, player embeds, player paths and site links:

   ```bash
   pnpm exec vitest run tests/repo-explorer.test.ts tests/docs-site-links.test.ts tests/docs-site-css.test.ts
   zensical build --strict
   ```

   All tests pass and `zensical build --strict` reports no issues. To inspect the result in a browser, run `zensical serve` and open the Repo explorer from the site menu.

### Finish a change

Finish every change with these steps, in this order.

1. Update the pages that the table above names for your change, and the home page of each fact you changed.
2. Rebuild the repo explorer with `node scripts/repo-explorer/build.mjs` when you edit `scripts/repo-explorer/code-path-map.json`, `map.json` or `template.html` (player changes in `docs/javascripts/players.js` and `docs/stylesheets/players.css` need no build step).
3. Run `pnpm run check` and read the test count.
4. Run `pnpm run lint:cfn` to validate the synthesised CloudFormation templates against `eu-west-1`.
5. Run `zensical build --strict`. `pnpm run check` does not run it, because the CI job that runs `pnpm run check` uses a Node image with no Python. The CI jobs `cfn-lint` and `documentation` run on Python images, as the [CI pipeline](ci-pipeline.md) describes.

### Where a new page goes

A new page goes in the menu section whose readers ask its question. The docs builder, `zensical`, reads its menu and settings from `mkdocs.yml`, and a new page needs a menu entry there, a link in its section under All pages on the [docs home](index.md) (which puts Journeys first, Start here below, and every page by menu section under All pages), and at least one link from another page. The docs site test `tests/docs-site-links.test.ts` fails when the menu entry, the docs home link or the inbound link is missing.

| Section | The page answers a question of |
|---|---|
| Start here | every new reader; this section holds 2 pages, and a new page goes here only when it replaces one of them |
| Use HIBA | an employee, a content owner or a person who calls the API |
| How it works | a developer or Owner who wants to know how a part works or what it costs |
| Deploy | the Owner, who configures and deploys the company account |
| Develop | a developer who changes the code or the dev account |
| Operate | the Owner when an alarm fires or a procedure is needed |
| Decide | the Owner, who decides scope, cost and risk |
