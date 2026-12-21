# tests/ - repo-level tests (vitest)

Rules: see the root AGENTS.md.

## What lives here
- `architecture/*.architecture.test.ts` - architecture rules. They change only with an ADR, with the exception that root `AGENTS.md` rule 9 names.
- `*.test.ts` - repo guards: CDK synth checks, deploy scripts, docs that must match the code, toolchain, contracts.
- Unit tests do not live here: they sit next to their code, as `<file>.test.ts`, in `../src/`, `../contracts/`, `../infra/`, `../ingestion/` and `../eval/` (`../vitest.config.ts` includes them all).
  What stays here: tests of a whole stack or of several areas, repo and doc guards, deploy-script and `scripts/` tests, and `support/`.
  The opt-in live suites are in `../ingestion/tests/live/`; the frontend tests are in `../frontend/packages/*/test/`.

## Shared helpers (`support/`)
- `synth.ts` - `synthIngestion`, `synthRetrieval`, `synthStacks` build the 2 stacks; `queryLambda` and
  `queryLambdaEnv` find the 1 query Lambda (the function with `CONVERSATION_TABLE_NAME`); `policyStatements`,
  `asDeployedEnv`, `grantCovers`, `PRODUCTION_CONTEXT`. A new synth test uses these, not its own copy.
- `test-app.ts` - `testApp(props)` and `testOutdir()`, the 1 way to make a CDK `App` (or to call `buildApp`): its own `outdir`, removed when the test file ends (D-232).
  It adds `embeddingModelArn` (`TEST_EMBEDDING_MODEL_ARN`) to every context, because the setting is required; a test can override it.
  `NO_BUNDLING` (context `aws:cdk:bundling-stacks: []`) skips esbuild for the bundled Lambdas; `testApp` sets it. A test that reads a bundle sets `'aws:cdk:bundling-stacks': ['**']` (`../infra/constructs/importer-lambda.test.ts`; its helpers are in `bundled-synth.ts`).
  `test-app-outdir.test.ts` fails on any `new App(` without an `outdir`.
- `bundled-synth.ts` - `synth(context)` builds the ingestion stack with real esbuild bundling and returns the bundle files; `coldStart` runs a bundled `index.js` the way Lambda does. For tests that read a bundle.
- `deployment-fixture.ts` - `FILLED_CONFIG` and the writer of a production deployment config for a test; no test reads `deployment/production.json`, which the Owner owns.
- `repo.ts` - `repoPath` and `walkFiles`, the 1 directory walk for tests that scan the repo.
- `live-docs.ts` - `LIVE_DOCS`, the Markdown files that describe the system now. Dated records (the ADRs) are
  excluded by path. A new doc check reads `LIVE_DOCS`.
- `fake-answer-path.ts` - the test-only wiring of the query answer path from the fakes in `src/implementations/fake/` (`src/AGENTS.md`).
- `query-test-values.ts` - values that the module tests share for the facts the Lambda edge always sets, such as `TEST_DEADLINE_MS`.
- `spawn-timeout.ts` - `useSpawnTimeout()`, the 1 home for the timeout of tests that spawn a real process.
- `asl-simulator.ts` - `simulate` runs a synthesized Step Functions definition with mocked Task results;
  `definitions` reads it from a template. Its own tests: `asl-simulator.test.ts`. An unsupported ASL field
  throws: extend the simulator and its test.

## Entry points
- All: `pnpm run test` (part of `pnpm run check`). One file: `pnpm exec vitest run <path to the .test.ts>`.

