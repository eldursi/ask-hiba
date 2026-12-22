# tests/ - repo-level test rules (vitest)

## Placement

- `architecture/*.architecture.test.ts`: architecture rules (name the pinned rule, ADR or D-entry on line 1; changes to assertions require an ADR per root rule 9).
- `tests/*.test.ts`: whole-stack CDK synth, repo/doc guards, deploy scripts and cross-area contracts.
- Unit tests: co-located as `<file>.test.ts` in `../src/`, `../contracts/`, `../infra/`, `../ingestion/` and `../eval/` (`../vitest.config.ts`). Opt-in live suites live in `../ingestion/tests/live/`; frontend tests live in `../frontend/packages/*/test/`.

## Required shared helpers (`support/`)

- `support/synth.ts`: reuse `synthIngestion`, `synthRetrieval`, `synthStacks`, `queryLambda`, `queryLambdaEnv`, `policyStatements`, `asDeployedEnv`, `grantCovers` and `PRODUCTION_CONTEXT`.
- `support/test-app.ts`: create every CDK `App` via `testApp()`/`testOutdir()` (isolated outdir, `embeddingModelArn` injected, `NO_BUNDLING` default; `test-app-outdir.test.ts` rejects bare `new App(`).
- `support/bundled-synth.ts`: use when inspecting real esbuild Lambda bundles (`'aws:cdk:bundling-stacks': ['**']`).
- `support/deployment-fixture.ts`: use `FILLED_CONFIG` for production config fixtures instead of reading Owner-owned `deployment/production.json`.

## Rules & gotchas

- Assert behaviour or synthesised output; read source text only when no runtime link exists, and document why in the test.
- Live Markdown is checked by doc tests: write `pnpm` (never the old package manager command) and cite only existing repo paths (`doc-cited-paths.test.ts`).
- Preserve `DEPLOYER.md`, `docs/deployer-guide.md` and the `DEPLOYER-FILL` marker (pinned by tests and scripts).
