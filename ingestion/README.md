# Source import (`ingestion/`)

The importers copy GitLab Markdown and Confluence page text into the Corpus bucket, and the Knowledge Base's
S3 connector indexes them. There is no chunking, embedding or vector store here: that is managed.
One shared scope run serves every source, and each source adds only its adapter. The code is TypeScript on Node.js.

Where to start:

- `AGENTS.md` in this folder: what lives here, the entry points, the rules and the tests that pin them.
- The sync rules: `core/plan.ts` and `core/scope-run.ts`.
- The adapters, 1 per source: `core/gitlab-scope-adapter.ts` and `core/confluence-scope-adapter.ts`.
- The architecture map: `docs/system/architecture.md` §3.2.
- The decisions:
    - the shared scope run: D-50
    - 1 adapter per source: D-77
    - TypeScript on Node.js: ADR-0025
    - the state design: ADR-0026

## What a run does
The 2 sync machines coordinate import and indexing. The importer checks the event `source` against `SOURCE_NAME`.

1. ImportSource runs 1 execution per source, and the execution runs `AcquireImport`. The acceptance Lambda either
   owns `lock#<source>` as `import#<run>`, or answers `acquired: false`, and then the execution skips. A running
   previous execution, or an active source indexing job, causes the skip.
2. ImportSource starts 1 child execution per project or space, with bounded concurrency. Each child calls the
   importer until the project or space completes or fails. Inside the importer:
    - The adapter lists the scope. For GitLab, it compares the stored head with the current head.
    - An unreadable project or space keeps its documents.
    - The scope run writes changed bytes, removes documents that a finished inventory no longer lists, and keeps
      unread documents.
    - The scope run keeps 1 state file per scope and checks ownership (owner, expiry, draining) before each batch
      of writes.
    - The call takes an owner mark in the state file before its first write. A later call recovers the in-flight
      keys of a dead call by fetching them again.
    - `RAG_INGEST_SCOPE_DONE` records the call's outcome and request counts.
3. ImportSource cleans up removed projects and spaces. A complete or safe import sends the 5-key index request to SQS
   and keeps ownership. An unsafe or failed import marks draining, drains 960 s, releases, emails and ends in
   `ImportFailed`.
4. IndexSource moves ownership to `index#<run>`, starts the Knowledge Base job, polls, and `FinaliseResult` commits a
   complete import or releases ownership when the outcome is known.

Each importer call stops at its time margin and saves progress. A call that dies leaves its owner mark until it expires;
the next call fetches its in-flight documents again.

ImportSource runs twice a day for each source, and there is no webhook.

Details:

- The 2 sync machines: ADR-0022 and D-265.
- The skip rules: ADR-0022.
- The GitLab head comparison and the schedule without a webhook: D-77.
- Unreadable projects and spaces keep their documents: D-74.
- The write, remove and keep rules of the scope run: D-61.
- The schedule times: [the ingestion path](../docs/system/architecture.md#the-ingestion-path-end-to-end).
- Sizing: `docs/sources-and-tokens.md`.

## Front-matter contract (GitLab; a constrained subset, not general YAML)
```
---
title: Deploy Runbook
identifiers: service-repo:payments-api, route:/checkout
---
# body...
```
`identifiers` is a comma list of `kind:value`; kinds must be one of `jira-key | feature-flag |
route | service-repo` (matches `IDENTIFIER_KINDS` in `core/gitlab-content.ts` and `identifierKinds` in
`contracts/document-metadata.contract.json`). Unknown
kinds are dropped.

## Run the tests
```
pnpm exec vitest run ingestion
```

## Required env (live)

| Setting | Used by | Default | Meaning |
|---|---|---|---|
| `SOURCE_NAME` | Both | Required | The source this Lambda imports. The importer refuses an event whose `source` differs. |
| `S3_BUCKET` | Both | Required | The Corpus bucket. |
| `SYSTEM_STATE_TABLE_NAME` | Both | Required | The SystemStateTable, which holds the source lock. |
| `REQUESTS_PER_MINUTE` | Both | Required | The request rate to the source. Each worker paces its requests at `REQUESTS_PER_MINUTE` / `CONCURRENCY`. |
| `CONCURRENCY` | Both | `1` | The import concurrency setting of the source. |
| `AWS_REGION` | Both | `eu-west-1` | The Region of the AWS clients (AGENTS.md rule 1). |
| `GITLAB_TOKEN_SECRET_ARN` | GitLab | Required | The Secrets Manager secret that holds the GitLab token. |
| `GITLAB_BASE_URL` | GitLab | `https://gitlab.com` | The GitLab base URL, HTTPS only. |
| `CONFLUENCE_BASE_URL` | Confluence | Required | The Confluence base URL, HTTPS only. |
| `CONFLUENCE_SECRET_ARN` | Confluence | Required | The Secrets Manager secret that holds the Confluence credentials. |

The allowlists are **files, not env vars**, because Lambda env vars are capped at 4 KB in total. GitLab reads
`allowed-projects.json` and Confluence reads `allowed-spaces.json`. Each is a JSON array of strings in the package
root, written at synth time from the CDK context `gitlabProjects` and `confluenceSpaces`. A missing, empty or
malformed file raises at cold start: the import is closed by default. The reader is `loadAllowlist` in
`aws/allowlist.ts`; the decisions are D-121 and ADR-0010.

## Remaining live checks
- Run the import against the selected real GitLab projects and Confluence spaces.
- The S3 connector's typed metadata file form is live-proven for the seed corpus; re-check it if
  the connector configuration changes.
- Each S3 data source's `inclusionPrefixes` must stay scoped to its source prefix (`gitlab/`,
  `confluence/`), so the connector never crawls the `ingestion-state/` prefix.
