# ADR-0025: Ingestion runs on Node.js

- **Status:** accepted
- **Date:** 2026-12-03
- **Decision:** Every ingestion Lambda runs on Node.js 24 and is written in TypeScript.
- **Decided by:** Hiba Eldursi

## Context

Ingestion copies the configured GitLab and Confluence pages into the Corpus bucket, the S3 bucket that holds the imported documents, then asks the Bedrock Knowledge Base, the service that builds the searchable index, to index them. A sync is one such run of copying and then indexing. Ingestion runs as 6 kinds of Lambda: the GitLab and Confluence importers, the cleanup Lambda, the acceptance Lambda, the finalisation Lambda and the index queue consumer. [AWS resources](../system/aws-resources.md) lists them with their runtime.

TypeScript is the language the team uses most and is most comfortable with, and the query Lambda, the infrastructure code and every other Lambda in the system are already TypeScript on Node.js. Ingestion needs nothing that only another language provides: it calls the GitLab and Confluence REST APIs and a small set of AWS services.

A second language for ingestion would add a second toolchain, a second test runner and a second set of rules for which code may import which. The query Lambda and ingestion also share definitions such as the shape of an index request. With 2 languages, each definition exists twice, and 2 test suites must keep the copies in line.

## Decision

In order to keep one language across the system, we run the ingestion Lambdas on Node.js 24, write them in TypeScript, which the team knows best, and bundle them like every other Lambda in the system.

We keep all ingestion code in one top-level folder, `ingestion/`. [Code](../system/code.md) lists what each folder owns, and the handlers are the only files that read the process environment.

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
| Tests that fail on a `.py` file | `tests/no-python-ingestion.test.ts`, `tests/no-python-eval.test.ts` |
| Redirect refusal | `redirect: 'error'` in the HTTP client |
| Evaluation code | `eval/` |
| Python that stays | `zensical` and `docs/assets/diagrams/` |
