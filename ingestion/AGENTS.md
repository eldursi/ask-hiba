# ingestion/ - source import and the index path (TypeScript on Node.js, ADR-0025)

Rules: see the root AGENTS.md. The state design is ADR-0026. A **scope** is 1 GitLab project or 1 Confluence space.
The **state file** is the 1 JSON object per scope in S3 that holds everything the sync remembers about that scope.
The [README](README.md) in this folder is a short pointer for people. The front-matter contract, the Lambda environment and the allowlist files are below.

## Layout
The folders follow the layering rule. Only `aws/` and `handlers/` touch the AWS SDK or the environment.
- `core/` - the sync rules. No AWS SDK, no environment, no HTTP.
  - `plan.ts` - the pure planner: removals, refs to fetch, held-back skips, due retries, and the write order of 1 document.
  - `scope-file.ts` - the open state file of 1 scope: the owner mark, the state file reads and writes, recovery, and the start of a call (list and plan).
  - `scope-run.ts` - the scope run: `runScope`, batches of `BATCH_SIZE` documents, corpus writes, the end of a listing.
  - `scope-worker.ts` - 1 call of 1 ImportSource child: event check, source lock check, then `runScope`.
  - `state.ts` - the state file: types, strict parser, stable serialiser, key rules.
  - `scope-adapter.ts` - the port between a source and the scope run: `list` and `read`, 1 result shape.
  - `gitlab-scope-adapter.ts`, `confluence-scope-adapter.ts` - 1 implementation per source (D-50, D-77).
  - `gitlab-content.ts`, `confluence-content.ts` - the rendered body and metadata file of that source; `state.ts` `documentKey` builds the object keys.
  - `gitlab-source.ts`, `confluence-source.ts` - the interfaces of the HTTP clients, so fakes replace the network.
  - `metadata.ts` - the metadata file: typed attributes, budget (`checkBudget`, `METADATA_MAX_BYTES`), `fit`, `serializeMetadata`.
  - `cleanup-by-prefix.ts` - removes the scopes that left the allowlist, by prefix, under an owner mark.
  - `errors.ts` - the error classes of the scope run (state file, listing, documents, corpus writes, the import event). Every error class has an explicit `name` (it reaches Step Functions and the ops email).
    It also holds `StateConflict` (a refused state write, thrown by `aws/state-store.ts`) and `refusedBeforeApply`.
    The source lock errors (`LockLost`, `SourceLocked`, `CommitSuperseded`, `InspectionFailed`, `LockRecordInvalid`, `InvalidEvent`) are in `source-record.ts`.
    Each other error class sits in the 1 module that throws it: `cleanup-by-prefix.ts`, `retry.ts`, `env.ts`, `index-request.ts`, `../sources/http.ts`,
    `../aws/transient.ts`, `../handlers/index-consumer.ts`.
  - `retry.ts` (D-61; `MAX_REQUESTED_WAIT_SECONDS`, the longest `Retry-After` an import waits for), `formats.ts` (`stableJson`, `contentSha`, `utcIso`, and the whitespace and line-break rules `trimText`, `splitTextLines`). The date readers are `parseEpoch` in `metadata.ts` (`modified_at`) and `retryAfterSeconds` in `retry.ts` (`Retry-After`),
    `env.ts` (`required`, `requiredInt`, the allowlist parser), `index-request.ts` (the 5-key request),
    `source-record.ts` and `source-lock-port.ts` (the source lock, D-265).
- `sources/` - the HTTP clients on the built-in `fetch`: `gitlab-client.ts`, `confluence-client.ts`, `http.ts`.
- `aws/` - the AWS side: `corpus-store.ts` (conditional corpus writes), `state-store.ts` (the state file with its ETag),
  `s3-conditional.ts`, `source-lock.ts` (`lock#<source>`), `inspection.ts`, `allowlist.ts`, `secrets.ts`, `clients.ts`,
  `freshness-metric.ts`, `transient.ts`, `send-client.ts`.
- `handlers/` - the Lambda entry points. Each file wires dependencies and nothing else; each importer constructs its HTTP client directly:
  `gitlab-import.ts`, `confluence-import.ts` (both run `run-import.ts`), `cleanup-removed-content.ts`,
  `accept-index-request.ts`, `finalise-index.ts`, `index-consumer.ts`, plus `importer-config.ts` (the importer settings).
  The infra entry file names are pinned by `../tests/ingestion-engine-synth.test.ts` and `../tests/lambda-handler-targets.test.ts`.

