# Source import (`ingestion/`)

The importers copy GitLab Markdown and Confluence page text into the Corpus bucket, and the Knowledge Base's S3 connector indexes them. Bedrock does the chunking and embedding, so this folder does neither. One shared scope run serves every source, and each source adds only its adapter. The code is TypeScript on Node.js ([ADR-0025](../docs/adr/0025-ingestion-runs-on-nodejs.md)), and the state design is [ADR-0026](../docs/adr/0026-ingestion-keeps-the-state-of-each-project-or-space-in-1-file.md).

[ImportSource](../docs/system/importing-and-indexing.md#how-importsource-imports-a-source) runs 1 execution per source on a schedule, and a complete or safe import sends 1 index request to a queue, which starts IndexSource ([ADR-0022](../docs/adr/0022-each-source-import-ends-with-a-queued-index-request.md)). [Sources and tokens](../docs/sources-and-tokens.md) covers what each source needs, and agent rules for this folder live in [`AGENTS.md`](AGENTS.md).

## Front-matter contract

A GitLab page can carry a constrained subset of YAML front matter, not general YAML:

```yaml
---
title: Deploy Runbook
identifiers: service-repo:payments-api, route:/checkout
---
```

`identifiers` is a comma list of `kind:value`. The kind must be one of `jira-key`, `feature-flag`, `route` and `service-repo` (`IDENTIFIER_KINDS` in `core/gitlab-content.ts`, `identifierKinds` in `../contracts/document-metadata.contract.json`). An unknown kind is dropped.

## Lambda environment and allowlists

The full list of importer environment variables (`../contracts/ingestion-env.ts`) is maintained in the [configuration reference](../docs/deploy/configuration-reference.md). A missing required variable fails at cold start, and `aws/clients.ts` pins every AWS client to `eu-west-1` rather than reading `AWS_REGION`.

The allowlists are bundled files rather than environment variables because Lambda environment variables cap at 4 KB in total. GitLab reads `allowed-projects.json` and Confluence reads `allowed-spaces.json`, written at synth time from CDK context `gitlabProjects` and `confluenceSpaces`. A missing, empty or malformed file throws at cold start (closed by default; reader `loadAllowlist` in `aws/allowlist.ts`, [ADR-0010](../docs/adr/0010-the-corpus-holds-only-content-that-every-employee-can-read.md)).

## Adding a source

A third source needs all of these in 1 change:

1. An adapter in `core/<source>-scope-adapter.ts`, its content module, its client in `sources/` and its handler in `handlers/`.
2. Its name in `SYNC_SOURCES`, its prefix in `SOURCE_PREFIXES` and its allowlist file in `ALLOWLIST_FILES` (all in `../contracts/runtime-constants.ts`), and its defaults in `SOURCE_IMPORT_DEFAULTS` (`../infra/source-import-settings.ts`).
3. A `SOURCE_IMPORTS` entry (handler, allowlist file, S3 keys) in `../infra/constructs/importer-lambda.ts`.
4. In `../infra/ingestion-stack.ts`: an `ImporterLambda`, a `branches` entry (`SyncBranch[]`, from `../infra/constructs/sync-steps.ts`) and a data source id.
5. Its env names (base URL, secret ARN) in `../contracts/ingestion-env.ts`, and its prefix in `INDEXED_PREFIXES` (`../infra/config.ts`). Also check the source folder list that `../infra/constructs/index-machine.ts` leaves out of the index Lambda assets.
6. Deployment settings: the context keys for its list and base URL in `../infra/deployment-config.ts`, its entry in `freshnessSources`, its token secret and `sourceImportSettings` in `../infra/ingestion-stack.ts`, and (if dev sync tests cover it) `SourceMock` in `../infra/constructs/source-mock-construct.ts`.
7. Documentation: [Sources and tokens](../docs/sources-and-tokens.md) and [configuration reference](../docs/deploy/configuration-reference.md).
8. Tests: `../tests/architecture/sync-alarms`, `../tests/architecture/sync-cadence`, `../tests/architecture/sync-machines` and `../tests/architecture/alarm-names` (+5 alarms per source: `<Source>ImportErrorsAlarm`, `DurationAlarm`, `HeldBackAlarm`, `StaleProjectAlarm` and `IndexSourceSourceFreshnessAlarm<source>`), `../infra/constructs/index-machine.test.ts`, `../tests/ingestion-engine-synth.test.ts` and a source-isolation case in `source-isolation.test.ts`.

## Tests

Run unit tests with `pnpm exec vitest run ingestion` (included in `pnpm run check`) and coverage with `pnpm run test:coverage:ingestion`.

Opt-in live suites in `tests/live/` skip unless their environment variables (`ASK_HIBA_LIVE_BUCKET`, `ASK_HIBA_LIVE_TABLE`, or `ASK_HIBA_LIVE_GITLAB_*` / `ASK_HIBA_LIVE_CONFLUENCE_*`) are set for the dev account. Each file header gives its command, for example `ASK_HIBA_LIVE_BUCKET=<dev corpus bucket> AWS_PROFILE=<dev profile> pnpm exec vitest run ingestion/tests/live/scope-run`. Do not set `LIVE_SCOPE`, `LIVE_PREFIX` or `LIVE_CURSOR` yourself: the scope-run suite passes them to `ingestion/tests/live/support/scope-memory-child.ts`, a child process that runs the scope run on a 10,000-document state file at a 300 MB heap limit. `LIVE_PREFIX` is the suite's `live-test/<uuid>/` S3 prefix, `LIVE_SCOPE` is the scope name and `LIVE_CURSOR` is the starting cursor as JSON.

All pages: [docs home](../docs/index.md).
