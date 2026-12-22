# infra/ - CDK app, deploy scripts, production config

Rules: see the root AGENTS.md.

## What lives here
- `app.ts` - the CDK entry point. `buildApp(context)` builds `RagIngestionStack` and `RagRetrievalStack`.
  `RagDocsStack` (`docs-stack.ts`) needs `--context docsStack=true`.
- `ingestion-stack.ts` - Ingestion: the Corpus bucket, S3 Vectors KB, importers (1 `ImporterLambda` per
  source in `SOURCE_IMPORTS`, both always created, `constructs/importer-lambda.ts`), the 2 sync machines
  (ImportSource, IndexSource, ADR-0022, D-265), the `SyncNoRedrive` managed policy, ops topic.
- `retrieval-stack.ts` - Answering: `/query`, 2 guardrails (grounding, always Standard, and the in-call `InputOutputGuardrail`;
  context `guardrailTier`), cost guard, audit log, dashboard, the `ConversationTable` (Converse-path follow-ups:
  pk `sessionId`, TTL 24 h, `GetItem` and `PutItem` only), and the feedback email: the `FeedbackTable` stream feeds
  1 EventBridge Pipe to the ops topic, with its DLQ and `FeedbackNotifyDlqAlarm` (`constructs/feedback-notify-construct.ts`,
  always created; D-270).
- `constructs/` - 1 construct per concern. `lambdas/` - the Budget watcher, the opt-in scheduled answer-quality run
  (`eval-runner`, context `evalSchedule`). Every KB is native CloudFormation (rule 12). The Bedrock custom
  resources: `InvocationLoggingConstruct` (context `invocationLogging=on`), because CloudFormation has no type for
  that setting, and `GroundingGuardrail` (`constructs/query-guardrails.ts`, D-291), because CloudFormation cannot set
  the grounding tier. It sends the full policy, `tierConfig` included, on every update; an update without it resets the
  tier to Classic. Move it back to `CfnGuardrail` when CloudFormation has the property. `S3VectorsKbConstruct` has 1 `AwsCustomResource`, `TextSearchConfig`: it calls the S3 Vectors
  `UpdateMetadataConfiguration` to make `AMAZON_BEDROCK_TEXT` full-text searchable, because the CloudFormation update
  handler for that property fails. It configures the index, not a KB, so rule 12 holds. Move it back to the
  native property when the handler works.
- The dashboard prices model tokens from `../deployment/unit-prices.json`; a model without a price there
  gets no cost widgets and a synth warning.
- `config.ts` - the other context parsers and `assertEuModelArn` (rule 1); the query settings parse in `../contracts/query-settings.ts`. `deployment-config.ts` - the production config contract.
- `api-protection.ts` - the `apiProtection` registry: `none` (default, ADR-0020) and `secret-header`
  (a `ProxySecret` secret and the `x-rag-shared-secret` check, ADR-0020). An unknown mode fails synth.
- `region.ts` - `assertEuWest1`, the one region check for every stack.
- `deployment-name.ts` - context `deploymentName`, the dev branch copy: `scopedName(scope, base)` puts the suffix on a fixed physical name (stack, Knowledge Base, audit log group, API, guardrails, anomaly monitor, metric namespace). A new fixed name must go through it; `../tests/deployment-name.test.ts` fails otherwise. Names that CloudFormation generates need nothing. `../scripts/deployment-name.sh` gives the dev scripts the same suffix.
- `model-region-check.ts` - the deploy-time model region check. Synth makes no AWS call.
- `../scripts/`:
  - `toolchain-check.sh` - the toolchain check.
  - `deploy-dev.sh` - dev pre-deploy checks, diff and deploy (the only laptop deploy path).
  - `deploy-production.ts` - `validate`, `review`, `deploy` (deploy runs in GitLab CI only).
  - `grounding-guardrail-check.ts` - the read-back of the published grounding guardrail that `deploy-production.ts` runs.
  - `quick-check.mjs` - the quick check of a deployed API (`pnpm run quick-check`).
  - `try-it.sh` - the manual wizard for the dev stack; needs `EXPECTED_ACCOUNT_ID` (`../docs/deploy-dev-from-a-laptop.md`, "Try it with the wizard").
  - `lint-mermaid.mjs` - Mermaid lint in `pnpm run check`. `lint-cfn.mjs` - synthesises the 3 CDK contexts and runs `cfn-lint` (`pnpm run lint:cfn`, `pnpm run synth:cfn`). `vendor-fonts.mjs` - downloads the docs fonts.
  - `block-non-dev-deploy.sh` - Claude Code hook that blocks deploy commands other than `deploy-dev.sh`.