## Where each rule is pinned
- Layering (rule 3): `architecture/no-aws-in-core` (also: `infra/` and `scripts/` import only types from `src/`; it reads production code, so a test next to core code may import the SDK for error classes and types), `architecture/interface-fake-coverage`.
- EU only (rule 1): `architecture/region`; model Region check: `../infra/model-region-check.test.ts`, `model-region-check-cli.test.ts`, `model-config.test.ts`.
- Answer check (rule 5): `architecture/guardrail-version`, `architecture/query-api-iam`.
- Query Lambda env (D-104): `architecture/env-contract`, `../contracts/query-settings.test.ts`, `no-env-reads-in-src`; hybrid search: `hybrid-retrieval-wiring`, `hybrid-search-index`.
- Wire contract: `architecture/query-response-contract` (backend half), `wire-contract-frontend`, `serving-route-contract`. `backstage-plugin-wire-contract` pins the backstage plugin's concurrency and timeout limits to the query Lambda's concurrency and timeout.
- Cost (rule 6): `architecture/cost-controls`, `../infra/lambdas/budget-watcher/index.test.ts`, `silent-limits` (stage throttle, concurrency).
- Access (rule 8): `architecture/query-api` (API entry shape, modes list), `../infra/api-protection.test.ts` (what each mode synthesizes).
- Stacks: `architecture/stack-ownership`, `architecture/wiring`, `stack-namespace`, `static-stacks`, `production-data-protection`.
- Sync machines, 1 home per fact: ImportSource paths and wiring in `architecture/sync-machines`; IndexSource paths in
  `../infra/constructs/index-machine.test.ts`; the commit and release graph in `architecture/source-record`; timing numbers in
  `../infra/constructs/sync-timing.test.ts` (settings, history and time bounds, D-265); deployed cadence and the schedule in `architecture/sync-cadence`; alarms in `architecture/sync-alarms`; the fixed machine names and each machine role's trust policy in `sync-machine-trust-synth` (D-339).
  Importers: `ingestion-engine-synth`; the bundled allowlists: `../infra/constructs/importer-lambda.test.ts`, `../infra/constructs/cleanup-lambda.test.ts`.
- Ingestion code (`../ingestion/`): its unit tests sit next to the code (`../ingestion/core/`, `aws/`, `handlers/`, `sources/`); the live suites in `../ingestion/tests/live/` are opt-in and
  need a dev bucket or table (see `../ingestion/AGENTS.md`). There is no Python and no oracle test: `no-python-ingestion` fails on a `.py` file.
- Alarms: `architecture/alarm-names` pins the alarm logical ids and a runbook row per id (D-114, D-115);
  `architecture/observability` and `architecture/sync-alarms` check their properties; `alarm-log-terms` checks that each importer log term has a metric filter and an alarm, or is named log-only.
- Deploy tooling: `../infra/deployment-config.test.ts`, `deploy-production`, `deploy-script-cli`, `deploy-checks-cli`,
  `../infra/production-deploy-guard.test.ts`, `block-non-dev-deploy-hook`, `quick-check-script`, `live-eval-script`.
- Docs tied to code: `doc-drift` (sync hours, CI jobs, configuration-reference keys and defaults), `deploy-guide` (the dev update and new-account pages), `doc-unsafe-commands`, `bruno-collection`,
  `repo-explorer` (the explorer map names every file of the working tree, staged or not; the page equals its build; every `hiba-player` embed and `players.js` code path is valid),
  `doc-cited-paths` (every live docs, README and AGENTS.md page cites only paths that exist), `docs-site-links` (every docs page is in the menu, on the docs home and linked from another page; non-docs Markdown relative links and heading anchors resolve), `docs-site-css` (home role-card CSS, inline code wrapping and vendored web fonts).
  Which pages a change touches: `../docs/when-you-change-something.md`.
- Repo hygiene: `no-python-ingestion`, `no-committed-credentials`,
  `one-home-constants`, `lambda-handler-targets`, `toolchain-pnpm`, `toolchain-version`, `toolchain-check-script`.
- Legacy naming: Owner and Deployer were merged into one **Owner** role (`../GLOSSARY.md`). Keep `DEPLOYER.md`, `docs/deployer-guide.md`, and the `DEPLOYER-FILL` marker (pinned by tests and scripts); clean up remaining `deployer` comments in `tests/` and `infra/` when touching those files.

## Gotchas
- A new architecture rule goes in `architecture/` and its first line names the rule, ADR or D-entry it pins.
- Test behaviour or synthesized output. Read source text only where no runtime link exists, and say so in the test.
- A live Markdown file is checked by the doc tests. Write `pnpm`, never the old package manager command (D-46).
