# Source import (`ingestion/`)

The importers copy GitLab Markdown and Confluence page text into the Corpus bucket, and the Knowledge Base's
S3 connector indexes them. Bedrock does the chunking and embedding and writes the vectors into our S3 Vectors index. This folder does none of that.
1 shared scope run serves every source, and each source adds only its adapter. The code is TypeScript on Node.js.

Where to start:

- `AGENTS.md` in this folder: what lives here, the entry points, the rules and the tests that pin them.
- The sync rules: `core/plan.ts` and `core/scope-run.ts`.
- The adapters, 1 per source: `core/gitlab-scope-adapter.ts` and `core/confluence-scope-adapter.ts`.
- The architecture map: the section "3.2 `ingestion/`: acquisition" of `docs/system/architecture.md`.
- The decisions:
    - the shared scope run: D-50
    - 1 adapter per source: D-77
    - TypeScript on Node.js: ADR-0025
    - the state design: ADR-0026

## What a run does

ImportSource runs 1 execution per source, twice a day, and a child execution imports each project or space through the importer. A complete or safe import sends 1 index request to SQS, and IndexSource starts the Knowledge Base job and commits the result. Each importer call stops at its time margin and saves progress, so the next call resumes from the state file. There is no webhook.

[ADR-0022](../docs/adr/0022-queue-driven-ingestion-after-each-source-import.md) holds the steps, the ownership rules and the failure handling.

Details:

- The 2 sync machines and the skip rules: ADR-0022 and D-265.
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
| `AWS_REGION` | Both | Set by Lambda | The Region of the AWS clients. Lambda sets it; the stack runs in eu-west-1 (AGENTS.md rule 1). |
| `GITLAB_TOKEN_SECRET_ARN` | GitLab | Required | The Secrets Manager secret that holds the GitLab token. |
| `GITLAB_BASE_URL` | GitLab | Required | The GitLab base URL, HTTPS only. |
| `CONFLUENCE_BASE_URL` | Confluence | Required | The Confluence base URL, HTTPS only. |
| `CONFLUENCE_SECRET_ARN` | Confluence | Required | The Secrets Manager secret that holds the Confluence credentials. |

The allowlists are files, not env vars, because Lambda env vars are capped at 4 KB in total. GitLab reads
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