- `../deployment/production.json` - the reviewed production context. It holds no secrets.

## Entry points
- Synth: `pnpm run synth` (repo root) runs `app.ts`. Tests call `buildApp(context)`.
- Dev deploy (repo root): `./scripts/deploy-dev.sh` (preview), `--checks`, `--deploy`.
- Production: `pnpm run deploy:validate`, `deploy:review`, `deploy:production` (see `../docs/deployer-guide.md` and
  `../deployment/README.md`). The GitLab CI jobs and their checks: `../docs/ci-pipeline.md`. The remote of this repository is GitHub, so `.gitlab-ci.yml` runs only in the company GitLab copy.

## Links between stacks
- Ingestion to retrieval: `RetrievalStackProps` takes SystemStateTable (CDK id `FreshnessTable`, ADR-0024) and the sources, the ops topic,
  and for hybrid search the vector index ARN and the KB's embedding model ARN.
- Infra to Lambda code: `import type` only from `../src/` (a construct's `ENTRY` path string is fine). A shared value lives
  in `../contracts/`: header names in `http-headers.ts`, table keys and runtime facts in `runtime-constants.ts`,
  the ingestion Lambda env names in `ingestion-env.ts`.
  Pinned by `../tests/architecture/no-aws-in-core.architecture.test.ts`.
- Infra to the query Lambda: environment variables only. Each setting is 1 row in `../contracts/query-settings.ts`
  (env name, context key, presence, parser with its range, default). `retrieval-stack.ts` parses the context once
  (`parseQueryContext`) and passes `settings` to `QueryApiConstruct`, which writes the env with `toQueryLambdaEnv`;
  the Lambda reads it back with `readQuerySettings`. Pinned by `../tests/architecture/env-contract.architecture.test.ts`
  and `../contracts/query-settings.test.ts`.
- New query Lambda setting: (1) a row in `../contracts/query-settings.ts` and a valid and a bad sample in
  `../contracts/query-settings.test.ts`; (2) use the value: `settings.<key>` in `../src/compose.ts`, or in the construct
  for a synth-only setting. A stack-made value (a resource name or ARN) is a row without a context key, passed in the
  `toQueryLambdaEnv` call. A production setting also needs a row in the key table of `deployment-config.ts` (its
  `parse` reuses the row: `setting('<key>', <JSON type>)`) and a row in `../docs/deploy/configuration-reference.md`.
- ImportSource to importer: 1 Map item per project or space, payload `{source, projectOrSpace, owner}`; the importer returns
  `{status: more | retry | complete | failed, ...}` (`../contracts/sync-protocol.contract.json`, `worker`;
  `../ingestion/core/scope-worker.ts`). The `AcquireImport` state calls the acceptance Lambda to own the source;
  the importer only reads the source lock before each write. The parent releases it natively.

## Tests that pin the rules
- `../tests/architecture/`: `region`, `stack-ownership`, `query-api`, `query-api-iam`, `env-contract`,
  `sync-alarms`, `sync-cadence`, `sync-machines`, `source-record`, `observability`, `cost-controls`, `wiring` (`*.architecture.test.ts`).
- `../tests/static-stacks.test.ts`, `../tests/stack-namespace.test.ts`.
- Tests of 1 file or 1 construct sit next to it as `<file>.test.ts` (`../vitest.config.ts` includes `infra/**/*.test.ts`):
  `deployment-config`, `model-region-check`, `production-deploy-guard`, `api-protection`, the constructs
  `import-batch-steps`, `index-machine`, `sync-timing`, `evaluation-schedule-construct`, `feedback-notify-construct`,
  `invocation-logging-construct`, `query-guardrails`, `importer-lambda`, `cleanup-lambda`, `ingestion-function`,
  and the Lambdas `lambdas/budget-watcher/index.test.ts` and `lambdas/source-mock/index.test.ts` (+ `index.scenarios.test.ts`).
  A test of a whole stack or of several constructs stays in `../tests/`. A test next to a construct builds its stack with the helpers in `../tests/support/`.

## Gotchas
- A changed construct ID on a stateful resource changes its logical ID; CloudFormation then replaces the resource.
- KB chunking, index dimension, metric and non-filterable keys cannot change in place (root `AGENTS.md`). Nor can context
  `embeddingModelArn` (required, no code default; dev reads it from `cdk.json`): a new embedding model replaces the KB and needs a full re-ingest.
- The reranker (context `rerankerModelArn`) lives in eu-central-1, and `parseRerankerModelArn` (`config.ts`) accepts only a
  foundation-model ARN there. Synth (`retrieval-stack.ts`), `deployment-config.ts` and `model-region-check.ts` (which `deploy-dev.sh` and
  `deploy:review` run) all call it, so a reranker in another Region, the other EU Regions included, fails each of them. `bedrock:Rerank` has no resource type, so it is granted on `*`, and only when
  `rerankerModelArn` is set.
- There is 1 answer path, Converse, with hybrid retrieval (D-235). The query role holds no `bedrock:Retrieve`.
- `scripts/deploy-production.ts` synthesizes once per run into `cdk.out`, hashes it, and runs the CDK diff and the CDK deploy on
  that folder with `--app cdk.out`, so CDK acts on the hashed templates. `deploy-dev.sh` follows `deploy-production.ts` for a rolled-back
  first create (ROLLBACK_COMPLETE counts as no stack) and reads the grounding guardrail back after a deploy.
- `scripts/deploy-production.ts` review refuses a production vector index that is not `ENHANCED` (`indexModeVerdict`);
  a first deploy only warns, because a new vector bucket defaults to `ENHANCED`.
- Ownership expiry is fixed, never renewed: `IMPORT_LOCK` and `INDEX_LOCK` in `constructs/sync-timing.ts` hold the values (ADR-0022, D-265).
  The Lambdas read them as `IMPORT_OWNERSHIP_SECONDS` and `INDEX_OWNERSHIP_SECONDS`.
- Every sync timeout, retrier, ownership number, the schedule hours and the freshness window live in `SYNC_TIMING` and its
  neighbours in `constructs/sync-timing.ts`. `constructs/sync-steps.ts` holds the shared parts (`notify`, the index
  request contract, the import owner). `constructs/import-batch-steps.ts` is the child (the project-or-space states).
  `constructs/import-machine.ts` (`ImportSource`) is the import machine, with 1 EventBridge Scheduler
  schedule per source (off until context `syncSchedulesEnabled` is `true`). `constructs/cleanup-lambda.ts`
  (`CleanupLambda`) is the cleanup Lambda; the loop is in `import-machine.ts`. `constructs/index-machine.ts` (`IndexSource`) is the index
  machine, with its SQS request queue, DLQ, consumer (`../ingestion/handlers/index-consumer.ts`), 2 Lambdas
  (`../ingestion/handlers/accept-index-request.ts`, `../ingestion/handlers/finalise-index.ts`) and the freshness alarms (ADR-0022). The CDK
  construct ids are `ImportSource` and `IndexSource`; the importers are `GitLabImport` and `ConfluenceImport` (D-266). Pinned by
  `../tests/architecture/sync-machines.architecture.test.ts` and `constructs/index-machine.test.ts`.
  Per-source rate and concurrency: `sourceImportSettings` in `sync-timing.ts` (context `sourceImport`).
- Each importer's reserved concurrency is its `concurrency` setting (default 1), a cost cap only. The account needs a Lambda concurrency limit of at
  least the value that `../docs/deploy/prepare.md` states at the default `concurrency`; the minimum grows with it.
- Alarms are defined in these files in `constructs/`: `observability-construct.ts`, `feedback-notify-construct.ts`,
  `query-api-construct.ts`, `cost-control-construct.ts`, `importer-lambda.ts`, `import-machine.ts`,
  `index-machine.ts`, `ops-alarm.ts` (`executionAlarms`, for each sync machine), `s3-vectors-kb-construct.ts`.
  Full table: `../docs/RUNBOOK.md`, the alarm table. A new or renamed alarm updates
  `../tests/architecture/alarm-names.architecture.test.ts` and its `../docs/RUNBOOK.md` row (D-114, D-115).
- `model-region-check.ts` runs in `../scripts/deploy-dev.sh --checks` and `pnpm run deploy:review`.
- An alarm whose subject is silence must set `TreatMissingData.BREACHING` (`constructs/ops-alarm.ts`).
- A new alarm on a literal log term: use `logEventAlarm` (`constructs/ops-alarm.ts`), which makes the metric filter
  and the first-event alarm. Every alarm id needs a row in `../docs/RUNBOOK.md` (`../tests/architecture/alarm-names.architecture.test.ts`).
- First-event alarms: `CapReachedAlarm` and `PermanentFailuresAlarm`
  (`constructs/observability-construct.ts`) and `BudgetWatcherUnrecognisedAlarm` (`constructs/cost-control-construct.ts`).
  `GitLabImportDurationAlarm` and `ConfluenceImportDurationAlarm` are threshold alarms (`IMPORT_DURATION_ALARM` in `constructs/sync-timing.ts`): above the
  worker stop point (the importer timeout minus `TIME_MARGIN_MS`, in `../contracts/runtime-constants.ts`) and below the importer timeout (D-266).
- The importer allowlists are bundled files, not env vars (Lambda env vars hold 4 KB in total, 960
  GitLab paths are about 49 KB). Pass them as `bundledFiles` (`allowlistJson(...)`) to `importerFunction` (or `ingestionFunction`):
  `allowed-projects.json` and `allowed-spaces.json` in the package root. Never put a list in `environment`.
  Pinned by `constructs/importer-lambda.test.ts` (importers) and `constructs/cleanup-lambda.test.ts` (cleanup); the reader is `loadAllowlist` in `ingestion/aws/allowlist.ts`,
  which fails at cold start on a missing, empty or malformed list.
- `importerFunction` (`constructs/importer-lambda.ts`) owns the importer timeout (`SYNC_TIMING.importerLambdaTimeout`, the Lambda maximum) and the importer memory (`IMPORT_MEMORY_MB`, which the cleanup Lambda shares).
  The Task timeout and the drain wait in `SYNC_TIMING` are above it.
- Every ingestion Lambda (the importers, the cleanup Lambdas, acceptance, finalisation and the consumer) comes from `ingestionFunction` (`constructs/ingestion-function.ts`, ADR-0025): Node.js 24, entry =
  a file in `../ingestion/handlers/`, esbuild with the SDK bundled (`externalModules: []`) and `keepNames: true`, so
  error names such as `LockLost` and `TransientAwsError` survive in alarms and emails. The handler string is always
  `index.handler`; find a function in a template by its construct id or env, not by handler. `CONTROL_RETRY`
  (`constructs/sync-timing.ts`) retries `TRANSIENT_ERROR_NAME` (`../contracts/runtime-constants.ts`), the name the
  acceptance and finalisation handlers give a transient AWS error. Synth tests skip esbuild
  (`../tests/support/test-app.ts`, `NO_BUNDLING`); those 2 tests and `constructs/ingestion-function.test.ts` bundle for real (`../tests/support/bundled-synth.ts`).
- The output PII list is `OUTPUT_PII_ENTITIES` in `constructs/query-guardrails.ts` (no `NAME`, `EMAIL`,
  `PHONE` or `USERNAME`, D-125). Content filter strengths are `INPUT_CONTENT_FILTERS` and `PROMPT_ATTACK_STRENGTH`;
  the version description fingerprints both lists and the 2 blocked messages.
  `ioGuardrailVersionDescription` puts a fingerprint of that list and the 2 blocked messages in the version description; `Description` is the
  only property that makes CloudFormation publish a new `GuardrailVersion`, so never set it by hand.
- The input-output guardrail has no denied topics (D-155). `converse-generation.ts` reads the blocked-input message by
  exact text as a fallback signal (`IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE` in `../contracts/runtime-constants.ts`); do not change it without the guardrail text in `constructs/query-guardrails.ts`.
- The query API has a CORS OPTIONS route only when context `allowedOrigins` is set; it then allows
  `x-rag-session-id`.
- The stage throttle (`STAGE_THROTTLE_RATE`, `STAGE_THROTTLE_BURST`) is best effort.
  Raise rate and burst together with `QUERY_RESERVED_CONCURRENCY`. A `THROTTLED` gateway response returns a contract body (429, kind `request/rate-limited`);
  that kind is in `GATEWAY_ERROR_KINDS`, which the contract architecture test reads.
- The cost budget filter works only when the `project` cost-allocation tag is active in Billing.
- A laptop deploys dev only. Production runs only in GitLab CI.
