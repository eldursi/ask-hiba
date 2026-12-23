# When you change something

In order to keep the docs in line with the code, update the files that each row below names for the kind of change you made, and run the test that checks it. The rules for a folder are in its `AGENTS.md`; the code behind each row is on the [Code page](system/code.md#interfaces-and-implementations).

## Where to change the code

| I want to… | File | Test that checks it |
|---|---|---|
| Change the model, the temperature or the answer length | The procedure [Change the chat model](deploy/change-a-running-system.md#change-the-chat-model) for a model change in production. CDK context `modelArn`, `generationTemperature`, `generationMaxTokens`; parsers and defaults in `contracts/query-settings.ts` (rows `generationTemperature`, default 0.2, and `generationMaxTokens`, default 800). The tagged model profile copy is declared in `infra/retrieval-stack.ts` (`taggedProfile`). | `tests/model-config.test.ts`, `infra/model-region-check.test.ts`, `tests/silent-limits.test.ts` |
| Change retrieval settings (top-k, the deprecated filter) | `contracts/query-settings.ts` (`QUERY_SETTINGS.numberOfResults`); `src/implementations/s3vectors/hybrid-retrieval.ts` (`hybridRetriever`) | `src/implementations/s3vectors/hybrid-retrieval.test.ts` |
| Add a generation path | A new class that implements `AnswerGeneration`, wired in `src/compose.ts` | `src/implementations/bedrock/answer-generation-fake-contract.test.ts`, `tests/architecture/interface-fake-coverage.architecture.test.ts` |
| Change refusal or grounding rules | `src/modules/answering/answer-policy.ts` (`AnswerPolicy.finalise`) | `src/modules/answering/answer-policy.test.ts`, `tests/architecture/guardrail-version.architecture.test.ts` |
| Add an error or change a status code | `src/core/errors/errors.ts`, then `ERROR_PRESENTATION` in `src/modules/serving/query-handler.ts` | `src/modules/serving/query-handler.test.ts`, `tests/architecture/query-response-contract.architecture.test.ts` |
| Add a response or audit field | `QueryOutcome` in `src/modules/answer-path/answer-path.ts`, then `toResponse` or `toAuditRecord` in `query-handler.ts` | `src/modules/answer-path/answer-path.test.ts`, `src/modules/serving/query-handler.test.ts` |
| Change what an answer shows | `frontend/packages/backstage-plugin-ask-hiba/src/chat/answer-view-model.ts` (the chat widget renders it) | `frontend/packages/backstage-plugin-ask-hiba/test/chat/answer-view-model.test.ts` |
| Add an AWS resource | `infra/constructs/` | A new or extended test in `tests/architecture/` (rule 9 of `AGENTS.md`: an architecture test changes only with an ADR, unless the edit changes only imports or comments) |
| Add a document source | One adapter in `ingestion/core/<source>-scope-adapter.ts` (`list`, `read`), its content module, client and handler; follow `ingestion/README.md`, "Adding a source". | `ingestion/source-isolation.test.ts`, `tests/architecture/sync-alarms.architecture.test.ts`, `tests/architecture/sync-cadence.architecture.test.ts`, `tests/architecture/sync-machines.architecture.test.ts`, `tests/ingestion-engine-synth.test.ts` |
| Change API authentication | The API entry in `src/implementations/serving/lambda-handler.ts`, the API in `infra/constructs/query-api-construct.ts`, and the Backstage backend plugin. Requires an ADR. | `tests/architecture/query-api.architecture.test.ts` and backend plugin integration tests |
| Add a query Lambda setting | One row in `contracts/query-settings.ts` (parsed by `parseQueryContext`, written by `toQueryLambdaEnv`, read by `readQuerySettings`) and a valid and a bad sample in `contracts/query-settings.test.ts`. A setting that the Owner sets in production also needs a row in `CONTEXT_KEYS` in `infra/deployment-config.ts`, and a row in the [configuration reference](deploy/configuration-reference.md) (description and defaults tables). The counts of variables in [Code](system/code.md#query-lambda-settings) change with the row. See `infra/AGENTS.md`, "Query Lambda settings". | `tests/architecture/env-contract.architecture.test.ts` |
| Change a sync timeout, the number of retries, how long a source stays locked, or the schedule | `SYNC_TIMING` and its neighbours in `infra/constructs/sync-timing.ts`; the per-source rate and concurrency settings in `sourceImportSettings` (context `sourceImport.<source>`). Inside the Lambdas: `TIME_MARGIN_MS` (120 s) and `BATCH_SIZE` (25) in `contracts/runtime-constants.ts`, used by `ingestion/core/scope-worker.ts` and `ingestion/core/scope-run.ts`; `CLEANUP_TIME_MARGIN_MS` (60 s) in `ingestion/handlers/cleanup-removed-content.ts` and `CLEANUP_BATCH` (1,000) in `ingestion/core/cleanup-by-prefix.ts` | `infra/constructs/sync-timing.test.ts`, `tests/architecture/sync-cadence.architecture.test.ts`, `infra/constructs/import-batch-steps.test.ts`, `ingestion/core/scope-worker.test.ts`, `ingestion/handlers/cleanup-removed-content.test.ts` |
| Change which personal data the answer masks, or a blocked message of the input-output guardrail | `OUTPUT_PII_ENTITIES` in `infra/constructs/query-guardrails.ts`; `ioGuardrailVersionDescription` changes the version description so CloudFormation publishes a new guardrail version | `tests/architecture/guardrail-version.architecture.test.ts` (block "output PII list and its version fingerprint") |
| Change how follow-up questions keep their conversation | `src/modules/serving/query-handler.ts`; `SESSION_HEADER` in `contracts/http-headers.ts`, read in `src/implementations/serving/lambda-handler.ts`; `src/modules/conversation/conversation.ts` (the window and what is stored), the rewrite in `src/implementations/bedrock/converse-generation.ts` and `TTL_SECONDS` in `src/implementations/dynamo/dynamo-conversation-store.ts`; the client in `frontend/packages/backstage-plugin-ask-hiba/src/chat/conversation.ts` | `src/modules/answer-path/answer-path.test.ts`, `src/modules/serving/query-handler.test.ts`, `src/implementations/serving/lambda-handler.test.ts`, `src/modules/conversation/conversation.test.ts`, `src/implementations/bedrock/converse-generation.test.ts`, `src/implementations/dynamo/dynamo-conversation-store.test.ts` |
| Change the configured projects or spaces | `gitlabProjects` and `confluenceSpaces` in `deployment/production.json`, then a redeploy; CDK writes them into the importer package (`allowlistJson`, `bundledFiles` in `infra/constructs/ingestion-function.ts`) | `infra/constructs/importer-lambda.test.ts`, `ingestion/aws/allowlist.test.ts` |
| Add or rename an alarm | One of the 9 alarm files in `infra/constructs/` (`infra/AGENTS.md`, "Gotchas"), plus a row in `docs/RUNBOOK.md` | `tests/architecture/alarm-names.architecture.test.ts` |

## Update a dependency

To update a dependency, we run `pnpm update <package>` in the install root that declares it (the repository root, or `frontend/`), and commit the changed lock file. pnpm applies the 7-day release age, so it picks the newest release that is at least 7 days old. A new package needs the Owner's approval. Then we run the green checkpoint (plus the frontend checks for a frontend package, see [Developer getting started](developer-getting-started.md#run-the-green-checkpoint)) and `pnpm audit --prod --audit-level=high` in the changed root, the same command that the `dependency-audit` CI job runs in both roots.

### Maintain vendored assets

We store 2 third-party assets in the repository, because the docs must render offline and behind a firewall. No package manager tracks them, so `pnpm audit` cannot see them, and a refresh is a manual copy.

| Asset | Version | Detail |
|---|---|---|
| `docs/javascripts/mermaid.min.js` (3,565,102 bytes) | Mermaid 11.16.0, the version string in the bundle | It loads before the theme's own loader, which stops the theme from fetching Mermaid from unpkg at view time |
| `docs/stylesheets/fonts/*.woff2` and `docs/stylesheets/fonts.css` | Inter and IBM Plex Mono, latin and latin-ext subsets | Downloaded from Google Fonts by `node scripts/vendor-fonts.mjs`, which needs network access and which you run by hand to refresh |

## Docs to update with a change

### Pages to update for each kind of change

Where a test checks the update, it fails when you forget a page. Where no test exists, you must remember the page yourself. After the updates, run the green checkpoint as [Developer getting started](developer-getting-started.md#run-the-green-checkpoint) describes.

| The change | Pages to update | The check that fails if you forget |
|---|---|---|
| Add a source file | The `AGENTS.md` of its folder when the file is a new kind of thing there; run `pnpm run explorer` (see [Update the repo explorer](#update-the-repo-explorer-and-walkthrough-players)); the pre-commit hook runs it too. | `tests/repo-explorer-drift.test.ts` fails on a tracked file with no entry or a `key` symbol missing from its file. |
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
| Add or change an ADR | The ADR file from the [template](adr/template.md) and the rules in the [writing style](writing-style.md); its row in the [ADR index](adr/index.md); its menu entry. | `zensical build --strict` and `tests/docs-site-links.test.ts` |
| Make a decision | The commit message, which says what we decided and why; and an ADR when the decision is hard to reverse, created from the [ADR template](adr/template.md). An open question that the decision closes leaves the [owner actions](system/status-and-risks.md#owner-decisions-and-actions). | No check: you must remember. |
| Confirm a behaviour in a live account, or close a risk | [Status and risks](system/status-and-risks.md), the page that lists status, with the evidence. | No check: you must remember. |

### Where each fact is written

Each fact has one home page, and other pages link to that page instead of repeating the fact ([Writing style](writing-style.md#pages-and-links)).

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
| Question path limits: stage throttle, reserved slots, Lambda timeout, question length, the Backstage limits and deadline | [Question path reference](system/question-path-reference.md#limits-on-the-question-path) | `infra/constructs/query-api-construct.ts`, `src/modules/serving/query-handler.ts`, `frontend/packages/backstage-plugin-ask-hiba-backend/src/router.ts` |
| Retention of logs, feedback, conversations, queues and old S3 versions | [Personal data and retention](system/data-flow-inventory.md) | the stacks and `src/implementations/dynamo/` |
| The metadata budget | [Sync reference](system/sync-reference.md#stage-4-index) | `ingestion/core/metadata.ts` |
| The embedding dimensions | [Sync reference](system/sync-reference.md#stage-3-embedding) | `EMBEDDING_DIMENSIONS` in `contracts/runtime-constants.ts` |
| Semantic chunking settings | [ADR-0021](adr/0021-both-knowledge-base-data-sources-use-semantic-chunking.md) | `infra/constructs/s3-vectors-kb-construct.ts` |
| The company corpus size | [Sync reference](system/sync-reference.md#limits-on-the-sync-path-at-company-size) | none |
| The starter Evaluation set size | [Requirements](system/requirements.md) | `eval/evaluation_set.json` |
| The wording of every chat message | [Chat messages](system/chat-messages.md) | `frontend/packages/backstage-plugin-ask-hiba/src/chat/`, `src/modules/answering/answer-policy.ts` |
| What works in a live account and what is outstanding | [Status and risks](system/status-and-risks.md) | none |
| Cost control failures and their gaps | [Cost](system/cost.md#what-the-limits-do-not-cover) | `infra/constructs/cost-control-construct.ts` |
| The probe commands and their R ids | [Probe recipes](probe-recipes.md) | none |

The facts in the table below are written on more than one page on purpose: a procedure step needs the value, a quoted message or script output contains it, a calculation uses it, or an operations page tells the Owner how long to wait. When you change one of these values, update the home page and every page in the last column.

| Fact | Also stated on, and why |
|---|---|
| The sync schedule hours | [AWS architecture](system/architecture.md#how-a-sync-keeps-the-index-up-to-date), [Publish a page](system/journey-content-owner.md) (the wait for an answer), [Operations](operations.md) and [Failure modes: document path](system/failure-modes-document-path.md) (when the sync resumes), [Importing and indexing](system/importing-and-indexing.md#how-the-sync-keeps-the-index-up-to-date) (the schedule labels). `tests/doc-drift.test.ts` fails on a wrong hour in any page. |
| Sync timing | [Alarms](RUNBOOK.md) (what each alarm means and when the lock frees), [Operations](operations.md) and [Failure modes: document path](system/failure-modes-document-path.md) (how long a source stays locked), [Sync reference](system/sync-reference.md#sync-machines-state-by-state) (the state and resource labels). The [configuration reference](deploy/configuration-reference.md#import-rate-and-concurrency) uses the batch size and the 60 s headroom in its concurrency rule. |
| Import rates and the highest concurrency | [1. Prepare](deploy/prepare.md) (what the defaults mean when the Owner gives numbers); [Failure modes: document path](system/failure-modes-document-path.md) (the rule per source). |
| Daily cap code default 40 | [Update the dev account](deploy-dev-from-a-laptop.md) (the quick check output) and `scripts/quick-check.mjs`, which prints it. |
| Grounding threshold 0.6 | [Update the dev account](deploy-dev-from-a-laptop.md) and [Set up a new dev account](new-dev-account.md) (the `--context` flag); [ADR-0008](adr/0008-every-answer-passes-1-grounding-check-and-a-refusal-is-a-normal-reply.md) (the reason for the value). |
| Production cap 125 and budget 263 USD; conversation window 6; 20 passages to the model and 100 Rerank candidates; temperature 0.2 and 800 output tokens; 512 tokens per chunk; 4,000 characters; 25 s | [Cost](system/cost.md) (the inputs of the cost calculation). |
| The reranker model that dev and production use (home: [Configuration reference](deploy/configuration-reference.md), the `rerankerModelArn` row) | [1. Prepare](deploy/prepare.md) (the production setup and the Marketplace steps for the model), [Set up a new dev account](new-dev-account.md) (the dev setup, which links to those steps), and [Cost](system/cost.md) (the Rerank price row). |
| Budget defaults 84 and 20 USD; conversation window 6 | [1. Prepare](deploy/prepare.md) (when to keep the default, and the follow-up cost rule). |
| The budget rules: monthly (`dailyCap` × 30 × 0.07 USD, keep 84 if ≤ 84) and daily (`dailyCap` × 0.07 USD, keep 20 if ≤ 20) (home: [Cost](system/cost.md#daily-question-cap-spend-stop-and-monthly-budget)) | [1. Prepare](deploy/prepare.md) (the Owner computes production budgets); [ADR-0007](adr/0007-3-independent-layers-control-the-cost-of-the-whole-project.md) (the reason for the rule). |

## Update the repo explorer and walkthrough players

The [repo explorer](system/repo-explorer.html) is generated from 3 files in `scripts/repo-explorer/`, and the walkthrough players come from `docs/javascripts/players.js`. Edit the file that owns the part you changed.

- `map.json` holds the Files tab. Each entry has a `path`, a `type` (`file` or `folder`), a `summary`, `details` and a `key` list of symbols (or test titles, or headings for a Markdown file) that occur in that file.
- `code-path-map.json` holds the Code path map tab. Each citation names a file and an anchor string that must occur on exactly 1 line of that file.
- `template.html` holds the views and their text.

| What you want to change | File to edit | Rebuild needed |
|---|---|---|
| Files tab entries and descriptions | `scripts/repo-explorer/map.json` | Yes |
| Code path map nodes, edges or single-line code anchors | `scripts/repo-explorer/code-path-map.json` | Yes |
| Explorer tabs, layout or overview links | `scripts/repo-explorer/template.html` | Yes |
| Interactive walkthrough scenarios and steps (`question`, `sync`, `ops`) | `docs/javascripts/players.js` | No |
| Walkthrough player styling and colour tokens | `docs/stylesheets/players.css` | No |

1. Edit the source file from the table. To embed a player slice on a docs page, add a `div` with `class="hiba-player"`, `data-player` set to `question`, `sync` or `ops`, and an optional comma-separated `data-steps` list (for example `data-steps="lock,child"`).
2. Run `pnpm run explorer` after you add, rename or delete a file, or edit `map.json`, `code-path-map.json` or `template.html`. The command adds an entry for each tracked file that has none, removes each entry for a path that git no longer tracks, rebuilds `docs/system/repo-explorer.html`, and lists the entries that still say `TODO: describe this file.`. A new entry takes its summary from the first sentence of the file's leading comment (or the first heading of a Markdown file), so replace it when it does not describe the file, and fill in `details` and `key` by hand. After a JSON edit, run `pnpm run format` first.
3. Verify the citations, player embeds, player paths and site links:

   ```bash
   pnpm exec vitest run tests/repo-explorer.test.ts tests/docs-site-links.test.ts tests/docs-site-css.test.ts
   zensical build --strict
   ```

   To inspect the result in a browser, run `zensical serve` and open the Repo explorer from the site menu.

The pre-commit hook (`scripts/git-hooks/pre-commit`, installed by `pnpm install`) runs the same sync, stages `map.json` and the page, and prints a warning for each placeholder summary. It blocks the commit only when a `key` symbol or a symbol that the [Code tour](system/code-tour.md) cites no longer occurs in its file, because a sync cannot fix that: correct the symbol in `map.json` or in the tour.

## Where a new page goes

A new page goes in the menu section whose readers ask its question, with a menu entry in `mkdocs.yml`, a link in its section under All pages on the [docs home](index.md), and at least one link from another page. `tests/docs-site-links.test.ts` fails when one of the 3 is missing.

| Section | The page answers a question of |
|---|---|
| Start here | every new reader; this section holds 3 pages, and a new page goes here only when it replaces one of them |
| Use HIBA | an employee, a content owner or a person who calls the API |
| How it works | a developer or Owner who wants to know how a part works or what it costs |
| Deploy | the Owner, who configures and deploys the production account |
| Develop | a developer who changes the code or the dev account |
| Operate | the Owner when an alarm fires or a procedure is needed |
| Decide | the Owner, who decides scope, cost and risk |