## How 1 call works
1 call is `{source, projectOrSpace, owner}` and returns `more`, `retry`, `complete` or `failed`
(`../contracts/sync-protocol.contract.json`). `retry` carries at most `MAX_REQUESTED_WAIT_SECONDS` (3,600 s). A longer `Retry-After` fails the scope at once: a listing as `ListingUnavailable` (unreadable, `RAG_INGEST_PROJECT_STALE`), a read as `DocumentReadFailed` with 1 `RAG_INGEST_WAIT_TOO_LONG` line, no failure counted and the saved fetching stage kept. The call never shortens the wait. Steps: check the event and the source lock, read the state file, decide if
anything is left (an unchanged GitLab project costs 2 source calls and 0 writes), take the owner mark, list, plan, remove, fetch and
write in batches, move the cursor, clear the owner mark. The importers start no KB ingestion job: IndexSource does,
started by the index request on SQS (ADR-0022).

## Rules for this area
1. **The state file is the only per-document memory.** Every state write is conditional (`If-Match` on the previous ETag).
   A refused write, or a write whose answer is lost, ends the call with `ScopeOwned`; only `AccessDenied` and `NoSuchBucket` (`refusedBeforeApply`, `core/errors.ts`) pass under their own name. The state is written with `stableJson`, so it changes only when its content changes.
2. **Conditional writes, fixed order.** Every corpus write and delete is conditional; a refusal that cannot be adopted
   throws `CorpusWriteRefused`. The state file lists a batch as `inFlight` before the first corpus write of it. Inside 1 document:
   a removal deletes the body first; a new version that is deprecated writes the metadata file first; anything else writes the body first.
3. **A listing is never partial.** Only a complete inventory drops a record because nobody listed it. After a delta (a GitLab compare),
   a record goes only on an explicit removal. A removal happens even when the rest of the scope is incomplete.
   Only a key with a `docs` or `refetch` entry gets delete calls; every other removed key only loses its records. A complete inventory clears the `failures` record of each key it does not plan for a read.
4. **Reading and holding back.** A body has no size cap. A body that is not UTF-8, or a metadata file that is malformed or over the budget,
   is held back. A document that fails to read in 3 runs is held back as `unread-3-runs` and is read again on every import.
   A held-back new version, for any reason, marks the stored old version `deprecated: true`.
   GitLab metadata requires the file's last commit date; an unavailable date leaves the file unread.
   Confluence metadata keeps the complete listing's deprecated flag from the page token.
   `read` never invents a version identity: it uses the blob id, `commit:<head sha>` or the Confluence token.
5. **Layering and no text in logs.** `core/` imports no AWS SDK and no source folder. No source imports another source.
   No log line and no error message carries document text: paths, ids and counts only.

## Adding a source
A third source needs all of these, in 1 change:
1. An adapter in `core/<source>-scope-adapter.ts`, its content module, its client in `sources/` and its handler in `handlers/`.
2. Its name in `SYNC_SOURCES`, its prefix in `SOURCE_PREFIXES` and its allowlist file in `ALLOWLIST_FILES` (all in `../contracts/runtime-constants.ts`), and its defaults in `SOURCE_IMPORT_DEFAULTS` (`../infra/constructs/sync-timing.ts`).
3. A `SOURCE_IMPORTS` entry (handler, allowlist file, S3 keys) in `../infra/constructs/importer-lambda.ts`.
4. In `../infra/ingestion-stack.ts`: an `ImporterLambda`, a `branches` entry (`SyncBranch[]`, from `sync-steps.ts`) and a data source id.
5. Its prefix constant in `../contracts/runtime-constants.ts`, its env names (base URL, secret ARN)
   in `../contracts/ingestion-env.ts`, and its prefix in `INDEXED_PREFIXES` (`../infra/config.ts`).
   The cleanup construct reads the prefix and the allowlist file from the lists in step 2. 1 place outside `SYNC_SOURCES` still names the sources: the source folders that `../infra/constructs/index-machine.ts`
   leaves out of the index Lambda assets. The cleanup knows no cursor shape.
6. Deployment settings: the context keys for its list and base URL (like `gitlabProjects`, `gitlabBaseUrl`) in the key table of `../infra/deployment-config.ts`; its entry in the `freshnessSources` list in `../infra/ingestion-stack.ts`, which feeds `FRESHNESS_REQUIRED_SOURCES`; its token secret and its `settings` entry (from `sourceImportSettings`) in the same file; and, if dev sync tests must cover it, the `SourceMock` in `../infra/constructs/source-mock-construct.ts`.
7. Documentation: `../docs/sources-and-tokens.md` and `../docs/deploy/configuration-reference.md`.
8. Extended tests: `../tests/architecture/sync-alarms`, `sync-cadence`, `sync-machines` and `alarm-names`
   (+5 alarms per source: `<Source>ImportErrorsAlarm`, `DurationAlarm`, `HeldBackAlarm`, `StaleProjectAlarm` and
   `IndexSourceSourceFreshnessAlarm<source>`), `../infra/constructs/index-machine.test.ts`, `../tests/ingestion-engine-synth.test.ts`,
   and a source-isolation case in `source-isolation.test.ts`.

