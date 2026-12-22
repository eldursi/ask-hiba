# infra/ - CDK infrastructure rules

Follow root `AGENTS.md`. For stack architecture, AWS resources, alarms and scripts, read `../docs/system/code.md`, `../docs/system/aws-resources.md`, `../docs/when-you-change-something.md` and `../docs/RUNBOOK.md`.

## Rules

- **Cross-area boundary:** `infra/` uses `import type` only from `../src/` (construct `ENTRY` path strings are fine). Any runtime value shared with Lambda or ingestion lives in `../contracts/`.
- **Query Lambda settings:** Add a new setting in `../contracts/query-settings.ts` (+ valid/bad samples in `../contracts/query-settings.test.ts`), consume `settings.<key>` in `../src/compose.ts` or the construct, and for production settings add it to `deployment-config.ts` and `../docs/deploy/configuration-reference.md`.
- **Region & model checks:** Every stack calls `assertEuWest1` (`region.ts`). `rerankerModelArn` accepts only a foundation-model ARN in `eu-central-1` (`parseRerankerModelArn` in `config.ts`) and grants `bedrock:Rerank` on `*` only when set.
- **Alarms:** An alarm whose subject is silence must set `TreatMissingData.BREACHING` (`constructs/ops-alarm.ts`). Use `logEventAlarm` for literal log terms. Any added or renamed alarm updates `../tests/architecture/alarm-names.architecture.test.ts` and `../docs/RUNBOOK.md`.
- **Unit tests:** Single-construct tests live next to their file as `<file>.test.ts`; whole-stack and architecture tests live in `../tests/`.

## Gotchas

- **Stateful replacements:** Changing a construct ID on a stateful resource changes its logical ID and triggers CloudFormation replacement. Changing `embeddingModelArn` (required, no code default; dev reads `cdk.json`), chunking, vector dimension, metric or `nonFilterableMetadataKeys` replaces the KB or index and collides with the fixed name (root `AGENTS.md`, "Cannot change in place").
- **Custom resources that must stay intact:**
  - `GroundingGuardrail` (`constructs/query-guardrails.ts`) uses a custom resource to set the Standard tier; every update must send the full policy including `tierConfig` or AWS resets it to Classic.
  - `TextSearchConfig` (`constructs/s3-vectors-kb-construct.ts`) configures `AMAZON_BEDROCK_TEXT` full-text search via `UpdateMetadataConfiguration` because the CloudFormation update handler fails.
- **Guardrail versioning & fallback:** Never set `GuardrailVersion` `Description` by hand — `ioGuardrailVersionDescription` fingerprints `OUTPUT_PII_ENTITIES` (no `NAME`, `EMAIL`, `PHONE` or `USERNAME`), content filter strengths and both blocked messages so CloudFormation publishes new versions. Keep `IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE` (`../contracts/runtime-constants.ts`) identical to the guardrail text in `constructs/query-guardrails.ts`. Input-output guardrail has no denied topics.
- **Bundled allowlists:** Never put `gitlabProjects` or `confluenceSpaces` in Lambda `environment` (4 KB limit). Always pass them via `bundledFiles` (`allowlistJson(...)`) to `importerFunction` / `ingestionFunction` as `allowed-projects.json` and `allowed-spaces.json`.
- **Ingestion Lambda bundling:** Every ingestion Lambda comes from `ingestionFunction` (`constructs/ingestion-function.ts`): Node 24, `externalModules: []` (SDK bundled), `keepNames: true` (error class names reach Step Functions), handler always `index.handler`. Find functions in templates by construct ID or env, not handler.
- **Sync lock expiry & timing:** Ownership expiry (`IMPORT_LOCK`, `INDEX_LOCK`) and all sync timeouts live in `constructs/sync-timing.ts`; ownership is fixed and never renewed (ADR-0022). `ImportDurationAlarm` must sit between worker stop time (timeout minus `TIME_MARGIN_MS`) and the importer timeout.
- **Query API & budgets:** The query role holds no `bedrock:Retrieve`. Raise `STAGE_THROTTLE_RATE` / `STAGE_THROTTLE_BURST` together with `QUERY_RESERVED_CONCURRENCY`; keep gateway `THROTTLED` kind in `GATEWAY_ERROR_KINDS`. CORS `OPTIONS` route exists only when `allowedOrigins` is set (must allow `x-rag-session-id`). Keep `cloudWatchRole: false`. Cost widgets price tokens from `../deployment/unit-prices.json` (missing model warns and omits cost widgets).
- **Deploy parity:** `scripts/deploy-production.ts` synthesises once into `cdk.out`, hashes it and passes `--app cdk.out` to `diff` and `deploy`; `deploy:review` refuses non-`ENHANCED` production vector index mode. Laptops deploy dev only via `../scripts/deploy-dev.sh`.
