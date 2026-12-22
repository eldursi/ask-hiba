# tests/ - repo-level test rules (vitest)

Follow root `AGENTS.md`. Run all tests with `pnpm run test` (or one file with `pnpm exec vitest run <path>`).

## Placement

- `architecture/*.architecture.test.ts` — architecture rules; change only with an ADR (root `AGENTS.md` rule 9). Line 1 must name the rule, ADR or D-entry it pins.
- `tests/*.test.ts` — whole-stack CDK synth, repo/doc guards, deploy scripts and cross-area contracts.
- Unit tests sit next to their code as `<file>.test.ts` in `../src/`, `../contracts/`, `../infra/`, `../ingestion/` and `../eval/` (`../vitest.config.ts`). Opt-in live suites live in `../ingestion/tests/live/`; frontend tests live in `../frontend/packages/*/test/`.

## Required shared helpers (`support/`)

- `support/synth.ts` — use `synthIngestion`, `synthRetrieval`, `synthStacks`, `queryLambda`, `queryLambdaEnv`, `policyStatements`, `asDeployedEnv`, `grantCovers` and `PRODUCTION_CONTEXT` instead of writing a new synth helper.
- `support/test-app.ts` — always create a CDK `App` via `testApp()`/`testOutdir()` (isolated outdir, `embeddingModelArn` injected, `NO_BUNDLING` by default); `test-app-outdir.test.ts` fails on bare `new App(`.
- `support/bundled-synth.ts` — use for tests that inspect real esbuild Lambda bundles (`'aws:cdk:bundling-stacks': ['**']`).
- `support/deployment-fixture.ts` — use `FILLED_CONFIG`; never read `deployment/production.json` in tests (Owner-owned).
- `support/repo.ts` (`repoPath`, `walkFiles`), `support/live-docs.ts` (`LIVE_DOCS`, excludes dated ADRs), `support/fake-answer-path.ts`, `support/query-test-values.ts`, `support/spawn-timeout.ts` (`useSpawnTimeout()`), `support/asl-simulator.ts`.

## Rules & gotchas

- Test behaviour or synthesised output. Read source text only when no runtime link exists, and state why in the test.
- Live Markdown files are checked by doc tests: write `pnpm`, never the old package manager command, and cite only existing repo paths (`doc-cited-paths.test.ts`).
- Keep `DEPLOYER.md`, `docs/deployer-guide.md` and the `DEPLOYER-FILL` marker intact (pinned by tests and scripts).