## Tests
- Run: `pnpm exec vitest run ingestion` (also part of `pnpm run check`). Coverage: `pnpm run test:coverage:ingestion` (it reports coverage for
  `core`, `sources`, `aws` and `handlers`; the target is 90 % lines and branches, and no threshold enforces it).
- A test sits next to the file it tests, as `<file>.test.ts` in `core/`, `aws/`, `handlers/` or `sources/` (`../vitest.config.ts` includes `ingestion/**/*.test.ts`);
  a second test of the same file is `<file>.<topic>.test.ts`. A scenario across several modules sits next to the module that runs it.
  `source-isolation.test.ts` (the layout rules) sits in this folder. `tests/` holds the doubles (`support/`) and the opt-in live suites (`live/`).
  Test files are not production code: the layering and environment rules read production files only.
- Test doubles live in `tests/support/`: `fake-s3.ts` (S3 with ETags, throws the real SDK error classes), `aws-world.ts`, `fake-control.ts`
  (DynamoDB, Step Functions, Bedrock), `fake-dynamo.ts` (the control table, which answers the strongly consistent reads of the import path), `fake-http.ts`, `gitlab-api.ts`, `confluence-api.ts`, `source-listings.ts` (whole listings for client tests only),
  `adapter-run.ts`, `calls.ts`, `docs.ts`.
  A test module never imports another test module.
- The state and the planner: `core/state.test.ts`, `core/plan.test.ts` (the rules by number), `aws/state-store.test.ts`, `aws/corpus-store.test.ts`.
- The scope run: `core/scope-run.test.ts` (owner mark, ETag chain, recovery), `core/scope-run.batches.test.ts` (write order, crash cases),
  `core/scope-worker.test.ts`, `core/cleanup-by-prefix.test.ts`, `source-isolation.test.ts`.
- Sources: `core/gitlab-scope-adapter.test.ts`, `core/confluence-scope-adapter.test.ts`, `sources/confluence-client.label-phases.test.ts`,
  `sources/gitlab-client.test.ts`, `sources/confluence-client.test.ts`, `core/gitlab-content.test.ts`,
  `core/confluence-content.test.ts`, `sources/http.test.ts`, `core/retry.test.ts`, `core/scope-run.wait-limit.test.ts` (a `Retry-After` over 1 hour, both sources; the ImportSource side is `../tests/wait-limit-workflow.test.ts`).
- Handlers: `handlers/run-import.test.ts` (the shared handler `runImport` and both importers), `handlers/cleanup-removed-content.test.ts`, `handlers/importer-config.gitlab.test.ts`, `handlers/importer-config.confluence.test.ts`.
- Control path (D-265): `aws/scheduled-ownership.test.ts`, `aws/source-lock.test.ts`, `core/source-record.test.ts`, `handlers/accept-index-request.test.ts`,
  `handlers/finalise-index.test.ts`, `handlers/index-consumer.test.ts`, `aws/control-adapters.test.ts`, `core/index-request.test.ts` (the sync protocol contract).
- Metadata: `core/metadata.test.ts`, `core/formats.test.ts` (the metadata bytes), `core/metadata-size-budget.test.ts` (also checks `../sample-corpus/` and `../sample-confluence/`),
  `core/metadata-identifiers.test.ts`, `core/document-metadata-contract.test.ts`.
- No Python: `../tests/no-python-ingestion.test.ts` fails on any `.py` file under `ingestion/`.
- Live suites in `tests/live/`: opt-in, skipped without their variable, written for the dev account only.
  `s3.live.test.ts`, `scope-run.live.test.ts` and `cleanup.live.test.ts` need `RAG_LIVE_BUCKET` and write only under
  `live-test/<uuid>/` (a prefix no KB data source indexes); `lock.live.test.ts` needs `RAG_LIVE_TABLE`; `sources.live.test.ts` reads 1 real project and 1 real space and needs
  `RAG_LIVE_GITLAB_URL`, `RAG_LIVE_GITLAB_TOKEN`, `RAG_LIVE_GITLAB_PROJECT`, `RAG_LIVE_CONFLUENCE_URL`, `RAG_LIVE_CONFLUENCE_EMAIL`,
  `RAG_LIVE_CONFLUENCE_TOKEN` and `RAG_LIVE_CONFLUENCE_SPACE`. Each file header gives its command.

