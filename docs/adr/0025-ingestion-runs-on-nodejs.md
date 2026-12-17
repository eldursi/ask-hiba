# ADR-0025: Ingestion runs on Node.js

- **Status:** accepted
- **Date:** 2026-12-03
- **Decision:** Every ingestion Lambda runs on Node.js 24 and is written in TypeScript.
- **Decided by:** Hiba Eldursi

## Context

In order to keep the index in line with the configured pages, ingestion copies GitLab and Confluence pages into the corpus, then asks the Bedrock Knowledge Base, the service that builds the searchable index, to index them. It runs as 6 kinds of Lambda:

- The GitLab importer and the Confluence importer copy the pages of their source into the corpus.
- The cleanup Lambda removes the documents of removed projects or spaces. It exists once for each importer.
- The acceptance Lambda accepts a sync request.
- The finalisation Lambda ends a sync.
- The index queue consumer reads index requests from the queue and passes them to the Knowledge Base.

Because the cleanup Lambda exists once for each importer, the 6 kinds make 7 functions. Both importers and their cleanup Lambdas exist whatever sources are configured. The acceptance, finalisation and consumer Lambdas exist when at least 1 source is configured.

TypeScript is the language the team uses most and is most comfortable with, and the query Lambda, the infrastructure code and every other Lambda in the system are already TypeScript on Node.js. Ingestion needs nothing that only another language provides: it calls the GitLab and Confluence REST APIs and a small set of AWS services.

A second language for ingestion would add a second toolchain, a second test runner and a second set of rules for which code may import which. The query Lambda and ingestion also share definitions such as the shape of an index request. With 2 languages, each definition exists twice, and 2 test suites must keep the copies in line.

## Decision

In order to keep one language across the system, we run the ingestion Lambdas on Node.js 24, write them in TypeScript, which the team knows best, and bundle them like every other Lambda in the system.

We keep all ingestion code in a top-level folder, divided by what each part may import:

- The core holds the code with no AWS SDK import: the engine, the source adapters (the code that reads one kind of source), the metadata files (the files written next to each document for the Knowledge Base) and the source content.
- The sources part holds the GitLab and Confluence REST clients.
- The AWS part holds the adapters for S3, DynamoDB, Step Functions, Bedrock, CloudWatch and Secrets Manager.
- The handlers part holds one entry file for each Lambda. These are the only files that read the process environment.

We considered Python. We did not choose it because the team is less comfortable with it, and it adds a second toolchain and a second copy of every shared contract.

We also considered putting the code in the query Lambda's folder. We did not choose that, because the query Lambda has its own rule for environment variables and one file that connects its parts (the wiring file).

## Consequences

- Ingestion and the query Lambda share a toolchain, a language, a test runner and the rule for which code may import which, and they import shared type definitions directly instead of keeping copies.
- No production code is Python, and a test fails on any `.py` file under the ingestion folder. Python stays in the repository for `zensical` (the docs builder) and for the scripts that build the documentation diagrams. The evaluation code also runs on Node.js with the same rule, and a test fails on any `.py` file in its folder.
- Ingestion depends on 5 AWS SDK packages that we approved, and on the 2 DynamoDB packages that the query Lambda already uses.
- The HTTP client for the source APIs refuses redirects, so the GitLab or Confluence access token never follows a redirect to another host.
- We revisit this decision if the team moves to another language, or if ingestion needs a library that exists only for another language.

## Where it lives

| What | Where |
| --- | --- |
| Ingestion code (top-level folder `ingestion/`) | `ingestion/core/`, `ingestion/sources/`, `ingestion/aws/`, `ingestion/handlers/` |
| Only files that read the environment | `process.env`, in `ingestion/handlers/` |
| Bundling | `NodejsFunction` |
| Query Lambda folder (not used for ingestion) | `src/` |
| Tests that fail on a `.py` file | `tests/no-python-ingestion.test.ts`, `tests/no-python-eval.test.ts` |
| The 5 approved AWS SDK packages | `@aws-sdk/client-s3`, `client-sfn`, `client-bedrock-agent`, `client-cloudwatch`, `client-secrets-manager` |
| The 2 DynamoDB packages | `@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb` |
| Redirect refusal | `redirect: 'error'` in the HTTP client |
| Evaluation code | `eval/` |
| Python that stays | `zensical` and `docs/assets/diagrams/` |
