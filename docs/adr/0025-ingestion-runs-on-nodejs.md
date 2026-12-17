# ADR-0025: Ingestion runs on Node.js

- **Status:** accepted
- **Date:** 2026-12-03
- **Decision:** Every ingestion Lambda runs on Node.js 24 and is written in TypeScript.
- **Decided by:** Hiba Eldursi

## Context

Ingestion copies the configured GitLab and Confluence pages into the Corpus bucket, the S3 bucket that holds the imported documents, then asks the Bedrock Knowledge Base, the service that builds the searchable index, to index them. A sync is one such run of copying and then indexing. Ingestion runs as 6 kinds of Lambda:

- The GitLab importer and the Confluence importer copy the pages of their source into the Corpus bucket.
- The cleanup Lambda removes the documents of removed projects or spaces.
- The acceptance Lambda accepts a sync request.
- The finalisation Lambda finishes an index run.
- The index queue consumer reads each index request (the message that asks for one source to be indexed) from the queue that the importers send to, and starts the IndexSource step function (the AWS workflow that runs the index job), which asks the Knowledge Base to index the source.

The 5 bullets above name 6 kinds, because the first bullet covers both importers. Because the cleanup Lambda exists once for each importer, the 6 kinds make 7 functions. Both importers and their cleanup Lambdas exist whatever sources are configured. The acceptance, finalisation and consumer Lambdas exist when at least 1 source is configured.

TypeScript is the language the team uses most and is most comfortable with, and the query Lambda, the infrastructure code and every other Lambda in the system are already TypeScript on Node.js. Ingestion needs nothing that only another language provides: it calls the GitLab and Confluence REST APIs and a small set of AWS services.

A second language for ingestion would add a second toolchain, a second test runner and a second set of rules for which code may import which. The query Lambda and ingestion also share definitions such as the shape of an index request. With 2 languages, each definition exists twice, and 2 test suites must keep the copies in line.

## Decision

In order to keep one language across the system, we run the ingestion Lambdas on Node.js 24, write them in TypeScript, which the team knows best, and bundle them like every other Lambda in the system.

We keep all ingestion code in one top-level folder, `ingestion/`, with 4 parts:

- The core holds the code with no AWS SDK import. It has 4 kinds of code:
    - The engine is the import loop that both sources share. It lists a source's pages, copies the changed ones and deletes the removed ones.
    - The source adapters each read one kind of source.
    - The metadata files code builds the metadata file, the small file next to each document that holds the document's metadata.
    - The source content code turns a GitLab or Confluence page into a document.
- The sources part holds the GitLab and Confluence REST clients.
- The AWS part holds the adapters for S3, DynamoDB, Step Functions, Bedrock, CloudWatch and Secrets Manager.
- The handlers part holds one entry file for each Lambda. These are the only files that read the process environment.

We considered Python. We did not choose it because the team is less comfortable with it, and it adds a second toolchain and a second copy of every shared definition, such as the shape of an index request.

We also considered putting the code in the query Lambda's folder. We did not choose that, because the query Lambda has its own rule for environment variables and one file that connects its parts, the wiring file.

## Consequences

- Ingestion and the query Lambda share a toolchain, a language, a test runner and the rule for which code may import which, and they import shared type definitions directly instead of keeping copies.
- No production code is Python, and a test fails on any `.py` file under the ingestion folder. Python stays in the repository for `zensical` (the docs builder) and for the scripts that build the documentation diagrams. The evaluation code also runs on Node.js with the same rule, and a test fails on any `.py` file in its folder.
- Ingestion depends on 5 AWS SDK packages that we approved, and on the 2 DynamoDB packages that the query Lambda already uses.
- The HTTP client for the source APIs refuses redirects, so no access token follows a redirect to another host.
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