## Front-matter contract
A GitLab page can carry a constrained subset of YAML front matter, not general YAML:

```
---
title: Deploy Runbook
identifiers: service-repo:payments-api, route:/checkout
---
# body...
```

`identifiers` is a comma list of `kind:value`. The kind must be one of `jira-key`, `feature-flag`, `route` and `service-repo`
(`IDENTIFIER_KINDS` in `core/gitlab-content.ts`, `identifierKinds` in `../contracts/document-metadata.contract.json`). An unknown kind is dropped.

## Lambda environment
The importers read these variables. A missing required variable fails at cold start. The names are in `../contracts/ingestion-env.ts`.

| Setting | Used by | Default | Meaning |
|---|---|---|---|
| `SOURCE_NAME` | Both | Required | The source this Lambda imports. The importer refuses an event whose `source` differs. |
| `S3_BUCKET` | Both | Required | The Corpus bucket. |
| `SYSTEM_STATE_TABLE_NAME` | Both | Required | The SystemStateTable, which holds the source lock. |
| `REQUESTS_PER_MINUTE` | Both | Required | The request rate to the source. Each worker paces its requests at `REQUESTS_PER_MINUTE` / `CONCURRENCY`. |
| `CONCURRENCY` | Both | `1` | The import concurrency setting of the source. |
| `AWS_REGION` | Both | Set by Lambda | Not read by the AWS clients: `aws/clients.ts` pins every client to eu-west-1 (root AGENTS.md rule 1). |
| `GITLAB_TOKEN_SECRET_ARN` | GitLab | Required | The Secrets Manager secret that holds the GitLab token. |
| `GITLAB_BASE_URL` | GitLab | Required | The GitLab base URL, HTTPS only. |
| `CONFLUENCE_BASE_URL` | Confluence | Required | The Confluence base URL, HTTPS only. |
| `CONFLUENCE_SECRET_ARN` | Confluence | Required | The Secrets Manager secret that holds the Confluence credentials. |

The allowlists are files, not env vars, because Lambda env vars are capped at 4 KB in total. GitLab reads
`allowed-projects.json` and Confluence reads `allowed-spaces.json`. Each is a JSON array of strings in the package
root, written at synth time from the CDK context `gitlabProjects` and `confluenceSpaces`. A missing, empty or
malformed file raises at cold start: the import is closed by default. The reader is `loadAllowlist` in
`aws/allowlist.ts` (ADR-0010).

## Gotchas
- The state files of a source live under `ingestion-state/<source>/`, outside every indexed prefix. The state file has no format
  version number: a strict parser rejects any other shape. To reset 1 scope, follow "Reset 1 scope" in `../docs/operations.md`.
- A change to the project or space list needs a redeploy (the allowlist files above are bundled into the package).
- `RAG_INGEST_WAIT_TOO_LONG` is a log-only error line (`source`, `projectOrSpace`, `retryAfterSeconds`, `limitSeconds`); it is not in `contracts/runtime-constants.ts` and has no alarm.
- `RAG_INGEST_SCOPE_DONE` has `source`, `projectOrSpace`, the result fields (`status`, plus `partial`, `retryAfterSeconds` or `error`),
  `calls`, `http429`, `rateRemaining`, `stateBytes`, `written`, `removed`, `unread` and `heldBack`.
- Error names reach Step Functions as thrown errors (`LockLost`, `ScopeOwned`, `CorpusWriteRefused`, `StateCorruptError`,
  `ImportRequestInvalid`, and `AccessDenied` or `NoSuchBucket` from a state write); the child turns each into the result `unsafe`, and
  a cleanup error goes to `MarkDraining`. Both drain, release and email the name; `tests/import-error-routes.test.ts` pins it.
- Every client in `aws/clients.ts` has Region eu-west-1 and a connection and request timeout with `throwOnRequestTimeout: true`; without that
  option the SDK only logs a warning at the request timeout. A new client goes through `CLIENT_CONFIG`; the arithmetic is in the file header.
- `acquireImport` takes a free record, or the same execution's own live record (a retry, also when its first write was applied and the retry was refused: it reads the record again after a refused put). It recovers a held record only
  when the holder execution ended and the recovery is safe (ADR-0022).
- `accept-index-request.ts` also moves the source lock to the IndexSource run; `finalise-index.ts` commits and releases in 1 transaction.
  IndexSource does the rest in native states.
